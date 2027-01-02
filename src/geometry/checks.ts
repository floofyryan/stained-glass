import type { CheckSettings, GlassSheet, LeadLine, LayoutSettings, PieceAssignment, Pt } from '../model/types'
import { area, closestOnPoly, convexHull, distToPolyBoundary, ensureOrientation, minAreaRect, perimeter, pointInShape, rayCast, rotatedSize, signedArea, type Poly } from './polygon'
import type { Piece } from './regions'
import type { CuttingPiece } from './seams'
import { within, type SizeLimit } from '../model/workshop'
import { add, cross, dist, dot, norm, rotate, scale, sub } from './vec'
import polylabel from 'polylabel'

export type IssueKind = 'hinge-line' | 'hinge-point' | 'tiny' | 'narrow' | 'thin' | 'inside-curve' | 'inside-corner' | 'sharp' | 'too-big' | 'over-limit' | 'island' | 'panel-big'

/** What to draw to show a problem: the parts at fault, and how far out they are. */
export type Show = {
  /** lead at fault */
  lines?: { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }[]
  /** a distance that is wrong */
  measure?: [Pt, Pt]
  /** a faint line to measure from */
  across?: [Pt, Pt]
  /** a corner: a point along one side, the corner, a point along the other */
  corner?: [Pt, Pt, Pt]
  /** the widest circle that fits */
  circle?: { at: Pt; r: number }
  /** a whole piece */
  area?: { outer: Poly; holes: Poly[] }
  /** a few words beside it */
  note: string
}

export type Issue = {
  id: string
  pieceId: string
  number: number
  kind: IssueKind
  severity: 'error' | 'warning'
  message: string
  at: Pt
  /** suggested split line (both ends on the piece outline) */
  split?: [Pt, Pt]
  show: Show
}

export const ISSUE_LABEL: Record<IssueKind, string> = {
  tiny: 'Tiny piece',
  narrow: 'Too narrow',
  thin: 'Thin point',
  'inside-curve': 'Deep inside curve',
  'inside-corner': 'Inside corner',
  sharp: 'Sharp point',
  'too-big': 'Too big for your glass',
  'over-limit': 'Over your size limit',
  'panel-big': 'Bigger than your bench',
  island: 'Piece with an island',
  'hinge-line': 'Hinge line',
  'hinge-point': 'Hinge point',
}

const fmt = (v: number) => {
  const s = Math.round(v * 16)
  const w = Math.floor(s / 16)
  let n = s % 16
  let d = 16
  while (n && n % 2 === 0) {
    n /= 2
    d /= 2
  }
  return n ? (w ? `${w} ${n}/${d}"` : `${n}/${d}"`) : `${w}"`
}

// ---------------------------------------------------------------------------
// helpers

type Ring = { pts: Poly; cum: number[]; per: number }

function ringOf(p: Poly): Ring {
  const cum = [0]
  for (let i = 1; i <= p.length; i++) cum.push(cum[i - 1] + dist(p[i - 1], p[i % p.length]))
  return { pts: p, cum, per: cum[p.length] }
}

