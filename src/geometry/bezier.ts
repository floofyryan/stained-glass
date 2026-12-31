import type { LeadLine, Pt } from '../model/types'
import { dist, lerp } from './vec'

export type Cubic = [Pt, Pt, Pt, Pt]

export function isCurve(l: LeadLine): boolean {
  return !!(l.c1 && l.c2)
}

export function cubicAt([p0, p1, p2, p3]: Cubic, t: number): Pt {
  const mt = 1 - t
  const a = mt * mt * mt
  const b = 3 * mt * mt * t
  const c = 3 * mt * t * t
  const d = t * t * t
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y }
}

export function splitCubic([p0, p1, p2, p3]: Cubic, t: number): [Cubic, Cubic] {
  const a = lerp(p0, p1, t)
  const b = lerp(p1, p2, t)
  const c = lerp(p2, p3, t)
  const d = lerp(a, b, t)
  const e = lerp(b, c, t)
  const f = lerp(d, e, t)
  return [
    [p0, a, d, f],
    [f, e, c, p3],
  ]
}

/** Convert a quadratic control point to cubic control points. */
export function quadToCubic(p0: Pt, c: Pt, p1: Pt): { c1: Pt; c2: Pt } {
  return { c1: lerp(p0, c, 2 / 3), c2: lerp(p1, c, 2 / 3) }
}

/** Quadratic control point so that the curve passes through `through` at t = 0.5. */
export function quadControlThrough(p0: Pt, p1: Pt, through: Pt): Pt {
  return { x: 2 * through.x - (p0.x + p1.x) / 2, y: 2 * through.y - (p0.y + p1.y) / 2 }
}

/** Number of flattening segments for a cubic, based on control polygon length. */
export function cubicSegments(c: Cubic, tolerance = 0.01): number {
  const polyLen = dist(c[0], c[1]) + dist(c[1], c[2]) + dist(c[2], c[3])
  const chord = dist(c[0], c[3])
  const bend = polyLen - chord
  // deviation from chord scales with bend; subdivisions reduce error quadratically
  const n = Math.ceil(Math.sqrt(Math.max(bend, 1e-9) / tolerance) * 1.5 + polyLen / 0.5)
  return Math.max(4, Math.min(96, n))
}

/** Flatten a lead line into a polyline (start and end exact). */
export function flattenLine(l: LeadLine, tolerance = 0.01): Pt[] {
  if (!isCurve(l)) return [l.p0, l.p1]
  const c: Cubic = [l.p0, l.c1!, l.c2!, l.p1]
  const n = cubicSegments(c, tolerance)
  const pts: Pt[] = [l.p0]
  for (let i = 1; i < n; i++) pts.push(cubicAt(c, i / n))
  pts.push(l.p1)
  return pts
}

/** Nearest point on a lead line (curves sampled then refined). */
export function nearestOnLine(l: LeadLine, p: Pt): { point: Pt; t: number; d: number } {
  if (!isCurve(l)) {
    const dx = l.p1.x - l.p0.x
    const dy = l.p1.y - l.p0.y
    const l2 = dx * dx + dy * dy
    let t = l2 > 0 ? ((p.x - l.p0.x) * dx + (p.y - l.p0.y) * dy) / l2 : 0
    t = Math.max(0, Math.min(1, t))
    const point = lerp(l.p0, l.p1, t)
    return { point, t, d: dist(point, p) }
  }
  const c: Cubic = [l.p0, l.c1!, l.c2!, l.p1]
  let bestT = 0
  let bestD = Infinity
  const N = 64
  for (let i = 0; i <= N; i++) {
    const d = dist(cubicAt(c, i / N), p)
    if (d < bestD) {
      bestD = d
      bestT = i / N
    }
  }
  let step = 1 / N
  for (let k = 0; k < 20; k++) {
    step /= 2
    for (const t of [bestT - step, bestT + step]) {
      if (t < 0 || t > 1) continue
      const d = dist(cubicAt(c, t), p)
      if (d < bestD) {
        bestD = d
        bestT = t
      }
    }
  }
  const point = cubicAt(c, bestT)
  return { point, t: bestT, d: bestD }
}

/** Split a lead line at parameter t into two lines (ids supplied by caller). */
export function splitLine(l: LeadLine, t: number, idA: string, idB: string): [LeadLine, LeadLine] {
  if (!isCurve(l)) {
    const m = lerp(l.p0, l.p1, t)
    return [
      { id: idA, p0: l.p0, p1: m },
      { id: idB, p0: m, p1: l.p1 },
    ]
  }
  const [a, b] = splitCubic([l.p0, l.c1!, l.c2!, l.p1], t)
  return [
    { id: idA, p0: a[0], c1: a[1], c2: a[2], p1: a[3] },
    { id: idB, p0: b[0], c1: b[1], c2: b[2], p1: b[3] },
  ]
}

export function lineToSvgPath(l: LeadLine): string {
  const f = (n: number) => +n.toFixed(4)
  if (isCurve(l))
    return `M${f(l.p0.x)} ${f(l.p0.y)}C${f(l.c1!.x)} ${f(l.c1!.y)} ${f(l.c2!.x)} ${f(l.c2!.y)} ${f(l.p1.x)} ${f(l.p1.y)}`
  return `M${f(l.p0.x)} ${f(l.p0.y)}L${f(l.p1.x)} ${f(l.p1.y)}`
}

/** Length along the line. */
export function lineLength(l: LeadLine): number {
  const pts = flattenLine(l)
  let s = 0
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  return s
}

/** A straight line gently bent, ready to reshape; a curve made straight. */
export function toggleCurve<T extends LeadLine>(l: T): T {
  if (isCurve(l)) {
    const { c1: _1, c2: _2, ...rest } = l
    return rest as T
  }
  const dx = l.p1.x - l.p0.x
  const dy = l.p1.y - l.p0.y
  // the bend's control point sits 2/5 of the length out to the side
  return { ...l, ...quadToCubic(l.p0, { x: l.p0.x + dx / 2 - dy * 0.4, y: l.p0.y + dy / 2 + dx * 0.4 }, l.p1) }
}
