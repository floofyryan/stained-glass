/**
 * Changes with settings, as pure functions of a project, so a timeline step
 * made by one of them can be re-run later on a different starting point with
 * different settings.
 */
import { carryDesign, carryStrokes, designMap, type CarryMode } from '../geometry/carry'
import { buildObject } from '../geometry/object3d'
import { eachCopper, mapCopper, onGlass } from '../geometry/copper'
import { carryFittings, refitFittings, shiftFittings } from '../geometry/fittings'
import { addShapedBorder, insidePanel, panelOf } from '../geometry/outline'
import { addBorder, applyAffine, clipLinesToPanel, dedupeLines, refitLines, transformLine, type BorderDesign } from '../geometry/shapes'
import { pointInShape } from '../geometry/polygon'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { moveStructure } from '../geometry/structure'
import { glassText, placeText, setInLead, undo, wireText, type TextAround, type TextPlace, type WireStyle } from '../geometry/text'
import type { CopperKind, CopperLine, Fitting, LeadLine, ObjectParams, PanelShape, PieceAssignment, Project, Pt } from '../model/types'
import { uid } from '../model/defaults'
import { meshFromObject } from '../mesh/mesh'
import type { Mesh, Object3D } from '../model/types'
import { runFeature } from '../features/run'
import type { Feature, RunContext, RunResult } from '../features/types'
import { defaultParams } from '../geometry/object3d'
import type { StepEdit } from './timeline'

const fromObject = new WeakMap<Object3D, Mesh>()
/** A project's shape as a mesh: the saved model, or its 3D object turned into one. */
export function meshOf(p: Project): Mesh | null {
  const o = p.shape?.object
  if (!o) return null
  if (o.params.kind === 'mesh' && o.params.mesh) return o.params.mesh
  let m = fromObject.get(o)
  if (!m) fromObject.set(o, (m = meshFromObject(o)))
  return m
}

/** The settings for a project's object once it is a modelled mesh. */
export function meshParams(p: Project, mesh: Mesh): ObjectParams {
  const o = p.shape?.object
  const base = o?.params.kind === 'mesh' ? o.params : { ...defaultParams('mesh'), top: o?.params.top ?? true, bottom: o?.params.bottom ?? true }
  return { ...base, kind: 'mesh', mesh }
}

/** Run a modelling step on a project. */
export function applyFeature(p: Project, f: Feature, ctx: RunContext = {}): { project: Project; result: RunResult } | { error: string } {
  const m = meshOf(p)
  if (!m) return { error: 'This project isn’t a 3D object.' }
  const result = runFeature(m, f, ctx)
  if ('error' in result) return result
  const project = applyObject(p, meshParams(p, result.mesh), 'stay')
  return 'error' in project ? project : { project, result }
}

const newLineId = () => uid('ln_')

/** The project's copper changed by `fn`, to spread into a project (nothing when there is none). */
export const copperPatch = (p: Project, fn: (copper: CopperLine[]) => CopperLine[]): { copper?: CopperLine[] } => (p.copper?.length ? { copper: fn(p.copper) } : {})

/** The same for its hardware. */
export const fittingPatch = (p: Project, fn: (fittings: Fitting[]) => Fitting[]): { fittings?: Fitting[] } => (p.fittings?.length ? { fittings: fn(p.fittings) } : {})

/** Everything laid on the glass, when the panel's size or edge changes: stretched and cut like the lead under it. */
export function refitAccessories(p: Project, to: ReturnType<typeof panelOf>) {
  const from = panelOf(p.width, p.height, p.shape)
  return { ...copperPatch(p, (cu) => eachCopper(cu, (ls) => refitLines(ls, from, to, newLineId))), ...fittingPatch(p, (fs) => refitFittings(fs, from, to)) }
}

export type BorderSettings = { width: number; corners: 'square' | 'mitre'; design: BorderDesign; pieces: number | null }

export function applyShape(p: Project, shape: PanelShape): Project {
  const from = panelOf(p.width, p.height, p.shape)
  const to = panelOf(p.width, p.height, shape)
  const next = { ...p, shape: shape.kind === 'rect' ? undefined : shape }
  if (from.rect && to.rect) return next
  return { ...next, ...refitAccessories(p, to), lines: refitLines(p.lines, from, to, newLineId), assignments: p.assignments.filter((a) => insidePanel(to, a.seed)) }
}

export function applyBorder(p: Project, b: BorderSettings): Project | { error: string } {
  const panel = panelOf(p.width, p.height, p.shape)
  // copper and gems shrink with the design; otherwise they stay put, over the border too
  const laid = (map?: (q: Pt) => Pt) => (map ? { ...copperPatch(p, (cu) => mapCopper(cu, map)), ...fittingPatch(p, (fs) => shiftFittings(fs, map, panel)) } : {})
  if (!panel.rect) {
    const r = addShapedBorder(panel, p.lines, b.width, b.design, b.pieces ?? undefined, newLineId, (ls, inner) => clipLinesToPanel(ls, inner, 'inside', newLineId), dedupeLines)
    if ('error' in r) return r
    let assignments = p.assignments
    if (r.map) assignments = assignments.map((a) => ({ ...a, seed: r.map!(a.seed) }))
    else if (b.design === 'clip') assignments = assignments.filter((a) => r.inside(a.seed))
    return { ...p, ...laid(r.map), lines: r.lines, assignments, ...(r.map ? moveStructure(p, r.map) : {}) }
  }
  const r = addBorder(p.width, p.height, p.lines, b.width, b.corners, b.design, newLineId)
  let assignments = p.assignments
  // glass stays with its pieces: shrink seeds with the design, or drop seeds now in the band
  if (r.map) assignments = assignments.map((a) => ({ ...a, seed: r.map!(a.seed) }))
  else if (b.design === 'clip') assignments = assignments.filter((a) => a.seed.x > r.inner.x0 && a.seed.x < r.inner.x1 && a.seed.y > r.inner.y0 && a.seed.y < r.inner.y1)
  return { ...p, ...laid(r.map), lines: r.lines, assignments, ...(r.map ? moveStructure(p, r.map) : {}) }
}

