/**
 * Cut a shape up into pieces that can really be made: small enough for the
 * glass, big enough to hold, with a lead line at every inside corner. Used to
 * build patterns at any size.
 */
import type { Pt } from '../model/types'
import polylabel from 'polylabel'
import { distToPolyBoundary, ensureOrientation, perimeter, pointInPolygon, signedArea, type Poly } from './polygon'
import { cross, dist, dot, norm, rotate, sub } from './vec'

export type CutStyle = {
  /** the way joints like to run at a point; cuts across it come second */
  along: (p: Pt) => Pt
  /** the size of piece to aim for (sq in) */
  size: number
  /** leave it in one piece if it fits the glass, however big */
  whole?: boolean
}

/** What counts as a good piece. */
export const GOOD = {
  /** sq in */
  minArea: 5,
  /** widest circle that fits must be at least this across (in) */
  minWidth: 1.1,
  /** a corner tighter than this is too sharp (degrees) */
  minAngle: 27,
  /** longest side of the box round a piece, so it fits a 12 in sheet with cutting room (in) */
  maxSide: 11.4,
}

const DEG = 180 / Math.PI

/** Interior angle at a corner (degrees), looking `w` inches along the outline each way. */
function angleAt(p: Poly, i: number, w = 0.12): number {
  const n = p.length
  const walk = (step: number) => {
    let left = w
    let a = p[i]
    for (let k = 1; k < n; k++) {
      const b = p[(i + step * k + n * k) % n]
      const d = dist(a, b)
      if (d >= left) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d }
      left -= d
      a = b
    }
    return a
  }
  const u = sub(walk(1), p[i])
  const v = sub(walk(-1), p[i])
  const a = Math.atan2(cross(u, v), dot(u, v)) * DEG
  return a <= 0 ? a + 360 : a
}

/** Corners too sharp to cut, as indexes into the outline. */
export function sharpCorners(outer: Poly): { poly: Poly; at: number[] } {
  const poly = ensureOrientation(outer, true)
  return { poly, at: poly.map((_, i) => i).filter((i) => angleAt(poly, i) < GOOD.minAngle) }
}

type Corners = { inside: number[]; sharp: number }
function corners(p: Poly): Corners {
  const inside: number[] = []
  let sharp = 0
  const n = p.length
  for (let i = 0; i < n; i++) {
    const u = sub(p[i], p[(i - 1 + n) % n])
    const v = sub(p[(i + 1) % n], p[i])
    // nearly straight on: a point along a curve
    if (Math.abs(cross(u, v)) < 0.17 * Math.abs(dot(u, v)) && dot(u, v) > 0) continue
    const a = angleAt(p, i)
    if (a > 204) inside.push(i)
    else if (a < GOOD.minAngle) sharp += 8 + (GOOD.minAngle - a)
    else if (a < 42) sharp += (42 - a) / 10
  }
  return { inside, sharp }
}

/** How far short of a good piece: 0 is good; anything from about 8 up means something is wrong with it. */
export function pieceFault(p: Poly): number {
  const a = Math.abs(signedArea(p))
  let cost = 0
  if (a < GOOD.minArea) cost += 3 + (50 * (GOOD.minArea - a)) / GOOD.minArea
  // a shape is always at least this wide, so most need no closer look
  if ((2 * a) / perimeter(p) < GOOD.minWidth) {
    const [x, y] = polylabel([p.map((q) => [q.x, q.y] as [number, number])], 0.06)
    const w = 2 * distToPolyBoundary({ x, y }, p)
    if (w < GOOD.minWidth) cost += 3 + (50 * (GOOD.minWidth - w)) / GOOD.minWidth
  }
  return cost
}

/** Deepest hollow in the outline against the straight line across its mouth. */
function hollow(p: Poly): number {
  let worst = 0
  const n = p.length
  // only curved hollows matter here: corners get their own cut
  let i = 0
  while (i < n) {
    let turn = 0
    let j = i
    while (j < i + n) {
      const a = p[j % n]
      const b = p[(j + 1) % n]
      const c = p[(j + 2) % n]
      const t = cross(norm(sub(b, a)), norm(sub(c, b)))
      if (t >= -1e-6 || t < -0.35) break
      turn -= t
      j++
    }
    worst = Math.max(worst, turn)
    i = Math.max(j, i + 1)
  }
  return worst
}

