/**
 * Trying out a change to the design. The changed lines are detected again from
 * scratch, the glass is carried over to the pieces that changed, and only those
 * are checked again. A change is kept only if it leaves the design better: fewer
 * problems, none of a new kind, no open lead, and no piece without its glass.
 */
import { grainAngleOf } from '../model/glass'
import type { Bar, SectionBreak, CheckSettings, GlassSheet, LayoutSettings, LeadLine, PanelShape, PieceAssignment, SeamSettings } from '../model/types'
import { checkPieces, checkStructure, type Issue, type IssueKind } from './checks'
import { nearestOnEdge, panelOf, type Panel } from './outline'
import { bbox, pointInShape } from './polygon'
import { assignmentsByPiece, detectPieces, type DetectResult, type Piece } from './regions'
import { findSections, markBreakEdges, type Sections } from './sections'
import { cuttingPieces } from './seams'
import type { Symmetry } from './shapes'
import type { Edge } from './structure'

/** Everything about a project that a fix needs, besides its lines and glass. */
export type FixContext = {
  width: number
  height: number
  shape?: PanelShape
  checks: CheckSettings
  layout: LayoutSettings
  seams: SeamSettings
  library: GlassSheet[]
  /** null when symmetry is off */
  symmetry: Symmetry | null
  /** reinforcing bars, and breaks between sections built on their own */
  bars?: Bar[]
  breaks?: SectionBreak[]
  id: () => string
}

export type Design = { lines: LeadLine[]; assignments: PieceAssignment[] }

export type Inspection = {
  design: Design
  panel: Panel
  det: DetectResult
  assigned: Map<string, PieceAssignment>
  /** problems of each piece, by piece id */
  issues: Map<string, Issue[]>
  /** hinge lines and points */
  structural: number
  /** null when the panel is built in one */
  sections: Sections | null
}

/** The same piece has the same key before and after a change (its id and number may differ). */
function keyOf(p: Piece): string {
  const b = bbox(p.outer)
  return [p.area, b.minX, b.minY, b.maxX, b.maxY].map((v) => v.toFixed(3)).join(',') + ':' + p.holes.length
}

function detectIn(ctx: FixContext, panel: Panel, lines: LeadLine[]): DetectResult {
  return detectPieces(ctx.width, ctx.height, panel.folds.length ? [...panel.folds, ...lines] : lines, panel.rect ? {} : { outline: panel.lines })
}

function check(ctx: FixContext, pieces: Piece[], assigned: Map<string, PieceAssignment>, cuts: Edge[]): Map<string, Issue[]> {
  const lib = new Map(ctx.library.map((g) => [g.id, g]))
  const found = checkPieces({
    pieces,
    cutting: cuttingPieces(markBreakEdges(pieces, cuts), ctx.seams),
    assigned,
    library: ctx.library,
    settings: ctx.checks,
    layout: ctx.layout,
    grainOf: (id) => {
      const a = assigned.get(id)
      return grainAngleOf(a, a?.glassId ? lib.get(a.glassId) : undefined)
    },
  })
  const out = new Map<string, Issue[]>(pieces.map((p) => [p.id, []]))
  for (const i of found) out.get(i.pieceId)!.push(i)
  return out
}

const sectionsIn = (ctx: FixContext, panel: Panel, lines: LeadLine[], pieces: Piece[]) => (ctx.breaks?.length ? findSections(panel, lines, pieces, ctx.breaks, []) : null)

/** A change may not undo a section break: the panel still divides the same way, along lead that is all still there. */
function keepsSections(ctx: FixContext, before: Sections | null, after: Sections | null, lines: LeadLine[]): boolean {
  if (!before || !after) return true
  const ids = new Set(lines.map((l) => l.id))
  return after.sections.length === before.sections.length && after.problems.length <= before.problems.length && ctx.breaks!.every((b) => b.lines.every((id) => ids.has(id)))
}

const structuralIn = (ctx: FixContext, panel: Panel, lines: LeadLine[], graph: DetectResult['graph'], cuts: Edge[]) =>
  checkStructure(ctx.width, ctx.height, lines, graph, ctx.checks, panel.rect ? undefined : (p) => nearestOnEdge(panel, p).d < 0.02, { bars: ctx.bars ?? [], cuts, lead: graph.edges.map(([u, v]) => [graph.verts[u], graph.verts[v]]) }).length

export function inspect(ctx: FixContext, design: Design): Inspection {
  const panel = panelOf(ctx.width, ctx.height, ctx.shape)
  const det = detectIn(ctx, panel, design.lines)
  const assigned = assignmentsByPiece(det.pieces, design.assignments)
  const sections = sectionsIn(ctx, panel, design.lines, det.pieces)
  const cuts = sections?.cuts ?? []
  return { design, panel, det, assigned, issues: check(ctx, det.pieces, assigned, cuts), structural: structuralIn(ctx, panel, design.lines, det.graph, cuts), sections }
}

const total = (pieces: Piece[]) => pieces.reduce((t, p) => t + p.area, 0)

