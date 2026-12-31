/**
 * Splitting a large panel into sections that are built on their own. A break
 * follows whole lead lines, so it moves with the design; the sections are the
 * areas those lines divide the panel into.
 */
import { uid } from '../model/defaults'
import { grainAngleOf } from '../model/glass'
import type { GlassSheet, LayoutSettings, LeadLine, PieceAssignment, Project, Pt, SectionBreak, SectionName } from '../model/types'
import { flattenLine, isCurve, nearestOnLine, splitLine } from './bezier'
import { planLayout, type GlassPlan, type NestPiece } from './nesting'
import { panelOf, type Panel } from './outline'
import { area, bbox, pointInShape, type BBox, type Poly } from './polygon'
import { assignmentsByPiece, detectPieces, type DetectResult, type EdgeKind, type Piece } from './regions'
import type { CuttingPiece } from './seams'
import { onCut, type Edge } from './structure'
import { add, dist, dot, lerp, norm, scale, segmentDistance, segmentIntersection, sub } from './vec'

export const NO_BREAKS: SectionBreak[] = []
export const NO_NAMES: SectionName[] = []

export type Section = {
  id: string
  name: string
  /** false when the name is only its place in the order (Section A, B…) */
  named: boolean
  outer: Poly
  holes: Poly[]
  bbox: BBox
  /** a point well inside, which keeps the name with the section */
  seed: Pt
  pieces: Piece[]
}

export type BreakProblem = { breakId: string; message: string; at?: Pt }

export type Sections = {
  /** one section (the whole panel) when there are no breaks */
  sections: Section[]
  /** the lead between sections */
  cuts: Edge[]
  problems: BreakProblem[]
}

const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26))
const ringEdges = (r: Poly): Edge[] => r.map((p, i) => [p, r[(i + 1) % r.length]])
const edgesOf = (s: { outer: Poly; holes: Poly[] }) => [s.outer, ...s.holes].flatMap(ringEdges)

/** The areas some lead lines divide the panel into, ignoring all other lead. */
const areas = (panel: Panel, lines: LeadLine[]) => detectPieces(panel.width, panel.height, lines, panel.rect ? {} : { outline: panel.lines })

const outlineOf = (r: DetectResult) =>
  r.pieces.flatMap((p) => {
    const kinds = [p.edgeKinds, ...p.holeEdgeKinds]
    return [p.outer, ...p.holes].flatMap((ring, k) => ringEdges(ring).filter((_, i) => kinds[k][i] === 'interior'))
  })

const spot = (p: Pt) => `${+p.x.toFixed(1)}" across, ${+p.y.toFixed(1)}" down`

export function findSections(panel: Panel, lines: LeadLine[], pieces: Piece[], breaks: SectionBreak[], names: SectionName[]): Sections {
  const byId = new Map(lines.map((l) => [l.id, l]))
  const linesOf = (bs: SectionBreak[]) => [...new Set(bs.flatMap((b) => b.lines))].flatMap((id) => byId.get(id) ?? [])
  const all = areas(panel, linesOf(breaks))
  const problems: BreakProblem[] = []
  for (const b of breaks) {
    const missing = b.lines.filter((id) => !byId.has(id)).length
    // it does its job if there are fewer sections without it
    if (areas(panel, linesOf(breaks.filter((x) => x !== b))).pieces.length < all.pieces.length) continue
    const at = looseEnd(all, linesOf([b]))
    problems.push({
      breakId: b.id,
      at,
      message:
        missing === b.lines.length
          ? 'The lead this break followed has been deleted. Remove the break, or undo.'
          : missing
            ? 'Part of the lead this break followed has been deleted, so it no longer divides the panel.'
            : at
              ? `This break stops short at ${spot(at)}. It has to run from edge to edge, or to another break, to divide the panel.`
              : 'This break doesn’t divide the panel: the glass on both sides is still in one section.',
    })
  }
  const sections = all.pieces.map((r, i): Section => {
    // the latest name given inside it wins
    const own = names.filter((n) => pointInShape(n.seed, r.outer, r.holes)).at(-1)
    return {
      id: `s${i + 1}`,
      name: own?.name ?? (all.pieces.length > 1 ? `Section ${letter(i)}` : 'Whole panel'),
      named: !!own,
      outer: r.outer,
      holes: r.holes,
      bbox: bbox(r.outer),
      seed: r.label,
      pieces: [],
    }
  })
  for (const p of pieces) sections.find((s) => pointInShape(p.label, s.outer, s.holes))?.pieces.push(p)
  return { sections, cuts: outlineOf(all), problems }
}

