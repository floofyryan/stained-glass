import type { CheckSettings, GlassSheet, LeadLine, LayoutSettings, PieceAssignment, Pt } from '../model/types'
import { area, closestOnPoly, convexHull, distToPolyBoundary, ensureOrientation, minAreaRect, perimeter, pointInShape, rayCast, rotatedSize, signedArea, type Poly } from './polygon'
import type { Piece } from './regions'
import type { CuttingPiece } from './seams'
import { jointBraced, lineBraced, onCut, splitAtCuts, type Structure } from './structure'
import { add, closestOnSegment, cross, dist, dot, norm, rotate, scale, sub } from './vec'
import polylabel from 'polylabel'

export type IssueKind = 'hinge-line' | 'hinge-point' | 'tiny' | 'narrow' | 'thin' | 'inside-curve' | 'inside-corner' | 'sharp' | 'too-big' | 'island' | 'curl' | 'waist' | 'strip' | 'complex' | 'corners' | 'round' | 'crowded' | 'bought'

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
  /** the hinge line itself, end to end */
  line?: [Pt, Pt]
}

export const ISSUE_LABEL: Record<IssueKind, string> = {
  tiny: 'Tiny piece',
  narrow: 'Too narrow',
  thin: 'Thin point',
  'inside-curve': 'Deep inside curve',
  'inside-corner': 'Inside corner',
  sharp: 'Sharp point',
  'too-big': 'Too big for your glass',
  island: 'Has a hole',
  curl: 'Curls back on itself',
  waist: 'Weak waist',
  strip: 'Long thin strip',
  complex: 'Complicated outline',
  corners: 'Several inside corners',
  round: 'Small circle',
  crowded: 'Crowded joint',
  bought: 'Bought piece won’t fit',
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
export function findNecks(outer: Poly, holes: Poly[], minWidth: number, maxCount = 3, /** also ask that both sides are this many times wider */ flare = 0): Neck[] {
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
      if (Math.min(...widths) < (flare ? flare * c.d : Math.max(1.6 * c.d, minWidth * 0.75))) continue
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

export type Bend = {
  /** degrees the outline turns inward, net */
  turn: number
  /** how much of that is in sharp corners rather than a curve */
  corners: number
  from: Pt
  to: Pt
  /** where half of the turn is done */
  mid: Pt
  /** straight into the glass from there */
  into: Pt
  /** how far it reaches from its opening */
  depth: number
  mouth: number
  length: number
}

/**
 * Stretches where the outline bends inward. Past a half turn the edge closes on
 * itself, as inside a hook or round most of a circle, and the waste glass is
 * trapped however wide the opening looks from outside.
 */
export function findBends(outerIn: Poly, minTurn: number, maxCount = 4): { bends: Bend[]; total: number } {
  const all = ensureOrientation(outerIn, true)
  // leave out specks, whose direction means nothing
  const pts: Pt[] = []
  for (const p of all) if (!pts.length || dist(p, pts[pts.length - 1]) > 0.004) pts.push(p)
  const n = pts.length
  if (n < 4) return { bends: [], total: 0 }
  const inward = pts.map((p, i) => {
    const a = sub(p, pts[(i + n - 1) % n])
    const b = sub(pts[(i + 1) % n], p)
    return (-Math.atan2(cross(a, b), dot(a, b)) * 180) / Math.PI
  })
  const total = inward.reduce((t, v) => t + Math.max(0, v), 0)
  const bends: Bend[] = []
  while (total >= minTurn && bends.length < maxCount) {
    // the stretch with the largest net turn, going at most once round
    let best = { turn: 0, from: 0, to: 0 }
    let sum = 0
    let start = 0
    for (let k = 0; k < 2 * n; k++) {
      if (sum <= 0 || k - start >= n) {
        sum = 0
        start = k
      }
      sum += inward[k % n]
      if (sum > best.turn) best = { turn: sum, from: start, to: k }
    }
    if (best.turn < minTurn) break
    const { from, to, turn } = best
    let half = 0
    let m = from
    for (let k = from; k <= to; k++) {
      half += inward[k % n]
      if (half >= turn / 2) {
        m = k
        break
      }
    }
    const [A, B, M] = [pts[from % n], pts[to % n], pts[m % n]]
    const along = norm(sub(pts[(m + 1) % n], pts[(m + n - 1) % n]))
    let length = 0
    let depth = 0
    let corners = 0
    for (let k = from; k <= to; k++) {
      if (inward[k % n] > 30) corners += inward[k % n]
      if (k < to) length += dist(pts[k % n], pts[(k + 1) % n])
      depth = Math.max(depth, closestOnSegment(pts[k % n], A, B).d)
    }
    bends.push({ turn, corners, from: A, to: B, mid: M, into: { x: -along.y, y: along.x }, depth, mouth: dist(A, B), length })
    for (let k = from; k <= to; k++) inward[k % n] = -1e6
  }
  return { bends, total }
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

/** degrees of inward turn: past a half turn the waste is trapped; past three quarters there's no way round it */
const CURL = 200
const TRAPPED = 270
/** in: a waist wider than this is strong enough whatever is either side */
const WAIST = 1.25
/** degrees: points sharper than this are fragile, and solder starts to cover them */
const NARROW_POINT = 26
/** in: inside corners closer together than this leave no room for a grinder bit */
const TIGHT = 0.4
/** lead lines meeting in one spot before they pile up */
const CROWD = 7

/** Problems with the shape itself, which careful cutting won't get round, and how to redraw them. */
export const REDESIGN: Partial<Record<IssueKind, string>> = {
  island: 'Run lines from the hole to the edge on two sides, or move the inner shape so it touches the edge.',
  curl: 'Open the curl out, or draw it as several short pieces with lines across it.',
  'inside-curve': 'Make the curve shallower or its opening wider, or run a line from its deepest point.',
  waist: 'Make the narrow part wider, or put a line across it.',
  strip: 'Make it wider or straighter, or break it into short lengths.',
  complex: 'Smooth out some of the bends, or split it into simpler pieces.',
  corners: 'Build it from several pieces with a line at every inside corner, make it bigger, or round the corners off.',
  round: 'Make it at least 1" across, or use a round glass gem there instead.',
  crowded: 'Stop some of the lines short on their neighbours, or put a small round piece in the middle for them to end on.',
}

export type Redesign = { pieceId: string; number: number; /** can't be cut at all as drawn */ must: boolean; kinds: IssueKind[] }

/** Pieces whose shape should be redrawn, the impossible ones first. */
export function redesigns(issues: Issue[]): Redesign[] {
  const m = new Map<string, Redesign>()
  for (const i of issues) {
    if (!REDESIGN[i.kind] || !i.number) continue
    const r = m.get(i.pieceId) ?? { pieceId: i.pieceId, number: i.number, must: false, kinds: [] }
    if (!r.kinds.includes(i.kind)) r.kinds.push(i.kind)
    if (i.severity === 'error') r.must = true
    m.set(i.pieceId, r)
  }
  return [...m.values()].sort((a, b) => +b.must - +a.must || a.number - b.number)
}

export type CheckInput = {
  pieces: Piece[]
  cutting?: CuttingPiece[]
  assigned: Map<string, PieceAssignment>
  library: GlassSheet[]
  settings: CheckSettings
  layout: Pick<LayoutSettings, 'edgeTrim' | 'cuttingRoom'>
  grainOf?: (pieceId: string) => number | undefined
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
      push('island', 'error', `Piece ${piece.number} wraps all the way around another piece, so it has a hole in it and can't be cut.`, best ? best[0] : piece.label, { area: whole, note: 'Goes all the way round' }, best)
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
    let awkward = false
    // curls first: they say more than "deep" about the same place
    const { bends, total: turning } = findBends(outer, 150)
    const curls = bends.filter((b) => b.turn >= CURL && b.depth > 0.2 && b.corners < b.turn / 2)
    for (const b of curls) {
      awkward = true
      push('curl', b.turn >= TRAPPED ? 'error' : 'warning', `The edge curls ${Math.round(b.turn / 5) * 5}° round on itself, so the waste glass inside is trapped${b.turn >= TRAPPED ? ' and it can’t be cut by hand in one piece' : ''}.`, b.mid, { across: [b.from, b.to], note: `Curls ${Math.round(b.turn / 5) * 5}° round` }, splitFrom(b.mid, b.into, rings))
    }
    const curled = (p: Pt) => curls.some((b) => dist(b.mid, p) < Math.max(0.5, b.length / 2))
    for (const pk of findPockets(outer)) {
      const ratio = pk.depth / pk.mouth
      if (ratio > settings.maxCurveDepth && pk.depth > 0.2 && !curled(pk.deepest)) {
        awkward = true
        const foot = { x: pk.mouthA.x, y: pk.mouthA.y }
        const ab = norm(sub(pk.mouthB, pk.mouthA))
        const t = dot(sub(pk.deepest, foot), ab)
        const footPt = add(foot, scale(ab, t))
        const split = splitFrom(pk.deepest, sub(pk.deepest, footPt), rings)
        push(
          'inside-curve',
          'warning',
          `Inside curve ${fmt(pk.depth)} deep with a ${fmt(pk.mouth)} opening — too deep to break out cleanly.`,
          pk.deepest,
          { measure: [footPt, pk.deepest], across: [pk.mouthA, pk.mouthB], note: `${fmt(pk.depth)} deep` },
          split,
        )
      }
    }
    // a deep curve inside a wider bay, which the bay's own opening would hide
    for (const b of bends) {
      if (curls.includes(b) || b.depth <= 0.2 || b.depth <= settings.maxCurveDepth * b.mouth) continue
      if (issues.some((i) => i.pieceId === piece.id && i.kind === 'inside-curve' && dist(i.at, b.mid) < Math.max(0.5, b.length / 2))) continue
      awkward = true
      push('inside-curve', 'warning', `Inside curve ${fmt(b.depth)} deep with a ${fmt(b.mouth)} opening — too deep to break out cleanly.`, b.mid, { measure: [closestOnSegment(b.mid, b.from, b.to).point, b.mid], across: [b.from, b.to], note: `${fmt(b.depth)} deep` }, splitFrom(b.mid, b.into, rings))
    }
    const w = Math.min(0.12, per / 20)
    const arms = (i: number): [Pt, Pt, Pt] => {
      const reach = Math.min(0.4, per / 8)
      return [pointAtArc(ring, ring.cum[i] - reach), outer[i], pointAtArc(ring, ring.cum[i] + reach)]
    }
    // of outline points close together, the sharpest is the corner itself
    const found: { v: Pt; i: number; c: { angle: number; convex: boolean } }[] = []
    outer
      .map((v, i) => ({ v, i, c: cornerAt(ring, i, w) }))
      .filter(({ c }) => c.angle < (c.convex ? NARROW_POINT : 150))
      .sort((a, b) => a.c.angle - b.c.angle || a.i - b.i)
      .forEach((q) => {
        if (!found.some((r) => dist(r.v, q.v) < 0.2)) found.push(q)
      })
    found.sort((a, b) => a.i - b.i)
    const inner: Pt[] = []
    found.forEach(({ v, i, c }) => {
      if (!c.convex) {
        // bisector into the piece
        const back = norm(sub(pointAtArc(ring, ring.cum[i] - w), v))
        const fwd = norm(sub(pointAtArc(ring, ring.cum[i] + w), v))
        const into = scale(add(back, fwd), -1)
        inner.push(v)
        awkward = true
        push('inside-corner', 'warning', `Sharp inside corner (${Math.round(360 - c.angle)}°) — glass can't be scored into a corner. Add a line from the corner.`, v, { corner: arms(i), note: `${Math.round(360 - c.angle)}° inside corner` }, splitFrom(v, into, rings))
      } else if (!tooSmall) {
        push('sharp', 'warning', c.angle < 20 ? `Very sharp point (${Math.round(c.angle)}°) — the tip is likely to snap off.` : `Narrow point (${Math.round(c.angle)}°) — the tip is fragile, and solder may cover it.`, v, { corner: arms(i), note: `${Math.round(c.angle)}° point` })
      }
    })
    const tight = inner.some((p, i) => inner.some((q, j) => j > i && dist(p, q) < TIGHT))
    if (inner.length >= 3 || tight)
      push('corners', 'warning', `${inner.length} inside corners in one piece${tight ? ', some too close together to grind' : ''} — a crack can run from any of them.`, piece.label, { area: whole, note: `${inner.length} inside corners` })

    if (!tooSmall) {
      // wide glass joined by a much narrower part snaps there, even where that part is wide enough by itself
      if (piece.area > 6 && turning > 90)
        for (const neck of findNecks(outer, [], WAIST, 3, 3)) {
          if (neck.width < settings.minWidth) continue
          awkward = true
          push('waist', 'warning', `Pinches to ${fmt(neck.width)} between much wider parts — it will want to snap there.`, { x: (neck.a.x + neck.b.x) / 2, y: (neck.a.y + neck.b.y) / 2 }, { measure: [neck.a, neck.b], note: `Pinches to ${fmt(neck.width)}` }, [neck.a, neck.b])
        }
      const box = minAreaRect(outer)
      const long = piece.area / inscribed
      const bending = piece.area < 0.55 * box.width * box.height
      if (long > (bending ? 9 : 16) * inscribed) {
        awkward = true
        const axis = box.width >= box.height ? rotate({ x: 1, y: 0 }, -box.angle) : rotate({ x: 0, y: 1 }, -box.angle)
        push('strip', 'warning', `A ${bending ? 'bending' : 'thin'} strip about ${fmt(long)} long and only ${fmt(inscribed)} wide — likely to break along the way.`, piece.label, { area: whole, note: `${fmt(long)} long, ${fmt(inscribed)} wide` }, splitThrough(piece.label, { x: -axis.y, y: axis.x }, rings))
      }
      if (piece.area < 0.75 && (4 * Math.PI * piece.area) / per ** 2 > 0.95) push('round', 'warning', `Only ${fmt(2 * Math.sqrt(piece.area / Math.PI))} across and round — fiddly to break out, hold and grind.`, piece.label, { area: whole, note: `${fmt(2 * Math.sqrt(piece.area / Math.PI))} across` })
      if (!awkward && !holes.length && turning > 300) push('complex', 'warning', `The edge bends in and out a lot (${Math.round(turning / 10) * 10}° of inside curves) — each bend has to be broken out separately.`, piece.label, { area: whole, note: 'Bends in and out a lot' })
    }

    // too big for any owned sheet
    const cut = cutById.get(piece.id)
    const outline = cut && !cut.collapsed ? ensureOrientation(cut.outline, true) : outer
    const a = assigned.get(piece.id)
    const glass = a?.glassId ? lib.get(a.glassId) : undefined
    const grain = input.grainOf?.(piece.id)
    const margin = input.layout.edgeTrim + input.layout.cuttingRoom / 2
    const candidates = glass ? [glass] : owned
    if (candidates.length) {
      const ok = candidates.some((g) => fitsOnSheet(outline, g, margin, g.grain === 'none' ? undefined : grain))
      if (!ok) {
        const r = minAreaRect(outline)
        const long = Math.max(r.width, r.height)
        const short = Math.min(r.width, r.height)
        // split across the long axis through the label point
        const axis = r.width >= r.height ? rotate({ x: 1, y: 0 }, -r.angle) : rotate({ x: 0, y: 1 }, -r.angle)
        const across = { x: -axis.y, y: axis.x }
        const through = pointInShape(r.center, outer, holes) ? r.center : piece.label
        const split = splitThrough(through, across, rings)
        const where = glass ? `${glass.name} (${fmt(glass.width)} × ${fmt(glass.height)})` : 'any sheet you own'
        push('too-big', 'error', `Needs about ${fmt(long)} × ${fmt(short)} of glass — too big for ${where}${glass && glass.grain !== 'none' ? ' with its grain direction' : ''}. Add a line to split it.`, piece.label, { area: whole, note: `${fmt(long)} × ${fmt(short)}` }, split)
      }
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
  /** reinforcing bars, and breaks between sections: each section is a panel of its own */
  structure?: Structure,
): Issue[] {
  const issues: Issue[] = []
  const minRun = settings.hingeLength ?? 12
  const tol = 0.02
  const cuts = structure?.cuts ?? []
  const onPanelEdge = onEdge ?? ((p: Pt) => p.x < tol || p.y < tol || p.x > width - tol || p.y > height - tol)
  const onBorder = (p: Pt) => onPanelEdge(p) || onCut(p, cuts, tol)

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
      if (t1 - t0 < minRun) continue
      for (const [A, B] of splitAtCuts(add(o, scale(d, t0)), add(o, scale(d, t1)), cuts, tol)) {
        if (dist(A, B) < minRun || !onBorder(A) || !onBorder(B) || (structure && lineBraced(A, B, structure))) continue
        issues.push({
          id: `hinge-line:${issues.length}`,
          pieceId: PANEL,
          number: 0,
          kind: 'hinge-line',
          severity: 'warning',
          message: `A straight lead line runs ${fmt(dist(A, B))} right across the ${cuts.length ? 'section' : 'panel'}. It can fold along it. Jog or curve part of the line, or in Seams add a reinforcing bar across or along it, or break the panel into sections there.`,
          at: scale(add(A, B), 0.5),
          show: { lines: [{ p0: A, p1: B }], note: `${fmt(dist(A, B))} straight across` },
          line: [A, B],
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
  // --- crowded joints: lines reaching one spot, even where they don't quite meet in a point
  const R = 0.12
  const spots = graph.verts.flatMap((p, v) => {
    if (adj[v].length < 3) return []
    const n = graph.edges.filter(([a, b]) => dist(graph.verts[a], p) < R !== dist(graph.verts[b], p) < R).length
    return n >= CROWD ? [{ p, n }] : []
  })
  spots.sort((a, b) => b.n - a.n)
  spots
    .filter((s, i) => !spots.slice(0, i).some((t) => dist(s.p, t.p) < 0.4))
    .forEach(({ p, n }) =>
      issues.push({
        id: `crowded:${issues.length}`,
        pieceId: PANEL,
        number: 0,
        kind: 'crowded',
        severity: 'warning',
        message: `${n} lead lines meet here. The foil and solder pile up into a blob, and every piece ends in a fine tip.`,
        at: p,
        show: { circle: { at: p, r: 0.4 }, note: `${n} lines meet` },
      }),
    )

  const straightCos = Math.cos((160 * Math.PI) / 180)
  graph.verts.forEach((p, v) => {
    if (adj[v].length < 4 || onBorder(p) || (structure && jointBraced(p, structure.bars))) return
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
        message: 'Two lead lines cross straight through each other here. A four-way crossing is a weak hinge point. Offset one line so they meet as two T-joints, or run a reinforcing bar through it.',
        at: p,
        show: { lines: dirs.map((d, k) => ({ p0: p, p1: add(p, scale(d, Math.min(0.6, dist(p, graph.verts[adj[v][k]])))) })), note: 'Four lines meet' },
      })
  })
  return issues
}

function distToLine(p: Pt, a: Pt, b: Pt): number {
  const d = norm(sub(b, a))
  return Math.abs(cross(d, sub(p, a)))
}