/**
 * A 3D object with new sizes or a new shape. Lines and glass follow the faces
 * they are on (see geometry/carry); what no face covers any more is dropped.
 */
export function applyObject(p: Project, params: ObjectParams, mode: CarryMode = params.kind === 'mesh' ? 'stay' : 'stretch'): Project | { error: string } {
  let b
  try {
    b = buildObject(params)
  } catch (e) {
    return { error: (e as Error).message }
  }
  if (b.overlaps) return { error: 'Some faces would overlap when laid flat.' }
  const old = p.shape?.object
  const next: Project = { ...p, width: b.width, height: b.height, shape: b.shape, lines: [], assignments: [], ...(p.copper ? { copper: [] } : {}), ...(p.fittings ? { fittings: [] } : {}) }
  if (!old || !old.faces.length) return next
  const nu = b.shape.object!
  const out = carryDesign(p, next, old, nu, newLineId, mode)
  if (!p.paint?.length && !p.copper?.length && !p.fittings?.length) return out
  // what lies on the glass goes with the faces it is on
  const { paint: _, ...rest } = out
  const { line, point } = designMap(old, nu, mode, newLineId)
  const paint = carryStrokes(p.paint ?? [], point)
  return { ...rest, ...(paint.length ? { paint } : {}), ...copperPatch(p, (cu) => eachCopper(cu, (ls) => ls.flatMap(line))), ...fittingPatch(p, (fs) => carryFittings(fs, point)) }
}

// ---------------------------------------------------------------------------
// text

/** Lettering as it was asked for, so it can be changed later: glass letters in the lead, or wire and tape on top. */
export type TextSettings = {
  on: 'lead' | 'copper'
  value: string
  /** height of a capital (in); made smaller if there isn't room */
  height: number
  at: Pt
  /** degrees clockwise from upright */
  turn: number
  /** lead: what joins the letters to the design, and the glass they are cut from */
  around: TextAround
  glassId?: string
  /** … and what is behind them */
  behindId?: string
  /** copper: the lettering, and what it is made of */
  style: WireStyle
  kind: CopperKind
  width: number
}

/** Where text would go, for showing it before it is put down. Null when there is nothing to write. */
export function settleText(p: Project, t: TextSettings, snap = 0): TextPlace | null {
  const glass = t.on === 'lead'
  const place = placeText((h) => (glass ? glassText(t.value, h) : wireText(t.value, t.style, h)), {
    height: t.height,
    at: t.at,
    turn: t.turn,
    panel: panelOf(p.width, p.height, p.shape),
    object: p.shape?.object,
    glass,
    snap,
  })
  return place.layout.lines.length ? place : null
}

export function applyText(p: Project, t: TextSettings): Project | { error: string } {
  const place = settleText(p, t)
  if (!place) return { error: 'Type some letters or numbers first.' }
  const panel = panelOf(p.width, p.height, p.shape)
  if (t.on === 'copper') {
    const id = () => uid('cu_')
    const lines = onGlass(place.layout.lines.map((l) => transformLine(l, place.m, id())), panel, id)
    const group = uid('tx_')
    return { ...p, copper: [...(p.copper ?? []), ...lines.map((l): CopperLine => ({ ...l, kind: t.kind, width: t.width, group }))] }
  }
  const { box } = place
  const back = undo(place.m)
  /** in the box the letters stand in */
  const behind = (q: Pt) => {
    const l = applyAffine(back, q)
    return l.x > box.x0 && l.x < box.x1 && l.y > box.y0 && l.y < box.y1
  }
  const r = setInLead(place, t.around, p.lines, panel, newLineId)
  // pieces the letters divide keep their glass, and the letters get their own
  const find = (lines: LeadLine[]) => detectPieces(p.width, p.height, [...panel.folds, ...lines], panel.rect ? {} : { outline: panel.lines }).pieces
  const before = find(p.lines)
  const glass = assignmentsByPiece(before, p.assignments)
  const assignments: PieceAssignment[] = []
  for (const piece of find(r.lines)) {
    const inside = (q: Pt) => pointInShape(q, piece.outer, piece.holes)
    if (r.seeds.some(inside)) {
      if (t.glassId) assignments.push({ id: uid('as_'), seed: piece.label, glassId: t.glassId })
      continue
    }
    if (t.behindId && behind(piece.label)) {
      assignments.push({ id: uid('as_'), seed: piece.label, glassId: t.behindId })
      continue
    }
    const own = [...p.assignments].reverse().find((a) => inside(a.seed))
    const was = before.find((b) => pointInShape(piece.label, b.outer, b.holes))
    const from = was && glass.get(was.id)
    if (own && own.id === from?.id) assignments.push(own)
    else if (from) assignments.push({ ...from, id: uid('as_'), seed: piece.label })
  }
  return { ...p, lines: r.lines, assignments }
}

/** Re-run a feature step's settings on a project. */
export function runEdit(p: Project, e: StepEdit): Project | { error: string } {
  if (e.kind === 'shape') return applyShape(p, e.shape ?? { kind: 'rect' })
  if (e.kind === 'border') return applyBorder(p, e)
  if (e.kind === 'text') return applyText(p, e.text)
  if (e.kind === 'feature') {
    const r = applyFeature(p, e.feature)
    return 'error' in r ? r : r.project
  }
  return applyObject(p, e.params, e.carry)
}
