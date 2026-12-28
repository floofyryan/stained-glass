/**
 * Relief lines: glass can't be scored into a sharp inside corner, so a lead line is
 * added from the corner to the next line or edge. Every direction that opens the
 * corner on both sides is tried on the piece alone; the ones that leave two good
 * pieces are then tried on the whole design, best first (see recheck.ts).
 */
import type { LeadLine, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { checkPieces, inscribedWidth, type Issue } from './checks'
import { ensureOrientation, pointInShape, rayCast, type Poly } from './polygon'
import { tryLines, type Design, type FixContext, type Inspection } from './recheck'
import { detectPieces, type Piece } from './regions'
import { repeatCopies } from './object3d'
import { fixEvery, isSliver, jointsOf, type Fix } from './slivers'
import { add, closestOnSegment, dist, dot, norm, rotate, scale, sub } from './vec'

const DEG = Math.PI / 180
/** a star, plus sign or anything else with several inside corners */
export const canStar = (i: Issue) => i.kind === 'corners'
export const needsRelief = (i: Issue) => i.kind === 'inside-corner'
/** Problems that slivers.ts and this file can fix. */
export const hasFixes = (i: Issue) => isSliver(i) || needsRelief(i) || canStar(i)

const angleBetween = (a: Pt, b: Pt) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) / DEG

/** The outline's two directions leaving a corner, measured a little way along it. */
function sidesAt(ring: Poly, v: Pt): { back: Pt; fwd: Pt } | null {
  const i = ring.findIndex((p) => dist(p, v) < 1e-6)
  if (i < 0) return null
  const n = ring.length
  const walk = (step: number) => {
    let k = i
    do k = (k + step + n) % n
    while (dist(ring[k], v) < 0.1 && k !== i)
    return norm(sub(ring[k], v))
  }
  return { back: walk(-1), fwd: walk(1) }
}

/** Corners of the outline that a line can end on neatly. */
function cornersOf(ring: Poly): Pt[] {
  return ring.filter((p, i) => {
    const a = ring[(i - 1 + ring.length) % ring.length]
    const b = ring[(i + 1) % ring.length]
    return angleBetween(sub(p, a), sub(b, p)) > 25
  })
}

type Cut = { to: Pt; score: number }

