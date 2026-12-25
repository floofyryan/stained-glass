import type { Pt } from '../model/types'

export const pt = (x: number, y: number): Pt => ({ x, y })
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a: Pt, s: number): Pt => ({ x: a.x * s, y: a.y * s })
export const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y
export const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x
export const len = (a: Pt) => Math.hypot(a.x, a.y)
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
export const dist2 = (a: Pt, b: Pt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
export const mid = (a: Pt, b: Pt): Pt => lerp(a, b, 0.5)
export const norm = (a: Pt): Pt => {
  const l = len(a)
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }
}
/** Left normal in the algebraic sense (-y, x). */
export const perp = (a: Pt): Pt => ({ x: -a.y, y: a.x })
export const rotate = (p: Pt, angle: number, c: Pt = { x: 0, y: 0 }): Pt => {
  const s = Math.sin(angle)
  const co = Math.cos(angle)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co }
}
export const eq = (a: Pt, b: Pt, eps = 1e-9) => Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps

/** Closest point on segment ab to p, with its parameter t ∈ [0,1]. */
export function closestOnSegment(p: Pt, a: Pt, b: Pt): { point: Pt; t: number; d: number } {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  let t = l2 > 0 ? dot(sub(p, a), ab) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  const point = lerp(a, b, t)
  return { point, t, d: dist(p, point) }
}

export function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  return closestOnSegment(p, a, b).d
}

/**
 * Proper intersection of segments p1p2 and p3p4. Returns parameters along both
 * segments (in [0,1]) or null. Collinear overlaps return null (handled elsewhere).
 */
export function segmentIntersection(p1: Pt, p2: Pt, p3: Pt, p4: Pt): { t: number; u: number; p: Pt } | null {
  const r = sub(p2, p1)
  const s = sub(p4, p3)
  const denom = cross(r, s)
  const scaleL = len(r) * len(s)
  if (scaleL === 0 || Math.abs(denom) < 1e-12 * scaleL) return null
  const qp = sub(p3, p1)
  const t = cross(qp, s) / denom
  const u = cross(qp, r) / denom
  const e = 1e-12
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null
  return { t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)), p: lerp(p1, p2, t) }
}

/** Minimum distance between segments ab and cd. */
export function segSegDistance(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segmentIntersection(a, b, c, d)) return 0
  return Math.min(segmentDistance(a, c, d), segmentDistance(b, c, d), segmentDistance(c, a, b), segmentDistance(d, a, b))
}

/** Intersection of two infinite lines (point + direction). */
export function lineIntersection(p: Pt, r: Pt, q: Pt, s: Pt): Pt | null {
  const denom = cross(r, s)
  if (Math.abs(denom) < 1e-12) return null
  const t = cross(sub(q, p), s) / denom
  return add(p, scale(r, t))
}