/** The smallest square the shape fits in at any turn, and how long it is for its width. */
function boxOf(p: Poly): { side: number; stretch: number } {
  let side = Infinity
  let least = Infinity
  let stretch = 1
  for (let k = 0; k < 18; k++) {
    const c = TURNS[k].x
    const s = TURNS[k].y
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const q of p) {
      const x = q.x * c + q.y * s
      const y = q.y * c - q.x * s
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    const long = Math.max(x1 - x0, y1 - y0)
    const short = Math.max(0.01, Math.min(x1 - x0, y1 - y0))
    side = Math.min(side, long)
    if (long * short < least) {
      least = long * short
      stretch = long / short
    }
  }
  return { side, stretch }
}
const TURNS = Array.from({ length: 18 }, (_, k) => ({ x: Math.cos((k * 5) / DEG), y: Math.sin((k * 5) / DEG) }))

/**
 * How badly the shape narrows part way along and widens again (0 when it
 * doesn't). Points don't count, nor, with `corners`, places beside an inside
 * corner, where a cut is coming anyway.
 */
function pinch(p: Poly, inside: number[] = []): number {
  const n = p.length
  let worst = 0
  for (let i = 0; i < n; i++) {
    const a = p[i]
    const b = p[(i + 1) % n]
    const e = norm(sub(b, a))
    const len = dist(a, b)
    const steps = Math.max(1, Math.ceil(len / 1.2))
    for (let k = 0; k < steps; k++) {
      const s = ((k + 0.5) / steps) * len
      const m = { x: a.x + e.x * s, y: a.y + e.y * s }
      const t = reach(p, m.x, m.y, -e.y, e.x, i, 1)
      if (t > 0.95) continue
      if (inside.some((c) => dist(p[c], m) < 1.6)) continue
      // is it wider a little way off in both directions?
      const wider = [1, -1].every((way) => {
        let best = 0
        for (const off of [1, 2, 3.2]) {
          const q = { x: m.x + e.x * way * off - e.y * 0.1, y: m.y + e.y * way * off + e.x * 0.1 }
          if (!pointInPolygon(q, p)) break
          best = Math.max(best, reach(p, q.x, q.y, -e.y, e.x, -1, 9) + reach(p, q.x, q.y, e.y, -e.x, -1, 9))
        }
        return best > t * 1.3 + 0.1
      })
      if (wider) worst = Math.max(worst, 9 + (1 - t) * 10)
    }
  }
  return worst
}

type Look = { poly: Poly; area: number; inside: number[]; cost: number; done: boolean }
function look(poly: Poly, style: CutStyle): Look {
  const area = signedArea(poly)
  const { inside, sharp } = corners(poly)
  const { side, stretch } = boxOf(poly)
  let cost = pieceFault(poly) + sharp
  // a big shape should divide into so many pieces of about the right size
  const share = area / Math.max(1, Math.round(area / style.size))
  cost += Math.abs(Math.log2(share / style.size)) * 2
  const fits = side <= GOOD.maxSide
  const done = !inside.length && fits && (style.whole || area <= style.size * 1.75) && hollow(poly) < 1.5
  if (done) cost += Math.max(0, stretch - 2.2) + pinch(poly)
  return { poly, area, inside, cost: cost + inside.length * 1.2, done }
}

/** Where a line from inside the shape leaves it: the first edge it crosses on the way out. */
function leave(p: Poly, from: Pt, d: Pt, skip: number[]): { edge: number; at: Pt; t: number } | null {
  let best: { edge: number; at: Pt; t: number } | null = null
  const n = p.length
  for (let i = 0; i < n; i++) {
    if (skip.includes(i)) continue
    const a = p[i]
    const e = sub(p[(i + 1) % n], a)
    const den = cross(d, e)
    if (den <= 1e-12) continue
    const q = sub(a, from)
    const t = cross(q, e) / den
    const u = cross(q, d) / den
    if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || t < best.t)) best = { edge: i, at: { x: from.x + d.x * t, y: from.y + d.y * t }, t }
  }
  return best
}

/** How far a line from inside the shape goes before leaving it, up to `max`. */
function reach(p: Poly, x: number, y: number, dx: number, dy: number, skip: number, max: number): number {
  let best = max
  const n = p.length
  let a = p[n - 1]
  for (let k = 0; k < n; k++) {
    const b = p[k]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const den = dx * ey - dy * ex
    if (den > 1e-12 && (k + n - 1) % n !== skip) {
      const qx = a.x - x
      const qy = a.y - y
      const t = (qx * ey - qy * ex) / den
      const u = (qx * dy - qy * dx) / den
      if (t > 1e-6 && t < best && u >= -1e-9 && u <= 1 + 1e-9) best = t
    }
    a = b
  }
  return best
}