/** A free end of a break that doesn't reach anything. */
function looseEnd(r: DetectResult, lines: LeadLine[]): Pt | undefined {
  return [...r.gaps.map((g) => g.at), ...r.looseEnds].find((p) => lines.some((l) => dist(p, l.p0) < 0.02 || dist(p, l.p1) < 0.02))
}

/** What the chosen lines would do as a new break. */
export function tryBreak(panel: Panel, lines: LeadLine[], breaks: SectionBreak[], ids: string[], path: Edge[] | null = null): { before: number; after: number; at?: Pt } {
  const have = new Set(breaks.flatMap((b) => b.lines))
  const picked = new Set(ids)
  const before = areas(panel, lines.filter((l) => have.has(l.id))).pieces.length
  const chosen = path ? path.map(([p0, p1], i) => ({ id: `path${i}`, p0, p1 })) : lines.filter((l) => picked.has(l.id))
  const r = areas(panel, [...lines.filter((l) => have.has(l.id)), ...chosen])
  return { before, after: r.pieces.length, at: looseEnd(r, chosen) }
}

/**
 * Pieces as they are cut: along a break each section has its own edge channel,
 * so the glass there stops short as it does at the outside edge. A piece side
 * only partly on a break is treated as all on it, so the glass always fits.
 */
export function markBreakEdges(pieces: Piece[], cuts: Edge[]): Piece[] {
  if (!cuts.length) return pieces
  const boxes = cuts.map((c) => bbox(c))
  const mark = (ring: Poly, kinds: EdgeKind[]): EdgeKind[] => {
    let changed = false
    const out = kinds.map((k, i): EdgeKind => {
      if (k === 'border') return k
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const bb = bbox([a, b])
      const L = dist(a, b)
      const dir = norm(sub(b, a))
      const on = cuts.reduce((t, [p, q], c) => {
        const x = boxes[c]
        if (x.maxX < bb.minX - 0.02 || x.minX > bb.maxX + 0.02 || x.maxY < bb.minY - 0.02 || x.minY > bb.maxY + 0.02) return t
        const u = [dot(dir, sub(p, a)), dot(dir, sub(q, a))].sort((m, n) => m - n)
        const t0 = Math.max(0, u[0])
        const t1 = Math.min(L, u[1])
        if (t1 - t0 < 1e-6) return t
        return onCut(add(a, scale(dir, (t0 + t1) / 2)), [cuts[c]]) ? t + t1 - t0 : t
      }, 0)
      if (on < Math.min(0.125, L / 2)) return k
      changed = true
      return 'border'
    })
    return changed ? out : kinds
  }
  return pieces.map((p) => {
    const edgeKinds = mark(p.outer, p.edgeKinds)
    const holeEdgeKinds = p.holes.map((h, i) => mark(h, p.holeEdgeKinds[i]))
    return edgeKinds === p.edgeKinds && holeEdgeKinds.every((k, i) => k === p.holeEdgeKinds[i]) ? p : { ...p, edgeKinds, holeEdgeKinds }
  })
}

// ---------------------------------------------------------------------------
// straight breaks

export type Axis = 'h' | 'v'

/** The parts of a straight horizontal or vertical line that lie inside the panel. */
export function straightCut(panel: Panel, axis: Axis, at: number): Edge[] {
  const P = (along: number): Pt => (axis === 'h' ? { x: along, y: at } : { x: at, y: along })
  if (at <= 0 || at >= (axis === 'h' ? panel.height : panel.width)) return []
  if (panel.rect) return [[P(0), P(axis === 'h' ? panel.width : panel.height)]]
  const hits: number[] = []
  for (const [a, b] of panel.polys.flatMap(ringEdges)) {
    const [a0, a1, b0, b1] = axis === 'h' ? [a.y, a.x, b.y, b.x] : [a.x, a.y, b.x, b.y]
    if (a0 > at !== b0 > at) hits.push(a1 + ((at - a0) / (b0 - a0)) * (b1 - a1))
  }
  hits.sort((x, y) => x - y)
  const out: Edge[] = []
  for (let i = 0; i + 1 < hits.length; i += 2) if (hits[i + 1] - hits[i] > 0.02) out.push([P(hits[i]), P(hits[i + 1])])
  return out
}

/** Area of the part of a polygon before a horizontal or vertical line. */
function areaBefore(poly: Poly, axis: Axis, at: number): number {
  const v = (p: Pt) => (axis === 'h' ? p.y : p.x)
  const out: Poly = []
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]
    if (v(a) <= at) out.push(a)
    if (v(a) <= at !== v(b) <= at) out.push(lerp(a, b, (at - v(a)) / (v(b) - v(a))))
  })
  return out.length < 3 ? 0 : area(out)
}