/** Every sensible line from the corner across the piece, best first. */
function cutsFrom(ctx: FixContext, piece: Piece, v: Pt, joints: Pt[]): Cut[] {
  const outer = ensureOrientation(piece.outer, true)
  const rings = [outer, ...piece.holes]
  const sides = sidesAt(outer, v)
  if (!sides) return []
  const { back, fwd } = sides
  const into = norm(scale(add(back, fwd), -1))
  if (!into.x && !into.y) return []
  // both parts must come out at 180° or less at the corner
  const spread = angleBetween(back, fwd) / 2
  const onEdge = joints.filter((j) => rings.some((r) => r.some((p, i) => closestOnSegment(j, p, r[(i + 1) % r.length]).d < 0.012)))
  const ends = [...onEdge, ...cornersOf(outer), ...piece.holes.flatMap(cornersOf)]
  const targets: Pt[] = []
  const aim = (deg: number) => {
    const d = rotate(into, deg * DEG)
    const hit = rayCast(add(v, scale(d, 1e-4)), d, rings, 1e-4)
    if (hit) targets.push(hit.point)
  }
  const fan = 12
  for (let k = -fan; k <= fan; k++) aim((spread * k) / fan)
  // square on to each side it could reach
  for (const r of rings)
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length]
      if (dist(p, q) < 0.25) return
      const c = closestOnSegment(v, p, q)
      if (c.t > 0 && c.t < 1 && c.d > 0.05) targets.push(c.point)
    })
  targets.push(...ends)

  const out: Cut[] = []
  const seen: Pt[] = []
  const clear = Math.max(0.3, ctx.checks.minWidth)
  for (const to of targets) {
    const length = dist(v, to)
    if (length < 0.05 || seen.some((s) => dist(s, to) < 0.02)) continue
    const d = norm(sub(to, v))
    if (angleBetween(d, into) > spread + 0.5) continue
    const hit = rayCast(add(v, scale(d, 1e-4)), d, rings, 1e-4)
    if (hit && hit.t < length - 0.01) continue
    if (!pointInShape(add(v, scale(d, length / 2)), outer, piece.holes)) continue
    seen.push(to)
    // the piece alone, cut in two
    const loop = (ring: Poly, name: string): LeadLine[] => ring.map((p, i) => ({ id: name + i, p0: p, p1: ring[(i + 1) % ring.length] }))
    const det = detectPieces(0, 0, [...piece.holes.flatMap((h, i) => loop(h, `h${i}_`)), { id: 'cut', p0: v, p1: to }], { outline: loop(outer, 'o') })
    if (det.pieces.length !== 2) continue
    const found = checkPieces({ pieces: det.pieces, assigned: new Map(), library: [], settings: ctx.checks, layout: ctx.layout })
    // how it meets what it lands on: square is best
    let meets = 90
    const joint = ends.find((e) => dist(e, to) < 0.02)
    if (!joint)
      for (const r of rings)
        r.forEach((p, i) => {
          const q = r[(i + 1) % r.length]
          if (closestOnSegment(to, p, q).d < 1e-6 && dist(p, q) > 1e-6) {
            const a = angleBetween(sub(q, p), d)
            meets = Math.min(meets, a, 180 - a)
          }
        })
    const crowded = !joint && ends.some((e) => dist(e, to) < clear)
    const slim = Math.min(...det.pieces.map((p) => inscribedWidth(p.outer, p.holes).width)) / ctx.checks.minWidth
    // carrying one of the corner's own lines straight on looks intended
    const onward = Math.min(angleBetween(d, scale(back, -1)), angleBetween(d, scale(fwd, -1))) < 1
    const score =
      found.length * 10 + // a sliver, sharp point or another corner left behind
      (90 - meets) / 25 +
      (crowded ? 2 : 0) +
      Math.max(0, 3 - slim) * 1.5 +
      length / (4 * Math.sqrt(piece.area)) -
      (joint ? 0.6 : 0) -
      (onward ? 0.6 : 0)
    out.push({ to, score })
  }
  return out.sort((a, b) => a.score - b.score)
}

/** The best relief line for an inside corner, or null if none leaves the design better. */
export function reliefFix(ctx: FixContext, ins: Inspection, issue: Issue): Fix | null {
  const piece = ins.det.pieces.find((p) => p.id === issue.pieceId)
  if (!piece) return null
  const v = issue.at
  const cuts = cutsFrom(ctx, piece, v, jointsOf(ins.det))
  for (const { to } of cuts.slice(0, 10)) {
    const line: LeadLine = { id: ctx.id(), p0: v, p1: to }
    const copies = ctx.symmetry ? repeatCopies([line], ctx.symmetry, ins.panel, ins.design.lines, ctx.id) : []
    const added = [line, ...copies]
    const c = tryLines(ctx, ins, [...ins.design.lines, ...added], (n) => n >= 1)
    if (!c) continue
    if (c.now.some((p) => c.after.issues.get(p.id)!.some((i) => i.kind === 'inside-corner' && dist(i.at, v) < 0.05))) continue
    return {
      kind: 'relief',
      label: 'Add a relief line',
      note: `${fmtIn(dist(v, to))} long. Both parts keep the piece's glass.`,
      safe: true,
      copies: added.length,
      after: c.after,
      removed: [],
      added,
      pieces: c.now,
    }
  }
  return null
}

export const relieveAll = (ctx: FixContext, design: Design | Inspection) => fixEvery(ctx, design, needsRelief, (ins, i) => reliefFix(ctx, ins, i))


/**
 * Ways to build a star (or plus sign, or gear) from pieces without inside corners:
 * points that meet in the middle, points round a middle piece, or every other arm cut
 * off. (On a true five-pointed star the second makes hinge points, so it's turned
 * down when tried.) Either way a line
 * also runs out from every tip, or the background would have the corners instead.
 */
