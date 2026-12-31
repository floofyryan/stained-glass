/** Copy, paste, nudge, turn, flip and resize the selected lines. */
import { boxOf, flipOver, middleOf, moveBy, sizeBy, turnBy } from '../geometry/arrange'
import { carryGlass, carryPaint, changeOf, dragAlone, dragLines, ownPieces, reshapeLines } from '../geometry/joints'
import { repeatCopies } from '../geometry/object3d'
import { panelOf } from '../geometry/outline'
import { wholly } from '../geometry/paint'
import { pointInShape } from '../geometry/polygon'
import { applyAffine, IDENTITY, transformLine, type Affine } from '../geometry/shapes'
import { symmetryMaps } from '../geometry/slivers'
import { uid } from '../model/defaults'
import { readClip, withoutId } from '../model/fileFormat'
import type { LeadLine, Project, Pt } from '../model/types'
import { detect } from './analysis'
import { deleteMatching, networkIn, twinsNow, unlocked } from './joints'
import { repeatStrokes } from './paint'
import { newLineId, useStore, type Clip } from './store'
import type { StepMeta } from './timeline'

const piecesOf = (p: Project, lines: LeadLine[] = p.lines) => ({ lines, pieces: detect(p.width, p.height, lines, p.shape).pieces })
const chosen = () => {
  const { project, selection } = useStore.getState()
  return project.lines.filter((l) => selection.includes(l.id))
}

/** Freshly pasted lines pass over the design without catching on it, until something else is selected. */
export const isLoose = (ids: string[]) => {
  const { loose } = useStore.getState()
  // one part of what was pasted is joined to the rest of it, so only the whole is free
  return ids.length > 0 && ids.length >= loose.length && ids.every((id) => loose.includes(id))
}

export function selectAll() {
  const { project, set } = useStore.getState()
  set({ tool: 'select', selection: unlocked(project.lines.map((l) => l.id)) })
}

/** The selected lines and the glass of the pieces they enclose, ready to paste. */
export function clipSelection(): Clip | null {
  const { project } = useStore.getState()
  const lines = chosen()
  if (!lines.length) return null
  const m = moveBy(((c) => ({ x: -c.x, y: -c.y }))(middleOf(boxOf(lines))))
  const mine = ownPieces(piecesOf(project).pieces, project.lines, new Set(lines.map((l) => l.id)))
  const glass = project.assignments.filter((a) => mine.some((p) => pointInShape(a.seed, p.outer, p.holes)))
  const paint = (project.paint ?? []).filter((s) => wholly(s, mine)).map((s) => ({ width: s.width, pts: s.pts.map((q) => applyAffine(m, q)) }))
  return { ...(paint.length ? { paint } : {}), lines: lines.map((l) => transformLine(l, m, l.id)), glass: glass.map((a) => ({ ...withoutId(a), seed: applyAffine(m, a.seed) })) }
}

export function copySelection(): boolean {
  const clip = clipSelection()
  if (clip) useStore.getState().set({ clip })
  return !!clip
}

export function cutSelection() {
  if (copySelection()) deleteMatching(useStore.getState().selection)
}

/** Add copied lines with their middle at a point. With symmetry on they are repeated like any new line. */
export function placeClip(clip: Clip, at: Pt, label: string, how: { alone?: boolean; loose?: boolean; /** joined to the clip, but not part of what is selected */ extra?: LeadLine[] } = {}) {
  const { project, symmetry: sym, update, set } = useStore.getState()
  const symmetry = how.alone ? { ...sym, mode: 'off' as const } : sym
  const panel = panelOf(project.width, project.height, project.shape)
  const m = moveBy({ x: Math.max(0, Math.min(project.width, at.x)), y: Math.max(0, Math.min(project.height, at.y)) })
  const lines = clip.lines.map((l) => transformLine(l, m, newLineId()))
  const added = [...lines, ...(how.extra ?? []), ...repeatCopies(lines, symmetry, panel, project.lines, newLineId)]
  const strokes = (clip.paint ?? []).map((s) => ({ width: s.width, pts: s.pts.map((q) => applyAffine(m, q)) }))
  const paint = how.alone ? strokes.map((s) => ({ ...s, id: uid('pt_') })) : repeatStrokes(strokes)
  const glass = clip.glass.flatMap((g) => {
    const seed = applyAffine(m, g.seed)
    return symmetryMaps(seed, symmetry, panel).map((s) => ({ ...g, id: uid('as_'), seed: applyAffine(s, seed) }))
  })
  update(
    (p) => {
      const next = [...p.lines, ...added]
      const kept = carryGlass(p.assignments, piecesOf(p), piecesOf(p, next), new Map(added.map((l) => [l.id, IDENTITY])))
      return { ...p, lines: next, assignments: [...kept, ...glass], ...(paint.length ? { paint: [...(p.paint ?? []), ...paint] } : {}) }
    },
    { label, kind: 'line' },
  )
  const ids = lines.map((l) => l.id)
  set({ mode: 'draw', tool: 'select', selection: ids, loose: how.loose === false ? [] : ids })
}