/** How many pieces a straight break would cut, and how many of those would leave a sliver or a tiny bit. */
export function cutCost(pieces: Piece[], axis: Axis, at: number, small: { minWidth: number; minArea: number }): { cut: number; small: number } {
  let cut = 0
  let bad = 0
  for (const p of pieces) {
    const b = bbox(p.outer)
    const [lo, hi] = axis === 'h' ? [b.minY, b.maxY] : [b.minX, b.maxX]
    if (at <= lo + 0.02 || at >= hi - 0.02) continue
    cut++
    const part = areaBefore(p.outer, axis, at)
    if (at - lo < small.minWidth || hi - at < small.minWidth || part < small.minArea || area(p.outer) - part < small.minArea) bad++
  }
  return { cut, small: bad }
}

/** The spot near a straight break that leaves the fewest small bits, then cuts the fewest pieces. */
export function betterCut(pieces: Piece[], axis: Axis, at: number, size: number, small: { minWidth: number; minArea: number }, within = 4): number {
  let best = at
  let bestKey = [Infinity, Infinity, Infinity]
  for (let k = -within * 8; k <= within * 8; k++) {
    const x = Math.round((at + k / 8) * 8) / 8
    if (x < 1 || x > size - 1) continue
    const c = cutCost(pieces, axis, x, small)
    const key = [c.small, c.cut, Math.abs(x - at)]
    const d = key.findIndex((v, i) => v !== bestKey[i])
    if (d >= 0 && key[d] < bestKey[d]) {
      best = x
      bestKey = key
    }
  }
  return best
}

const detect = (p: Project) => {
  const panel = panelOf(p.width, p.height, p.shape)
  return { panel, pieces: areas(panel, p.lines).pieces }
}

/** Draw a straight break right across the panel. Pieces it cuts in two keep their glass on both sides. */
export function addStraightBreak(p: Project, axis: Axis, at: number): Project {
  const { panel, pieces } = detect(p)
  const lines = straightCut(panel, axis, at).map(([p0, p1]) => ({ id: uid('ln_'), p0, p1 }))
  if (!lines.length) return p
  const next: Project = { ...p, lines: [...p.lines, ...lines], breaks: [...(p.breaks ?? []), { id: uid('brk_'), lines: lines.map((l) => l.id), own: true }] }
  const was = assignmentsByPiece(pieces, p.assignments)
  const now = detect(next).pieces
  const has = assignmentsByPiece(now, p.assignments)
  const extra: PieceAssignment[] = []
  for (const n of now) {
    if (has.has(n.id)) continue
    const from = pieces.find((o) => pointInShape(n.label, o.outer, o.holes))
    const a = from && was.get(from.id)
    if (a) extra.push({ ...a, id: uid('as_'), seed: n.label })
  }
  return extra.length ? { ...next, assignments: [...p.assignments, ...extra] } : next
}

/** Take a break away. Lines drawn just for it go too, and the pieces join up again. */
export function removeBreak(p: Project, id: string): Project {
  const b = p.breaks?.find((x) => x.id === id)
  if (!b) return p
  const others = p.breaks!.filter((x) => x.id !== id)
  const shared = new Set(others.flatMap((x) => x.lines))
  const gone = new Set(b.own ? b.lines.filter((l) => !shared.has(l)) : [])
  const next: Project = { ...p, breaks: others, lines: gone.size ? p.lines.filter((l) => !gone.has(l.id)) : p.lines }
  if (!others.length) delete next.breaks
  if (!gone.size) return next
  // two halves become one piece again: keep one piece of glass for it (the one already shown)
  const now = detect(next).pieces
  const keep = new Set([...assignmentsByPiece(now, p.assignments).values()].map((a) => a.id))
  return { ...next, assignments: p.assignments.filter((a) => keep.has(a.id) || !now.some((n) => pointInShape(a.seed, n.outer, n.holes))) }
}

/**
 * Lines get new ids when they are split or trimmed. Point breaks at the lines
 * that now lie where the old ones did.
 */
export function followLines(before: Project, after: Project): Project {
  if (!after.breaks?.length || before.lines === after.lines) return after
  const now = new Set(after.lines.map((l) => l.id))
  if (after.breaks.every((b) => b.lines.every((id) => now.has(id)))) return after
  const was = new Map(before.lines.map((l) => [l.id, l]))
  const fresh = after.lines.filter((l) => !was.has(l.id))
  let changed = false
  const breaks = after.breaks.map((b) => {
    const lines = b.lines.flatMap((id) => {
      const old = was.get(id)
      if (now.has(id) || !old) return [id]
      const on = fresh.filter((l) => flattenLine(l).every((q) => nearestOnLine(old, q).d < 0.02))
      if (!on.length) return [id]
      changed = true
      return on.map((l) => l.id)
    })
    return { ...b, lines: [...new Set(lines)] }
  })
  return changed ? { ...after, breaks } : after
}

