import { isCurve, quadToCubic, splitLine } from '../geometry/bezier'
import { ownPieces, disconnect, endsToFree, networkOf, sharedJoint, twinsOf, type Network, type Twin } from '../geometry/joints'
import { twinFittings } from '../geometry/fittings'
import { wholly } from '../geometry/paint'
import { detect } from './analysis'
import { panelOf } from '../geometry/outline'
import { symmetryMaps } from '../geometry/slivers'
import { applyAffine } from '../geometry/shapes'
import { add, dist, lerp, norm, perp, scale, sub } from '../geometry/vec'
import type { LeadLine, Project } from '../model/types'
import { newLineId, useStore } from './store'

export const networkIn = (p: Project): Network => {
  const panel = panelOf(p.width, p.height, p.shape)
  return networkOf(p.lines, [...panel.lines, ...panel.folds], p.locked)
}

/** Leaves out locked lines, which nothing may change. */
export const unlocked = (ids: string[]) => {
  const { locked } = useStore.getState().project
  return locked?.length ? ids.filter((id) => !locked.includes(id)) : ids
}

/** The lines that match these with the symmetry that is on now. */
export function twinsNow(ids: string[], net = networkIn(useStore.getState().project)): Twin[] {
  const { project, symmetry } = useStore.getState()
  if (symmetry.mode === 'off') return []
  const panel = panelOf(project.width, project.height, project.shape)
  return twinsOf(net, ids, (at) => symmetryMaps(at, symmetry, panel)).filter((t) => !project.locked?.includes(t.id))
}

/** Delete lines, and with symmetry on their matching lines. */
export function deleteMatching(all: string[]) {
  const ids = unlocked(all)
  const gone = new Set([...ids, ...twinsNow(ids).map((t) => t.id)])
  const { project: p, update, set } = useStore.getState()
  if (!gone.size) return
  // painted details on a shape that goes, go too
  const own = p.paint ? ownPieces(detect(p.width, p.height, p.lines, p.shape).pieces, p.lines, gone) : []
  update((q) => {
    const { paint, ...rest } = q
    const kept = paint?.filter((s) => !wholly(s, own))
    return { ...rest, ...(kept?.length ? { paint: kept } : {}), lines: q.lines.filter((l) => !gone.has(l.id)) }
  })
  set({ selection: [] })
}

/** Delete copper and hardware, and with symmetry on what matches it. */
export function deleteAccessories(ids: string[]) {
  const { project: p, symmetry, deleteAccessories: remove } = useStore.getState()
  if (symmetry.mode === 'off') return remove(ids)
  const panel = panelOf(p.width, p.height, p.shape)
  const copper = p.copper ?? []
  const fittings = p.fittings ?? []
  const of = new Map(copper.map((c) => [c.id, c]))
  const like = (t: Twin) => of.get(t.id)!.kind === of.get(t.from)!.kind && of.get(t.id)!.width === of.get(t.from)!.width
  const lines = twinsOf(networkOf(copper, []), ids.filter((id) => of.has(id)), (at) => symmetryMaps(at, symmetry, panel)).filter(like)
  const hardware = twinFittings(fittings.filter((f) => ids.includes(f.id)), fittings, symmetry, panel, p.shape?.object)
  remove([...new Set([...ids, ...lines.map((t) => t.id), ...hardware.map((t) => t.id)])])
}

/** Split a line in half, and its matching lines too. */
export function splitMatching(id: string) {
  if (!unlocked([id]).length) return
  const { update, set } = useStore.getState()
  const all = new Set([id, ...twinsNow([id]).map((t) => t.id)])
  const halves = [newLineId(), newLineId()]
  update((p) => ({ ...p, lines: p.lines.flatMap((l) => (all.has(l.id) ? splitLine(l, 0.5, l.id === id ? halves[0] : newLineId(), l.id === id ? halves[1] : newLineId()) : [l])) }))
  set({ selection: halves })
}

/** Make a straight line a curve or a curve straight, and its matching lines too. */
export function toggleCurveMatching(id: string) {
  if (!unlocked([id]).length) return
  const { project, update } = useStore.getState()
  const l = project.lines.find((x) => x.id === id)
  if (!l) return
  const next = new Map<string, LeadLine>()
  const straight = isCurve(l)
  const off = scale(perp(norm(sub(l.p1, l.p0))), dist(l.p0, l.p1) * 0.4)
  const bend = quadToCubic(l.p0, add(lerp(l.p0, l.p1, 0.5), off), l.p1)
  for (const t of twinsNow([id])) {
    const x = project.lines.find((o) => o.id === t.id)!
    const [a, b] = [applyAffine(t.m, bend.c1), applyAffine(t.m, bend.c2)]
    next.set(x.id, straight ? { id: x.id, p0: x.p0, p1: x.p1 } : { ...x, c1: t.flip ? b : a, c2: t.flip ? a : b })
  }
  next.set(id, straight ? { id, p0: l.p0, p1: l.p1 } : { ...l, ...bend })
  update((p) => ({ ...p, lines: p.lines.map((x) => next.get(x.id) ?? x) }))
}

/** What Disconnect would do to the selected lines, or null when they touch nothing. */
export function disconnectOffer(p: Project, ids: string[]): { joint: boolean; ends: number } | null {
  const chosen = ids.filter((id) => p.lines.some((l) => l.id === id))
  if (!chosen.length) return null
  const net = networkIn(p)
  const ends = endsToFree(net, chosen).length
  return ends ? { joint: sharedJoint(net, chosen) !== null, ends } : null
}

/** Pull the selected lines apart where they meet, or away from what they touch. */
export function disconnectSelection() {
  const { project, selection: all, update } = useStore.getState()
  const selection = unlocked(all)
  if (!disconnectOffer(project, selection)) return
  const net = networkIn(project)
  const twins = twinsNow(selection, net)
  update((p) => ({ ...p, lines: disconnect(net, selection, twins) }), { label: 'Disconnected lines', kind: 'move' })
}

/** Lock lines and their matches so nothing moves or deletes them, or unlock them. */
export function setLocked(ids: string[], on: boolean) {
  const { project, update } = useStore.getState()
  const net = networkIn(project)
  const { symmetry } = useStore.getState()
  const panel = panelOf(project.width, project.height, project.shape)
  const all = new Set([...ids, ...(symmetry.mode === 'off' ? [] : twinsOf(net, ids, (at) => symmetryMaps(at, symmetry, panel)).map((t) => t.id))])
  const n = all.size
  update(
    (p) => {
      const have = new Set(p.lines.map((l) => l.id))
      const rest = (p.locked ?? []).filter((id) => have.has(id) && !all.has(id))
      const locked = on ? [...rest, ...all] : rest
      const { locked: _was, ...bare } = p
      return locked.length ? { ...bare, locked } : bare
    },
    { label: `${on ? 'Locked' : 'Unlocked'} ${n} line${n === 1 ? '' : 's'}`, kind: 'settings' },
  )
}

export function toggleLock() {
  const { project, selection } = useStore.getState()
  if (selection.length) setLocked(selection, !selection.every((id) => project.locked?.includes(id)))
}