/** A point on the outline: on edge i, or exactly at corner i. */
type Spot = { i: number; at: Pt; corner: boolean }

function split(p: Poly, a: Spot, b: Spot): [Poly, Poly] {
  const n = p.length
  const walk = (s: Spot, e: Spot) => {
    const out = [s.at]
    let k = s.i
    // corners after the start, up to and including the one before the end
    const stop = e.corner ? (e.i - 1 + n) % n : e.i
    while (k !== stop) {
      k = (k + 1) % n
      out.push(p[k])
    }
    out.push(e.at)
    return out
  }
  return [walk(a, b), walk(b, a)]
}

type Cut = { a: Pt; b: Pt }
type Option = { cut: Cut; parts: [Look, Look]; cost: number }

function options(s: Look, style: CutStyle, joints: Pt[]): Option[] {
  const p = s.poly
  const n = p.length
  const out: Option[] = []
  const crowd = (q: Pt, corner: boolean) => {
    let c = 0
    if (!corner) for (const j of joints) c = Math.max(c, 1 - dist(j, q) / 1.1)
    return c * 9
  }
  const tryCut = (a: Spot, d: Pt) => {
    const hit = leave(p, a.at, d, a.corner ? [a.i, (a.i - 1 + n) % n] : [a.i])
    if (!hit) return
    let b: Spot = { i: hit.edge, at: hit.at, corner: false }
    // finish on another inside corner when it's close by: one line deals with both
    for (const k of a.corner ? s.inside : []) {
      if (k === a.i || dist(p[k], hit.at) > 0.9) continue
      const e = norm(sub(p[k], a.at))
      const h = leave(p, a.at, e, [a.i, (a.i - 1 + n) % n])
      if (h && dist(h.at, p[k]) < 0.05 + dist(h.at, a.at) * 0.001) b = { i: k, at: p[k], corner: true }
    }
    if (!b.corner) {
      const near = Math.min(dist(p[b.i], b.at), dist(p[(b.i + 1) % n], b.at))
      if (near < 0.02) return
    }
    const parts = split(p, a, b).map((q) => look(q, style)) as [Look, Look]
    if (parts[0].area < 0.3 || parts[1].area < 0.3) return
    const len = dist(a.at, b.at)
    const way = style.along(a.at)
    const e = norm(sub(b.at, a.at))
    const lean = Math.min(1 - Math.abs(dot(way, e)), 0.35 + (1 - Math.abs(cross(way, e))) * 1.2)
    const cost = parts[0].cost + parts[1].cost + lean * 4 + len * 0.12 + crowd(b.at, b.corner) + crowd(a.at, a.corner)
    out.push({ cut: { a: a.at, b: b.at }, parts, cost })
  }
  if (s.inside.length) {
    for (const i of s.inside) {
      const at = p[i]
      const whole = angleAt(p, i)
      const fwd = norm(sub(p[(i + 1) % n], at))
      const lo = Math.max(30, whole - 200)
      const hi = Math.min(200, whole - 30)
      const steps = Math.max(2, Math.ceil((hi - lo) / (s.inside.length > 5 ? 16 : 10)))
      for (let k = 0; k <= steps; k++) tryCut({ i, at, corner: true }, rotate(fwd, (lo + ((hi - lo) * k) / steps) / DEG))
      const way = style.along(at)
      for (const w of [way, { x: -way.x, y: -way.y }]) {
        const a = (Math.atan2(cross(fwd, w), dot(fwd, w)) * DEG + 360) % 360
        if (a > lo && a < hi) tryCut({ i, at, corner: true }, w)
      }
    }
    return out
  }
  // too big: joints from points spaced along the outline
  const per = perimeter(p)
  const N = Math.max(14, Math.min(40, Math.round(per / 1.3)))
  let edge = 0
  let before = 0
  for (let k = 0; k < N; k++) {
    const want = ((k + 0.5) / N) * per
    while (before + dist(p[edge], p[(edge + 1) % n]) < want) {
      before += dist(p[edge], p[(edge + 1) % n])
      edge++
    }
    const e = norm(sub(p[(edge + 1) % n], p[edge]))
    const at = { x: p[edge].x + e.x * (want - before), y: p[edge].y + e.y * (want - before) }
    const way = style.along(at)
    for (const w of [way, { x: -way.y, y: way.x }]) {
      const c = cross(e, w)
      if (Math.abs(c) < 0.55) continue
      tryCut({ i: edge, at, corner: false }, c > 0 ? w : { x: -w.x, y: -w.y })
    }
  }
  return out
}