// ---------------------------------------------------------------------------
// following the lead

export type LeadPath = { lines: string[]; edges: Edge[] }

/**
 * Carry a part-picked break on along the lead, by the straightest short way,
 * until both ends reach the edge or another break. Returns the lines used and
 * exactly which stretches of lead the break takes, or null when there is no way
 * through.
 */
export function followLead(panel: Panel, lines: LeadLine[], graph: DetectResult['graph'], cuts: Edge[], picked: string[]): LeadPath | null {
  const { verts, edges } = graph
  // which line each edge of the lead network belongs to
  const flat = lines.map((l) => {
    const pts = flattenLine(l)
    return { id: l.id, box: bbox(pts), edges: pts.slice(1).map((p, i): Edge => [pts[i], p]) }
  })
  const lineOf = (m: Pt) => {
    let best: string | undefined
    let bestD = 0.02
    for (const l of flat) {
      if (m.x < l.box.minX - 0.02 || m.x > l.box.maxX + 0.02 || m.y < l.box.minY - 0.02 || m.y > l.box.maxY + 0.02) continue
      for (const [a, b] of l.edges) {
        const d = segmentDistance(m, a, b)
        if (d < bestD) {
          bestD = d
          best = l.id
        }
      }
    }
    return best
  }
  const border = panel.rect ? ringEdges([{ x: 0, y: 0 }, { x: panel.width, y: 0 }, { x: panel.width, y: panel.height }, { x: 0, y: panel.height }]) : panel.polys.flatMap(ringEdges)
  const target = verts.map((v) => onCut(v, border) || onCut(v, cuts))
  const adj: { to: number; line: string }[][] = verts.map(() => [])
  const chosen = new Set(picked)
  const path: Edge[] = []
  const degree = new Map<number, number>()
  for (const [u, v] of edges) {
    const line = lineOf(lerp(verts[u], verts[v], 0.5))
    if (!line) continue
    adj[u].push({ to: v, line })
    adj[v].push({ to: u, line })
    if (!chosen.has(line)) continue
    path.push([verts[u], verts[v]])
    for (const w of [u, v]) degree.set(w, (degree.get(w) ?? 0) + 1)
  }
  if (!path.length) return null
  const used = new Set(degree.keys())
  for (const [end] of [...degree].filter(([v, d]) => d === 1 && !target[v])) {
    const back = adj[end].find((e) => chosen.has(e.line))!
    // shortest way, where turning costs extra; the state is the edge just walked
    const start = `${back.to}>${end}`
    const cost = new Map<string, number>([[start, 0]])
    const prev = new Map<string, { from: string; line: string }>()
    const open = new Map<string, { a: number; b: number }>([[start, { a: back.to, b: end }]])
    let found: string | null = null
    while (open.size) {
      let key = ''
      for (const k of open.keys()) if (!key || cost.get(k)! < cost.get(key)!) key = k
      const { a, b } = open.get(key)!
      open.delete(key)
      if (b !== end && target[b]) {
        found = key
        break
      }
      const dir = norm(sub(verts[b], verts[a]))
      for (const e of adj[b]) {
        if (e.to === a || used.has(e.to)) continue
        const k = `${b}>${e.to}`
        const c = cost.get(key)! + dist(verts[b], verts[e.to]) + 3 * (1 - dot(dir, norm(sub(verts[e.to], verts[b]))))
        if (c >= (cost.get(k) ?? Infinity)) continue
        cost.set(k, c)
        prev.set(k, { from: key, line: e.line })
        open.set(k, { a: b, b: e.to })
      }
    }
    if (!found) return null
    for (let k = found; prev.has(k); k = prev.get(k)!.from) {
      chosen.add(prev.get(k)!.line)
      const [u, v] = k.split('>').map(Number)
      path.push([verts[u], verts[v]])
      used.add(v)
    }
  }
  return { lines: [...chosen], edges: path }
}

/**
 * Make a break of just some stretches of lead. Lines the break leaves part way
 * are divided there, which changes nothing in the design.
 */