function pointAtArc(r: Ring, s: number): Pt {
  s = ((s % r.per) + r.per) % r.per
  let lo = 0
  let hi = r.pts.length
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (r.cum[m] <= s) lo = m
    else hi = m
  }
  const a = r.pts[lo]
  const b = r.pts[(lo + 1) % r.pts.length]
  const l = r.cum[lo + 1] - r.cum[lo]
  const t = l > 0 ? (s - r.cum[lo]) / l : 0
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** Angle (degrees) at a vertex measured with points `w` along the outline on each side; convex flag for positive rings. */
function cornerAt(r: Ring, i: number, w: number): { angle: number; convex: boolean } {
  const v = r.pts[i]
  const s = r.cum[i]
  const back = pointAtArc(r, s - w)
  const fwd = pointAtArc(r, s + w)
  const a = norm(sub(back, v))
  const b = norm(sub(fwd, v))
  const ang = (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI
  const convex = cross(sub(v, back), sub(fwd, v)) > 0
  return { angle: ang, convex }
}

/** Split line from `from` heading `dir` across the shape to the outline. */
function splitFrom(from: Pt, dir: Pt, rings: Poly[]): [Pt, Pt] | undefined {
  const d = norm(dir)
  const start = add(from, scale(d, 1e-4))
  const hit = rayCast(start, d, rings, 1e-4)
  if (!hit) return undefined
  return [from, hit.point]
}

/** Split across the shape through `p` along direction `dir` (both ways). */
function splitThrough(p: Pt, dir: Pt, rings: Poly[]): [Pt, Pt] | undefined {
  const d = norm(dir)
  const a = rayCast(p, d, rings, 1e-6)
  const b = rayCast(p, scale(d, -1), rings, 1e-6)
  if (!a || !b) return undefined
  return [b.point, a.point]
}

// ---------------------------------------------------------------------------
// individual checks

export function inscribedWidth(outer: Poly, holes: Poly[] = []): { width: number; at: Pt } {
  const rings = [outer, ...holes].map((r) => r.map((p) => [p.x, p.y] as [number, number]))
  const p = polylabel(rings, 0.005)
  const at = { x: p[0], y: p[1] }
  const d = Math.min(distToPolyBoundary(at, outer), ...holes.map((h) => distToPolyBoundary(at, h)))
  return { width: 2 * d, at }
}

export type Neck = { a: Pt; b: Pt; width: number }

/** Narrow necks: outline points close in space but far apart along the outline, joined through the piece. */
export function findNecks(outer: Poly, holes: Poly[], minWidth: number, maxCount = 3): Neck[] {
  const rings = [outer, ...holes].map(ringOf)
  const spacing = Math.max(0.015, Math.min(0.06, minWidth / 6))
  type S = { p: Pt; ring: number; s: number }
  const samples: S[] = []
  rings.forEach((r, ri) => {
    const n = Math.max(8, Math.ceil(r.per / spacing))
    for (let k = 0; k < n; k++) {
      const s = (k / n) * r.per
      samples.push({ p: pointAtArc(r, s), ring: ri, s })
    }
  })
  const inside = (q: Pt) => pointInShape(q, outer, holes)
  const cands: { a: S; b: S; d: number }[] = []
  const sorted = samples.map((_, i) => i).sort((i, j) => samples[i].p.x - samples[j].p.x)
  for (let ii = 0; ii < sorted.length; ii++) {
    const A = samples[sorted[ii]]
    for (let jj = ii + 1; jj < sorted.length; jj++) {
      const B = samples[sorted[jj]]
      if (B.p.x - A.p.x >= minWidth) break
      if (Math.abs(B.p.y - A.p.y) >= minWidth) continue
      const d = dist(A.p, B.p)
      if (d >= minWidth) continue
      if (A.ring === B.ring) {
        const per = rings[A.ring].per
        let arc = Math.abs(A.s - B.s)
        arc = Math.min(arc, per - arc)
        if (arc < 2.5 * minWidth + 2 * d) continue
      }
      if (d > 1e-6) {
        const q1 = { x: A.p.x + (B.p.x - A.p.x) * 0.25, y: A.p.y + (B.p.y - A.p.y) * 0.25 }
        const q2 = { x: (A.p.x + B.p.x) / 2, y: (A.p.y + B.p.y) / 2 }
        const q3 = { x: A.p.x + (B.p.x - A.p.x) * 0.75, y: A.p.y + (B.p.y - A.p.y) * 0.75 }
        if (!inside(q1) || !inside(q2) || !inside(q3)) continue
      }
      cands.push({ a: A, b: B, d })
    }
  }
  cands.sort((x, y) => x.d - y.d)
  const out: Neck[] = []
  const supp = minWidth * 2
  let tested = 0
  for (const c of cands) {
    if (out.length >= maxCount || tested > 60) break
    const near = out.some(
      (n) =>
        (dist(n.a, c.a.p) < supp && dist(n.b, c.b.p) < supp) ||
        (dist(n.a, c.b.p) < supp && dist(n.b, c.a.p) < supp) ||
        dist({ x: (n.a.x + n.b.x) / 2, y: (n.a.y + n.b.y) / 2 }, { x: (c.a.p.x + c.b.p.x) / 2, y: (c.a.p.y + c.b.p.y) / 2 }) < supp,
    )
    if (near) continue
    // a real neck widens again on both sides; a tapering point does not
    if (c.a.ring === c.b.ring) {
      tested++
      const r = rings[c.a.ring]
      const sides = [sideOf(r, c.a.s, c.b.s), sideOf(r, c.b.s, c.a.s)]
      const widths = sides.map((side) => (side.length >= 3 ? inscribedWidth(side).width : 0))
      if (Math.min(...widths) < Math.max(1.6 * c.d, minWidth * 0.75)) continue
    }
    out.push({ a: c.a.p, b: c.b.p, width: c.d })
  }
  return out
}

/** Closed polygon made of the outline from arc position s0 forward to s1, closed by the chord. */
function sideOf(r: Ring, s0: number, s1: number): Poly {
  const len = (((s1 - s0) % r.per) + r.per) % r.per
  const between: { rel: number; p: Pt }[] = []
  for (let i = 0; i < r.pts.length; i++) {
    const rel = (((r.cum[i] - s0) % r.per) + r.per) % r.per
    if (rel > 1e-9 && rel < len - 1e-9) between.push({ rel, p: r.pts[i] })
  }
  between.sort((a, b) => a.rel - b.rel)
  return [pointAtArc(r, s0), ...between.map((b) => b.p), pointAtArc(r, s1)]
}

export type Pocket = { mouthA: Pt; mouthB: Pt; deepest: Pt; depth: number; mouth: number }

/** Concave pockets of the outline relative to its convex hull. */
export function findPockets(outerIn: Poly): Pocket[] {
  const outer = ensureOrientation(outerIn, true)
  const hull = convexHull(outer)
  const idx = new Map<Pt, number>()
  outer.forEach((p, i) => idx.set(p, i))
  const hi = hull.map((p) => idx.get(p)!).filter((i) => i !== undefined)
  const n = outer.length
  const out: Pocket[] = []
  for (let k = 0; k < hi.length; k++) {
    const ia = hi[k]
    const ib = hi[(k + 1) % hi.length]
    const steps = (ib - ia + n) % n
    if (steps < 2) continue
    const A0 = outer[ia]
    const B0 = outer[ib]
    const len0 = dist(A0, B0)
    if (len0 < 1e-9) continue
    const dir = norm(sub(B0, A0))
    // outline points lying on the hull edge split it into separate pockets
    const breaks = [0]
    for (let s = 1; s < steps; s++) if (Math.abs(cross(dir, sub(outer[(ia + s) % n], A0))) < 1e-9) breaks.push(s)
    breaks.push(steps)
    for (let b = 0; b + 1 < breaks.length; b++) {
      const s0 = breaks[b]
      const s1 = breaks[b + 1]
      if (s1 - s0 < 2) continue
      const A = outer[(ia + s0) % n]
      const B = outer[(ia + s1) % n]
      const mouth = dist(A, B)
      let depth = 0
      let deepest = A
      for (let s = s0 + 1; s < s1; s++) {
        const p = outer[(ia + s) % n]
        const d = Math.abs(cross(dir, sub(p, A)))
        if (d > depth) {
          depth = d
          deepest = p
        }
      }
      if (depth > 1e-6 && mouth > 1e-9) out.push({ mouthA: A, mouthB: B, deepest, depth, mouth })
    }
  }
  return out
}

/** Can this outline be cut from a sheet? Returns the best fit or null. */
export function fitsOnSheet(
  outline: Poly,
  sheet: { width: number; height: number; grain: GlassSheet['grain'] },
  margin: number,
  pieceGrain: number | undefined,
): { angle: number } | null {
  const W = sheet.width - 2 * margin
  const H = sheet.height - 2 * margin
  const angles: number[] = []
  if (sheet.grain !== 'none' && pieceGrain !== undefined) {
    const sheetAngle = sheet.grain === 'horizontal' ? 0 : 90
    const base = sheetAngle - pieceGrain
    angles.push(base, base + 180)
  } else {
    for (let a = 0; a < 180; a += 3) angles.push(a)
    const r = minAreaRect(outline)
    const deg = (r.angle * 180) / Math.PI
    angles.push(deg, deg + 90)
  }
  for (const a of angles) {
    const s = rotatedSize(outline, (a * Math.PI) / 180)
    if (s.w <= W + 1e-9 && s.h <= H + 1e-9) return { angle: a }
  }
  return null
}

// ---------------------------------------------------------------------------

export type CheckInput = {
  pieces: Piece[]
  cutting?: CuttingPiece[]
  assigned: Map<string, PieceAssignment>
  library: GlassSheet[]
  settings: CheckSettings
  layout: Pick<LayoutSettings, 'edgeTrim' | 'cuttingRoom'>
  grainOf?: (pieceId: string) => number | undefined
  /** the biggest piece you can cut, whatever the sheet */
  maxPiece?: SizeLimit | null
  /** you have a saw that cuts inside curves and corners */
  saw?: boolean
}

export function checkPieces(input: CheckInput): Issue[] {
  const { pieces, settings, library, assigned } = input
  const issues: Issue[] = []
  const lib = new Map(library.map((g) => [g.id, g]))
  const owned = library.filter((g) => g.quantity > 0)
  const cutById = new Map((input.cutting ?? []).map((c) => [c.pieceId, c]))

  for (const piece of pieces) {
    const push = (kind: IssueKind, severity: Issue['severity'], message: string, at: Pt, show: Show, split?: [Pt, Pt]) =>
      issues.push({ id: `${piece.id}:${kind}:${issues.length}`, pieceId: piece.id, number: piece.number, kind, severity, message, at, show, split })
    const whole = { outer: piece.outer, holes: piece.holes }
    const outer = ensureOrientation(piece.outer, true)
    const holes = piece.holes
    const rings = [outer, ...holes]

    // islands
    for (const h of holes) {
      let best: [Pt, Pt] | undefined
      let bestD = Infinity
      for (const p of h) {
        const c = closestOnPoly(p, outer)
        if (c.d < bestD) {
          bestD = c.d
          best = [p, c.point]
        }
      }
      push('island', 'error', `Piece ${piece.number} wraps all the way around another piece, so it can't be cut. Add a line from the inner piece to the edge.`, best ? best[0] : piece.label, { area: whole, note: 'Goes all the way round' }, best)
    }

    // tiny / narrow
    const { width: inscribed, at: widest } = inscribedWidth(outer, holes)
    let tooSmall = false
    if (piece.area < settings.minArea) {
      tooSmall = true
      push('tiny', 'warning', `Only ${piece.area.toFixed(2)} sq in — hard to hold, grind and foil. Consider removing a line to merge it.`, piece.label, { area: whole, note: `${piece.area.toFixed(2)} sq in` })
    } else if (inscribed < settings.minWidth) {
      tooSmall = true
      push('narrow', 'warning', `Never wider than ${fmt(inscribed)} — likely to break when cut. Consider widening it or merging it.`, piece.label, { area: whole, circle: { at: widest, r: inscribed / 2 }, note: `${fmt(inscribed)} at its widest` })
    }

    // thin points
    if (!tooSmall) {
      for (const neck of findNecks(outer, holes, settings.minWidth)) {
        const mid = { x: (neck.a.x + neck.b.x) / 2, y: (neck.a.y + neck.b.y) / 2 }
        push('thin', 'warning', `Narrows to ${fmt(neck.width)} — the glass will likely snap here. Add a line across the narrow part.`, mid, { measure: [neck.a, neck.b], note: `${fmt(neck.width)} wide` }, [neck.a, neck.b])
      }
    }

    // inside curves and corners
    const ring = ringOf(outer)
    const per = perimeter(outer)
    for (const pk of input.saw ? [] : findPockets(outer)) {
      const ratio = pk.depth / pk.mouth
      if (ratio > settings.maxCurveDepth && pk.depth > 0.2) {
        const foot = { x: pk.mouthA.x, y: pk.mouthA.y }
        const ab = norm(sub(pk.mouthB, pk.mouthA))
        const t = dot(sub(pk.deepest, foot), ab)
        const footPt = add(foot, scale(ab, t))
        const split = splitFrom(pk.deepest, sub(pk.deepest, footPt), rings)
        push(
          'inside-curve',
          'warning',
          `Inside curve ${fmt(pk.depth)} deep with a ${fmt(pk.mouth)} opening — too deep to break out cleanly. Add a line from the deepest point.`,
          pk.deepest,
          { measure: [footPt, pk.deepest], across: [pk.mouthA, pk.mouthB], note: `${fmt(pk.depth)} deep` },
          split,
        )
      }
    }
    const w = Math.min(0.12, per / 20)
    const reported: Pt[] = []
    const arms = (i: number): [Pt, Pt, Pt] => {
      const reach = Math.min(0.4, per / 8)
      return [pointAtArc(ring, ring.cum[i] - reach), outer[i], pointAtArc(ring, ring.cum[i] + reach)]
    }
    outer.forEach((v, i) => {
      const c = cornerAt(ring, i, w)
      if (reported.some((r) => dist(r, v) < 0.3)) return
      if (!c.convex && c.angle < 150) {
        if (input.saw) return
        // bisector into the piece
        const back = norm(sub(pointAtArc(ring, ring.cum[i] - w), v))
        const fwd = norm(sub(pointAtArc(ring, ring.cum[i] + w), v))
        const into = scale(add(back, fwd), -1)
        reported.push(v)
        push('inside-corner', 'warning', `Sharp inside corner (${Math.round(360 - c.angle)}°) — glass can't be scored into a corner. Add a line from the corner.`, v, { corner: arms(i), note: `${Math.round(360 - c.angle)}° inside corner` }, splitFrom(v, into, rings))
      } else if (c.convex && c.angle < 20 && !tooSmall) {
        reported.push(v)
        push('sharp', 'warning', `Very sharp point (${Math.round(c.angle)}°) — the tip is likely to snap off.`, v, { corner: arms(i), note: `${Math.round(c.angle)}° point` })
      }
    })

    // too big for any owned sheet
    const cut = cutById.get(piece.id)
    const outline = cut && !cut.collapsed ? ensureOrientation(cut.outline, true) : outer
    const a = assigned.get(piece.id)
    const glass = a?.glassId ? lib.get(a.glassId) : undefined
    const grain = input.grainOf?.(piece.id)
    const margin = input.layout.edgeTrim + input.layout.cuttingRoom / 2
    const candidates = glass ? [glass] : owned
    const noSheet = candidates.length > 0 && !candidates.some((g) => fitsOnSheet(outline, g, margin, g.grain === 'none' ? undefined : grain))
    const max = input.maxPiece
    if (noSheet || (max && !fitsOnSheet(outline, { ...max, grain: 'none' }, 0, undefined))) {
      const r = minAreaRect(outline)
      const long = Math.max(r.width, r.height)
      const short = Math.min(r.width, r.height)
      // split across the long axis through the label point
      const axis = r.width >= r.height ? rotate({ x: 1, y: 0 }, -r.angle) : rotate({ x: 0, y: 1 }, -r.angle)
      const across = { x: -axis.y, y: axis.x }
      const through = pointInShape(r.center, outer, holes) ? r.center : piece.label
      const split = splitThrough(through, across, rings)
      const show = { area: whole, note: `${fmt(long)} × ${fmt(short)}` }
      if (noSheet) {
        const where = glass ? `${glass.name} (${fmt(glass.width)} × ${fmt(glass.height)})` : 'any sheet you own'
        push('too-big', 'error', `Needs about ${fmt(long)} × ${fmt(short)} of glass — too big for ${where}${glass && glass.grain !== 'none' ? ' with its grain direction' : ''}. Add a line to split it.`, piece.label, show, split)
      } else if (max) push('over-limit', 'error', `About ${fmt(long)} × ${fmt(short)} — over the ${fmt(max.width)} × ${fmt(max.height)} you set as the biggest piece you can cut. Add a line to split it.`, piece.label, show, split)
    }
  }
  return issues
}

export function issueCountByPiece(issues: Issue[]): Map<string, Issue[]> {
  const m = new Map<string, Issue[]>()
  for (const i of issues) m.set(i.pieceId, [...(m.get(i.pieceId) ?? []), i])
  return m
}

export { area, signedArea }

// ---------------------------------------------------------------------------
// panel-level structure: hinge lines and hinge points

const PANEL = '__panel'

/**
 * Hinge lines: straight lead runs (possibly several lines joined end to end or
 * crossing other lines) that cross the whole panel from edge to edge. The panel
 * can fold along them. Hinge points: four-way junctions where two lead lines
 * pass straight through each other.
 */
export function checkStructure(
  width: number,
  height: number,
  lines: LeadLine[],
  graph: { verts: Pt[]; edges: [number, number][] },
  settings: CheckSettings,
  /** for shaped panels: is this point on the panel's edge? */
  onEdge?: (p: Pt) => boolean,
): Issue[] {
  const issues: Issue[] = []
  const minRun = settings.hingeLength ?? 12
  const tol = 0.02
  const onBorder = onEdge ?? ((p: Pt) => p.x < tol || p.y < tol || p.x > width - tol || p.y > height - tol)

  // --- hinge lines: group straight lines lying on the same infinite line
  type Seg = { a: Pt; b: Pt; dir: Pt; n: Pt; c: number }
  const segs: Seg[] = []
  for (const l of lines) {
    const straight = !l.c1 || !l.c2 || (distToLine(l.c1, l.p0, l.p1) < 0.01 && distToLine(l.c2, l.p0, l.p1) < 0.01)
    if (!straight || dist(l.p0, l.p1) < 1e-6) continue
    let dir = norm(sub(l.p1, l.p0))
    if (dir.x < -1e-9 || (Math.abs(dir.x) <= 1e-9 && dir.y < 0)) dir = scale(dir, -1)
    const n = { x: -dir.y, y: dir.x }
    segs.push({ a: l.p0, b: l.p1, dir, n, c: dot(n, l.p0) })
  }
  const used = new Array(segs.length).fill(false)
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    const g = [i]
    used[i] = true
    for (let j = i + 1; j < segs.length; j++) {
      if (used[j]) continue
      if (Math.abs(cross(segs[i].dir, segs[j].dir)) < 0.035 && Math.abs(dot(segs[i].n, segs[j].a) - segs[i].c) < tol && Math.abs(dot(segs[i].n, segs[j].b) - segs[i].c) < tol) {
        g.push(j)
        used[j] = true
      }
    }
    const d = segs[i].dir
    const o = segs[i].a
    const iv = g.map((k) => {
      const t0 = dot(sub(segs[k].a, o), d)
      const t1 = dot(sub(segs[k].b, o), d)
      return [Math.min(t0, t1), Math.max(t0, t1)] as [number, number]
    })
    iv.sort((x, y) => x[0] - y[0])
    let cur = iv[0]
    const runs: [number, number][] = []
    for (const x of iv.slice(1)) {
      if (x[0] <= cur[1] + tol) cur = [cur[0], Math.max(cur[1], x[1])]
      else {
        runs.push(cur)
        cur = x
      }
    }
    runs.push(cur)
    for (const [t0, t1] of runs) {
      const A = add(o, scale(d, t0))
      const B = add(o, scale(d, t1))
      if (t1 - t0 >= minRun && onBorder(A) && onBorder(B)) {
        const mid = add(o, scale(d, (t0 + t1) / 2))
        issues.push({
          id: `hinge-line:${issues.length}`,
          pieceId: PANEL,
          number: 0,
          kind: 'hinge-line',
          severity: 'warning',
          message: `A straight lead line runs ${fmt(t1 - t0)} right across the panel. The panel can fold along it. Jog or curve part of the line, or add reinforcing bar or wire along it.`,
          at: mid,
          show: { lines: [{ p0: A, p1: B }], note: `${fmt(t1 - t0)} straight across` },
        })
      }
    }
  }

  // --- hinge points: two pairs of edges continuing straight through a joint
  const adj: number[][] = graph.verts.map(() => [])
  for (const [u, v] of graph.edges) {
    adj[u].push(v)
    adj[v].push(u)
  }
  const straightCos = Math.cos((160 * Math.PI) / 180)
  graph.verts.forEach((p, v) => {
    if (adj[v].length < 4 || onBorder(p)) return
    const dirs = adj[v].map((w) => norm(sub(graph.verts[w], p)))
    const pairs: [number, number][] = []
    for (let i = 0; i < dirs.length; i++) for (let j = i + 1; j < dirs.length; j++) if (dot(dirs[i], dirs[j]) < straightCos) pairs.push([i, j])
    const crossing = pairs.some((a) => pairs.some((b) => a[0] !== b[0] && a[0] !== b[1] && a[1] !== b[0] && a[1] !== b[1]))
    if (crossing)
      issues.push({
        id: `hinge-point:${issues.length}`,
        pieceId: PANEL,
        number: 0,
        kind: 'hinge-point',
        severity: 'warning',
        message: 'Two lead lines cross straight through each other here. A four-way crossing is a weak hinge point. Offset one line so they meet as two T-joints.',
        at: p,
        show: { lines: dirs.map((d, k) => ({ p0: p, p1: add(p, scale(d, Math.min(0.6, dist(p, graph.verts[adj[v][k]])))) })), note: 'Four lines meet' },
      })
  })
  return issues
}

/** A flat panel bigger than the bench it is built on. */
export function checkPanelSize(width: number, height: number, outline: Poly, max: SizeLimit | null): Issue[] {
  if (!max || within(width, height, max)) return []
  return [
    {
      id: 'panel-big',
      pieceId: PANEL,
      number: 0,
      kind: 'panel-big',
      severity: 'warning',
      message: `The panel is ${fmt(width)} × ${fmt(height)}, and your bench takes ${fmt(max.width)} × ${fmt(max.height)}. Make it smaller, or build it as two panels.`,
      at: { x: width / 2, y: height / 2 },
      show: { area: { outer: outline, holes: [] }, note: `${fmt(width)} × ${fmt(height)}` },
    },
  ]
}

function distToLine(p: Pt, a: Pt, b: Pt): number {
  const d = norm(sub(b, a))
  return Math.abs(cross(d, sub(p, a)))
}
