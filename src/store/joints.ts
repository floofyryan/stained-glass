import { isCurve, quadToCubic, splitLine } from '../geometry/bezier'
import { disconnect, endsToFree, networkOf, sharedJoint, twinsOf, type Network, type Twin } from '../geometry/joints'
import { panelOf } from '../geometry/outline'
import { symmetryMaps } from '../geometry/slivers'
import { applyAffine } from '../geometry/shapes'
import { add, dist, lerp, norm, perp, scale, sub } from '../geometry/vec'
import type { LeadLine, Project } from '../model/types'
import { newLineId, useStore } from './store'

export const networkIn = (p: Project): Network => {
  const panel = panelOf(p.width, p.height, p.shape)
  return networkOf(p.lines, [...panel.lines, ...panel.folds])
}

/** The lines that match these with the symmetry that is on now. */
export function twinsNow(ids: string[], net = networkIn(useStore.getState().project)): Twin[] {
  const { project, symmetry } = useStore.getState()
  if (symmetry.mode === 'off') return []
  const panel = panelOf(project.width, project.height, project.shape)
  return twinsOf(net, ids, (at) => symmetryMaps(at, symmetry, panel))
}

/** Delete lines, and with symmetry on their matching lines. */
export function deleteMatching(ids: string[]) {
  useStore.getState().deleteLines([...new Set([...ids, ...twinsNow(ids).map((t) => t.id)])])
}

/** Split a line in half, and its matching lines too. */
export function splitMatching(id: string) {
  const { update, set } = useStore.getState()
  const all = new Set([id, ...twinsNow([id]).map((t) => t.id)])
  const halves = [newLineId(), newLineId()]
  update((p) => ({ ...p, lines: p.lines.flatMap((l) => (all.has(l.id) ? splitLine(l, 0.5, l.id === id ? halves[0] : newLineId(), l.id === id ? halves[1] : newLineId()) : [l])) }))
  set({ selection: halves })
}

/** Make a straight line a curve or a curve straight, and its matching lines too. */
export function toggleCurveMatching(id: string) {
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
  const { project, selection, update } = useStore.getState()
  if (!disconnectOffer(project, selection)) return
  const net = networkIn(project)
  const twins = twinsNow(selection, net)
  update((p) => ({ ...p, lines: disconnect(net, selection, twins) }), { label: 'Disconnected lines', kind: 'move' })
}