export function addLeadBreak(p: Project, ids: string[], edges: Edge[] | null): Project {
  const using = new Set(ids)
  const taken: string[] = []
  // divided lines go to the end, where replaying the step puts them too
  const parts: LeadLine[] = []
  const kept = p.lines.filter((l) => {
    if (!using.has(l.id)) return true
    const at = edges ? pathEnds(l, edges) : []
    if (!at.length) {
      taken.push(l.id)
      return true
    }
    let rest = l
    let from = 0
    for (const t of [...at, 1]) {
      let part = rest
      if (t < 1) [part, rest] = splitLine(rest, (t - from) / (1 - from), uid('ln_'), uid('ln_'))
      from = t
      parts.push(part)
      const pts = flattenLine(part)
      const mid = pts.length > 2 ? pts[Math.floor(pts.length / 2)] : lerp(part.p0, part.p1, 0.5)
      if (onCut(mid, edges!)) taken.push(part.id)
    }
    return false
  })
  return { ...p, lines: parts.length ? [...kept, ...parts] : p.lines, breaks: [...(p.breaks ?? []), { id: uid('brk_'), lines: taken }] }
}

/** Where along a line (0 to 1, not the ends) the path joins or leaves it. */
function pathEnds(l: LeadLine, edges: Edge[]): number[] {
  const mine = edges.filter(([a, b]) => nearestOnLine(l, a).d < 0.02 && nearestOnLine(l, b).d < 0.02 && nearestOnLine(l, lerp(a, b, 0.5)).d < 0.02)
  const seen = mine.flat()
  return seen
    .filter((q) => seen.filter((o) => dist(o, q) < 1e-9).length === 1)
    .map((q) => nearestOnLine(l, q))
    .filter((n) => dist(n.point, l.p0) > 0.02 && dist(n.point, l.p1) > 0.02)
    .map((n) => n.t)
    .sort((a, b) => a - b)
}

// ---------------------------------------------------------------------------
// one section at a time

/** The glass one section needs, laid out as if it were cut on its own from the whole library. */
export function sectionGlass(section: Section, cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[], layout: LayoutSettings): { plans: GlassPlan[]; noGlass: number } {
  const lib = new Map(library.map((g) => [g.id, g]))
  const cuts = new Map(cutting.map((c) => [c.pieceId, c]))
  const groups = new Map<string, NestPiece[]>()
  let noGlass = 0
  for (const p of section.pieces) {
    const a = assigned.get(p.id)
    const g = lib.get(a?.glassId ?? '')
    const c = cuts.get(p.id)
    if (!g && !a?.ready) noGlass++
    if (!g || !c || c.collapsed) continue
    const family = g.parentId ?? g.id
    const list = groups.get(family) ?? []
    list.push({ pieceId: p.id, number: p.number, outline: c.outline, grainAngle: g.grain === 'none' ? undefined : grainAngleOf(a, g) })
    groups.set(family, list)
  }
  return { plans: planLayout(groups, library, layout), noGlass }
}

/** The lead inside a section, cut off at its edge; lead along the edge is left to its outline. */
export function leadInside(section: Section, lines: LeadLine[]): LeadLine[] {
  const ring = edgesOf(section)
  const out: LeadLine[] = []
  for (const l of lines) {
    const pts = flattenLine(l, 0.005)
    const parts: Edge[] = []
    let whole = true
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]]
      const L = dist(a, b)
      if (L < 1e-9) continue
      const dir = norm(sub(b, a))
      const ts = [0, L]
      for (const [p, q] of ring) {
        const bb = bbox([p, q])
        if (bb.maxX < Math.min(a.x, b.x) - 0.02 || bb.minX > Math.max(a.x, b.x) + 0.02 || bb.maxY < Math.min(a.y, b.y) - 0.02 || bb.minY > Math.max(a.y, b.y) + 0.02) continue
        const hit = segmentIntersection(a, b, p, q)
        if (hit) ts.push(hit.t * L)
        for (const e of [p, q]) {
          const t = dot(dir, sub(e, a))
          if (t > 0 && t < L && dist(e, add(a, scale(dir, t))) < 0.02) ts.push(t)
        }
      }
      ts.sort((x, y) => x - y)
      for (let k = 0; k + 1 < ts.length; k++) {
        if (ts[k + 1] - ts[k] < 1e-6) continue
        const m = add(a, scale(dir, (ts[k] + ts[k + 1]) / 2))
        if (pointInShape(m, section.outer, section.holes) && !onCut(m, ring)) parts.push([add(a, scale(dir, ts[k])), add(a, scale(dir, ts[k + 1]))])
        else whole = false
      }
    }
    if (whole && (isCurve(l) || parts.length)) out.push(l)
    else parts.forEach(([p0, p1], i) => out.push({ id: `${l.id}/${i}`, p0, p1 }))
  }
  return out
}