/** The new piece that holds most of an old one (sampled on a grid). */
function homeOf(o: Piece, now: Piece[]): Piece | undefined {
  const b = bbox(o.outer)
  const N = 14
  const hits = now.map(() => 0)
  for (let i = 0; i <= N; i++)
    for (let j = 0; j < N; j++) {
      // the last row is the label point, which is always inside
      const q = i === N ? o.label : { x: b.minX + ((b.maxX - b.minX) * (i + 0.5)) / N, y: b.minY + ((b.maxY - b.minY) * (j + 0.5)) / N }
      if (!pointInShape(q, o.outer, o.holes)) continue
      const k = now.findIndex((n) => pointInShape(q, n.outer, n.holes))
      if (k >= 0) hits[k]++
      if (i === N) break
    }
  const most = Math.max(0, ...hits)
  return most ? now[hits.indexOf(most)] : undefined
}

export type Change = {
  after: Inspection
  /** pieces as they were, and as they are now */
  was: Piece[]
  now: Piece[]
  /** some piece ends up in a different glass, because pieces of two kinds became one */
  recoloured: boolean
}

/**
 * Try new lines on a design. Returns null unless the result is sound (no new open
 * lead, the panel still fully covered, `pieces` more pieces than before) and better.
 */
export function tryLines(ctx: FixContext, before: Inspection, lines: LeadLine[], pieces: (added: number) => boolean): Change | null {
  const { panel } = before
  const det = detectIn(ctx, panel, lines)
  if (det.dangling.length > before.det.dangling.length || det.gaps.length > before.det.gaps.length || det.looseEnds.length > before.det.looseEnds.length) return null
  if (!pieces(det.pieces.length - before.det.pieces.length)) return null
  if (Math.abs(total(det.pieces) - total(before.det.pieces)) > 1e-2) return null

  const oldByKey = new Map(before.det.pieces.map((p) => [keyOf(p), p]))
  const same = new Map<Piece, Piece>()
  const now: Piece[] = []
  for (const p of det.pieces) {
    const o = oldByKey.get(keyOf(p))
    if (o) {
      same.set(p, o)
      oldByKey.delete(keyOf(p))
    } else now.push(p)
  }
  const was = [...oldByKey.values()]
  if (!was.length || !now.length) return null

  // glass: unchanged pieces keep theirs untouched
  const glassOf = (o: Piece) => before.assigned.get(o.id)
  // a bought piece comes in one size, so nothing may reshape it
  if (was.some((o) => glassOf(o)?.ready)) return null
  const home = new Map(was.map((o) => [o, homeOf(o, now)]))
  const from = new Map<Piece, Piece>()
  // pieces that became one take the glass of the biggest that has any
  for (const o of [...was].sort((x, y) => Number(!!glassOf(y)?.glassId) - Number(!!glassOf(x)?.glassId) || y.area - x.area)) {
    const n = home.get(o)
    if (!n) return null
    if (!from.has(n)) from.set(n, o)
  }
  // a new part of a piece that was split
  for (const n of now) {
    if (from.has(n)) continue
    const o = was.find((x) => pointInShape(n.label, x.outer, x.holes))
    if (!o) return null
    from.set(n, o)
  }
  const inWas = (a: PieceAssignment) => was.some((o) => pointInShape(a.seed, o.outer, o.holes))
  const spare = new Set<string>()
  const carried: PieceAssignment[] = []
  for (const n of now) {
    const a = glassOf(from.get(n)!)
    if (!a) continue
    const id = spare.has(a.id) ? 'as_' + ctx.id() : a.id
    spare.add(a.id)
    const seed = pointInShape(a.seed, n.outer, n.holes) ? a.seed : n.label
    carried.push(id === a.id && seed === a.seed ? a : { ...a, id, seed })
  }
  const assignments = [...before.design.assignments.filter((a) => !inWas(a)), ...carried]
  const assigned = assignmentsByPiece(det.pieces, assignments)
  for (const n of now) if (assigned.get(n.id)?.glassId !== glassOf(from.get(n)!)?.glassId) return null
  for (const [n, o] of same) if (assigned.get(n.id)?.glassId !== glassOf(o)?.glassId) return null

  // problems: fewer in all, and no more of any one kind
  const sections = sectionsIn(ctx, panel, lines, det.pieces)
  if (!keepsSections(ctx, before.sections, sections, lines)) return null
  const cuts = sections?.cuts ?? []
  const issues = check(ctx, now, assigned, cuts)
  const count = (ps: Piece[], of: Map<string, Issue[]>) => {
    const m = new Map<IssueKind, number>()
    for (const p of ps) for (const i of of.get(p.id) ?? []) m.set(i.kind, (m.get(i.kind) ?? 0) + 1)
    return m
  }
  const a = count(was, before.issues)
  const b = count(now, issues)
  const sum = (m: Map<IssueKind, number>) => [...m.values()].reduce((t, v) => t + v, 0)
  if (sum(b) >= sum(a)) return null
  for (const [k, v] of b) if (v > (a.get(k) ?? 0)) return null
  const structural = structuralIn(ctx, panel, lines, det.graph, cuts)
  if (structural > before.structural) return null
  for (const [n, o] of same) issues.set(n.id, (before.issues.get(o.id) ?? []).map((i) => ({ ...i, pieceId: n.id, number: n.number })))

  // glass changes where merged pieces were of different kinds
  const recoloured = was.some((o) => {
    const old = glassOf(o)
    if (!old?.glassId) return false
    const nu = assigned.get(home.get(o)!.id)
    return nu?.glassId !== old.glassId || nu?.grainAngle !== old.grainAngle
  })
  return { after: { design: { lines, assignments }, panel, det, assigned, issues, structural, sections }, was, now, recoloured }
}