export function starFixes(ctx: FixContext, ins: Inspection, issue: Issue): Fix[] {
  const piece = ins.det.pieces.find((p) => p.id === issue.pieceId)
  if (!piece || piece.holes.length) return []
  const outer = ensureOrientation(piece.outer, true)
  const corners = (ins.issues.get(piece.id) ?? [])
    .filter(needsRelief)
    .map((i) => i.at)
    .sort((a, b) => outer.findIndex((p) => dist(p, a) < 1e-6) - outer.findIndex((p) => dist(p, b) < 1e-6))
  const n = corners.length
  if (n < 3) return []
  const mid = scale(corners.reduce(add), 1 / n)
  if (!pointInShape(mid, outer, [])) return []
  const clearRun = (a: Pt, b: Pt) => {
    const l = dist(a, b)
    const d = norm(sub(b, a))
    const hit = rayCast(add(a, scale(d, 1e-4)), d, [outer], 1e-4)
    return pointInShape(add(a, scale(d, l / 2)), outer, []) && (!hit || hit.t > l - 0.01)
  }
  const line = (p0: Pt, p1: Pt): LeadLine => ({ id: ctx.id(), p0, p1 })
  const joints = jointsOf(ins.det)

  // out from each outward corner to the next lead or the edge
  const tips: LeadLine[] = []
  for (const v of cornersOf(outer)) {
    if (corners.some((c) => dist(c, v) < 0.05) || joints.some((j) => dist(j, v) < 0.02)) continue
    const s = sidesAt(outer, v)
    if (!s) continue
    const out = norm(scale(add(s.back, s.fwd), -1))
    const from = add(v, scale(out, 0.01))
    const beside = ins.det.pieces.find((p) => p !== piece && pointInShape(from, p.outer, p.holes))
    const hit = beside && rayCast(from, out, [beside.outer, ...beside.holes], 1e-4)
    if (hit) tips.push(line(v, hit.point))
  }

  const ways: { label: string; note: string; inside: LeadLine[] }[] = []
  if (corners.every((c) => clearRun(c, mid))) ways.push({ label: 'Split into a star', note: `${n} points that meet in the middle`, inside: corners.map((c) => line(c, mid)) })
  if (corners.every((c, i) => clearRun(c, corners[(i + 1) % n]))) ways.push({ label: 'Points round a middle', note: `${n} points round a ${n}-sided piece`, inside: corners.map((c, i) => line(c, corners[(i + 1) % n])) })

  // an even number of arms: lines across every other one leave a bar through the middle, with no straight crossings
  if (n % 2 === 0)
    for (const from of [0, 1]) {
      const pairs = corners.flatMap((c, i) => (i % 2 === from ? [[c, corners[(i + 1) % n]]] : []))
      if (pairs.every(([a, b]) => clearRun(a, b))) ways.push({ label: 'Split off the arms', note: `${n / 2} arms on a middle piece`, inside: pairs.map(([a, b]) => line(a, b)) })
    }

  const fixes: Fix[] = []
  for (const w of ways)
    for (const outside of tips.length ? [tips, []] : [[]]) {
      const drawn = [...w.inside, ...outside]
      const copies = ctx.symmetry ? repeatCopies(drawn, ctx.symmetry, ins.panel, [...ins.design.lines, ...drawn], ctx.id) : []
      const added = [...drawn, ...copies]
      const c = tryLines(ctx, ins, [...ins.design.lines, ...added], (k) => k >= n - 1)
      if (!c) continue
      const note = `${w.note}${outside.length ? `, and ${outside.length === 1 ? 'a line' : 'lines'} out from the tips` : ''}. All keep their glass.`
      fixes.push({ kind: 'star', label: w.label, note, safe: false, copies: 1, after: c.after, removed: [], added, pieces: c.now })
      break
    }
  return fixes
}