type Plan = { cost: number; cuts: Cut[]; pieces: Poly[] }

/** Join a shape's holes to its outline with a cut each, so it can be cut on like any other. */
function openHoles(outer: Poly, holes: Poly[], style: CutStyle): { poly: Poly; cuts: Cut[] } {
  let poly = ensureOrientation(outer, true)
  const cuts: Cut[] = []
  for (const h of holes) {
    const hole = ensureOrientation(h, false)
    let best: { k: number; edge: number; at: Pt; cost: number } | null = null
    for (let k = 0; k < hole.length; k += Math.max(1, Math.floor(hole.length / 24))) {
      const way = style.along(hole[k])
      const e = norm(sub(hole[(k + 1) % hole.length], hole[k]))
      const d = cross(e, way) > 0 ? way : { x: -way.x, y: -way.y }
      const hit = leave(poly, hole[k], d, [])
      if (hit && (!best || hit.t < best.cost)) best = { k, edge: hit.edge, at: hit.at, cost: hit.t }
    }
    if (!best) continue
    const { k, edge, at } = best
    poly = [...poly.slice(0, edge + 1), at, ...hole.slice(k), ...hole.slice(0, k + 1), at, ...poly.slice(edge + 1)]
    cuts.push({ a: hole[k], b: at })
  }
  return { poly, cuts }
}

/**
 * Cut a shape into good pieces. `joints` are places where other lead already
 * meets this shape's outline; new cuts keep clear of them, and are added to it.
 */
export function cutUp(outer: Poly, holes: Poly[], style: CutStyle, joints: Pt[]): Plan {
  const { poly, cuts } = openHoles(outer, holes, style)
  for (const c of cuts) joints.push(c.a, c.b)
  // how many cuts to weigh up before settling for the best so far
  let budget = 40
  const solve = (s: Look, taken: Pt[], width: number): Plan => {
    if (s.done) return { cost: s.cost, cuts: [], pieces: [s.poly] }
    const opts = options(s, style, taken).sort((a, b) => a.cost - b.cost)
    if (!opts.length) return { cost: s.cost + 40, cuts: [], pieces: [s.poly] }
    let best: Plan | null = null
    for (const o of opts.slice(0, width)) {
      if (best && budget <= 0) break
      budget--
      const own = o.cost - o.parts[0].cost - o.parts[1].cost
      const now = [...taken, o.cut.a, o.cut.b]
      const next = Math.max(1, width - 1)
      const one = solve(o.parts[0], now, next)
      const two = solve(o.parts[1], [...now, ...one.cuts.flatMap((c) => [c.a, c.b])], next)
      const cost = own + one.cost + two.cost
      if (!best || cost < best.cost) best = { cost, cuts: [o.cut, ...one.cuts, ...two.cuts], pieces: [...one.pieces, ...two.pieces] }
    }
    return best!
  }
  const whole = look(poly, style)
  // the obvious cuts usually do; look further only when they leave something poor
  let plan = solve(whole, joints, 1)
  if (plan.pieces.some((p) => faultOf(p) >= POOR)) {
    const wider = solve(whole, joints, 3)
    if (wider.cost < plan.cost) plan = wider
  }
  joints.push(...plan.cuts.flatMap((c) => [c.a, c.b]))
  return { ...plan, cuts: [...cuts, ...plan.cuts] }
}

/** At or above this, `faultOf` means a piece is too small, too narrow or too sharp. */
export const POOR = 8

/** How far a finished piece falls short (0 when it's good). */
export function faultOf(p: Poly): number {
  const known = faults.get(p)
  if (known !== undefined) return known
  const poly = ensureOrientation(p, true)
  const { inside, sharp } = corners(poly)
  // every inside corner means a cut: is there enough glass to go round?
  const each = Math.abs(signedArea(poly)) / (inside.length + 1)
  const scant = inside.length && each < GOOD.minArea * 1.1 ? 8 + 4 * (GOOD.minArea * 1.1 - each) : 0
  const f = pieceFault(poly) + sharp + scant + pinch(poly, inside)
  faults.set(p, f)
  return f
}
const faults = new WeakMap<Poly, number>()