/** Where a copy goes when nothing says otherwise: a little down and to the right of the original. */
const STEP = 0.5
let last: { clip: Clip; at: Pt } | null = null

export function pasteLines(at?: Pt | null, clip = useStore.getState().clip) {
  if (!clip) return
  const { width, height } = useStore.getState().project
  const to = at ?? (last?.clip === clip ? { x: last.at.x + STEP, y: last.at.y + STEP } : { x: width / 2, y: height / 2 })
  last = { clip, at: to }
  placeClip(clip, to, 'Pasted lines')
}

export function duplicateSelection() {
  const clip = clipSelection()
  if (!clip) return
  const c = middleOf(boxOf(chosen()))
  placeClip(clip, { x: c.x + STEP, y: c.y + STEP }, 'Duplicated lines')
}

// ---- the system clipboard, so lines can go to another tab or window

const MARK = 'glass-studio-lines:'
export const clipText = (c: Clip) => MARK + JSON.stringify(c)
export function readClipText(s: string): Clip | null {
  if (!s.startsWith(MARK)) return null
  try {
    return readClip(JSON.parse(s.slice(MARK.length)))
  } catch {
    return null
  }
}

// ---- changing the selection

function change(m: Affine, make: (p: Project) => LeadLine[], how: StepMeta | false) {
  const { project, update } = useStore.getState()
  const selection = unlocked(useStore.getState().selection)
  const lines = make(project)
  const all = changeOf(selection, m, twinsNow(selection))
  update((p) => ({ ...p, lines, assignments: carryGlass(p.assignments, piecesOf(project), piecesOf(p, lines), all), ...(p.paint ? { paint: carryPaint(p.paint, piecesOf(project), all) } : {}) }), how)
}

function reshape(m: Affine, label: string) {
  const selection = unlocked(useStore.getState().selection)
  if (!selection.length) return
  const net = networkIn(useStore.getState().project)
  change(m, () => reshapeLines(net, changeOf(selection, m, twinsNow(selection, net)), isLoose(selection)), { label, kind: 'move' })
}

const centre = () => middleOf(boxOf(chosen()))
export const turnSelection = (deg: number) => chosen().length && reshape(turnBy(deg, centre()), 'Turned lines')
export const flipSelection = (axis: 'x' | 'y') => chosen().length && reshape(flipOver(axis, centre()), 'Flipped lines')
export function sizeSelection(w: number, h: number) {
  const b = boxOf(chosen())
  const [bw, bh] = [b.maxX - b.minX, b.maxY - b.minY]
  reshape(sizeBy(bw > 1e-6 ? w / bw : 1, bh > 1e-6 ? h / bh : 1, middleOf(b)), 'Resized lines')
}

let nudging = ''
/** Move the selection a little. A run of nudges is one step to undo. */
export function nudgeSelection(by: Pt) {
  const st = useStore.getState()
  const selection = unlocked(st.selection)
  if (!selection.length) return
  const run = selection.join()
  if (nudging !== run || !st.pendingBase || st.pendingMeta?.label !== 'Nudged lines') {
    st.checkpoint({ label: 'Nudged lines', kind: 'move' })
    nudging = run
  }
  const net = networkIn(st.project)
  const twins = twinsNow(selection, net)
  change(moveBy(by), () => (isLoose(selection) ? dragAlone(net.lines, selection, by, twins) : dragLines(net, selection, by, twins)), false)
}

// ---- the user's own shapes

export function saveShape(name: string) {
  const clip = clipSelection()
  if (!clip) return
  const { motifs, set } = useStore.getState()
  set({ motifs: [...motifs, { id: uid('shp_'), name: name.trim().slice(0, 60) || `Shape ${motifs.length + 1}`, ...clip }] })
}

export function placeShape(id: string) {
  const { motifs, project } = useStore.getState()
  const m = motifs.find((x) => x.id === id)
  if (m) placeClip(m, { x: project.width / 2, y: project.height / 2 }, `Placed ${m.name}`)
}
