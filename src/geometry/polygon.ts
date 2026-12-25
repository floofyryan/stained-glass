import type { Pt } from '../model/types'
import { closestOnSegment, cross, dist, rotate, segSegDistance, segmentIntersection, sub } from './vec'

export type Poly = Pt[]

/** Signed area (shoelace). Positive when interior lies to the left of edges (-dy, dx). */
export function signedArea(p: Poly): number {
  let a = 0
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i]
    const r = p[(i + 1) % n]
    a += q.x * r.y - r.x * q.y
  }
  return a / 2
}

export const area = (p: Poly) => Math.abs(signedArea(p))

export function ensureOrientation(p: Poly, positive: boolean): Poly {
  const s = signedArea(p)
  return (s >= 0) === positive ? p : [...p].reverse()
}

export function perimeter(p: Poly): number {
  let s = 0
  for (let i = 0; i < p.length; i++) s += dist(p[i], p[(i + 1) % p.length])
  return s
}

export function centroid(p: Poly): Pt {
  let cx = 0
  let cy = 0
  let a = 0
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i]
    const r = p[(i + 1) % n]
    const f = q.x * r.y - r.x * q.y
    cx += (q.x + r.x) * f
    cy += (q.y + r.y) * f
    a += f
  }
  if (Math.abs(a) < 1e-12) {
    const s = p.reduce((acc, q) => ({ x: acc.x + q.x, y: acc.y + q.y }), { x: 0, y: 0 })
    return { x: s.x / p.length, y: s.y / p.length }
  }
  return { x: cx / (3 * a), y: cy / (3 * a) }
}

export type BBox = { minX: number; minY: number; maxX: number; maxY: number }

export function bbox(pts: Pt[]): BBox {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

/** Even-odd point in polygon. */
export function pointInPolygon(pt: Pt, poly: Poly): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Point inside outer and outside all holes. */
export function pointInShape(pt: Pt, outer: Poly, holes: Poly[] = []): boolean {
  if (!pointInPolygon(pt, outer)) return false
  return !holes.some((h) => pointInPolygon(pt, h))
}

export function distToPolyBoundary(pt: Pt, poly: Poly): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const d = closestOnSegment(pt, poly[i], poly[(i + 1) % poly.length]).d
    if (d < best) best = d
  }
  return best
}

export function closestOnPoly(pt: Pt, poly: Poly): { point: Pt; edge: number; t: number; d: number } {
  let best = { point: poly[0], edge: 0, t: 0, d: Infinity }
  for (let i = 0; i < poly.length; i++) {
    const c = closestOnSegment(pt, poly[i], poly[(i + 1) % poly.length])
    if (c.d < best.d) best = { point: c.point, edge: i, t: c.t, d: c.d }
  }
  return best
}

/** Minimum distance between the boundaries of two polygons (0 if they cross). */
export function polyPolyDistance(a: Poly, b: Poly): number {
  let best = Infinity
  const ba = bbox(a)
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i]
    const a1 = a[(i + 1) % a.length]
    for (let j = 0; j < b.length; j++) {
      const d = segSegDistance(a0, a1, b[j], b[(j + 1) % b.length])
      if (d < best) best = d
      if (best === 0) return 0
    }
  }
  void ba
  return best
}

/** True if polygons overlap (boundary crossing or containment). */
export function polygonsOverlap(a: Poly, b: Poly): boolean {
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++)
      if (segmentIntersection(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true
  return pointInPolygon(a[0], b) || pointInPolygon(b[0], a)
}

/** Andrew's monotone chain. Returns hull in positive orientation. */
export function convexHull(points: Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length < 3) return pts
  const lower: Pt[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(sub(lower[lower.length - 1], lower[lower.length - 2]), sub(p, lower[lower.length - 2])) <= 0)
      lower.pop()
    lower.push(p)
  }
  const upper: Pt[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(sub(upper[upper.length - 1], upper[upper.length - 2]), sub(p, upper[upper.length - 2])) <= 0)
      upper.pop()
    upper.push(p)
  }
  upper.pop()
  lower.pop()
  return lower.concat(upper)
}

export type OrientedRect = { angle: number; width: number; height: number; center: Pt }

/** Minimum-area bounding rectangle (rotating calipers over hull edges). angle rotates the shape to axis-align it. */
export function minAreaRect(points: Pt[]): OrientedRect {
  const hull = convexHull(points)
  let best: OrientedRect = { angle: 0, width: 0, height: 0, center: { x: 0, y: 0 } }
  let bestArea = Infinity
  const n = hull.length
  for (let i = 0; i < Math.max(n, 1); i++) {
    const a = hull[i]
    const b = hull[(i + 1) % n]
    const angle = n > 1 ? -Math.atan2(b.y - a.y, b.x - a.x) : 0
    const r = hull.map((p) => rotate(p, angle))
    const bb = bbox(r)
    const w = bb.maxX - bb.minX
    const h = bb.maxY - bb.minY
    if (w * h < bestArea - 1e-12) {
      bestArea = w * h
      const c = rotate({ x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }, -angle)
      best = { angle, width: w, height: h, center: c }
    }
  }
  return best
}

/** Axis-aligned size of the polygon after rotating by `angle` radians. */
export function rotatedSize(points: Pt[], angle: number): { w: number; h: number } {
  const bb = bbox(points.map((p) => rotate(p, angle)))
  return { w: bb.maxX - bb.minX, h: bb.maxY - bb.minY }
}

/** First hit of the ray origin + t*dir (t > minT) against polygon edges. */
export function rayCast(origin: Pt, dir: Pt, polys: Poly[], minT = 1e-6): { point: Pt; t: number } | null {
  const far = { x: origin.x + dir.x * 1e4, y: origin.y + dir.y * 1e4 }
  let best: { point: Pt; t: number } | null = null
  for (const poly of polys)
    for (let i = 0; i < poly.length; i++) {
      const hit = segmentIntersection(origin, far, poly[i], poly[(i + 1) % poly.length])
      if (hit) {
        const t = hit.t * 1e4
        if (t > minT && (!best || t < best.t)) best = { point: hit.p, t }
      }
    }
  return best
}

/** Remove consecutive duplicate and collinear points. */
export function simplifyPoly(p: Poly, eps = 1e-7): Poly {
  const out: Pt[] = []
  for (const q of p) if (!out.length || dist(out[out.length - 1], q) > eps) out.push(q)
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= eps) out.pop()
  let changed = true
  let res = out
  while (changed && res.length > 3) {
    changed = false
    const next: Pt[] = []
    for (let i = 0; i < res.length; i++) {
      const a = res[(i - 1 + res.length) % res.length]
      const b = res[i]
      const c = res[(i + 1) % res.length]
      const ab = sub(b, a)
      const bc = sub(c, b)
      const crossV = cross(ab, bc)
      const dotV = ab.x * bc.x + ab.y * bc.y
      if (Math.abs(crossV) <= eps * Math.max(1e-9, Math.hypot(ab.x, ab.y) * Math.hypot(bc.x, bc.y)) && dotV > 0) {
        changed = true
        continue
      }
      next.push(b)
    }
    res = next
  }
  return res
}

/** Cumulative arc length at each vertex. */
export function arcLengths(p: Poly): number[] {
  const out = [0]
  for (let i = 1; i < p.length; i++) out.push(out[i - 1] + dist(p[i - 1], p[i]))
  return out
}

/** Resample a closed polygon at roughly uniform spacing; returns points and their arc positions. */
export function resample(p: Poly, spacing: number): { pts: Pt[]; s: number[]; edge: number[] } {
  const pts: Pt[] = []
  const s: number[] = []
  const edge: number[] = []
  let acc = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    const l = dist(a, b)
    const n = Math.max(1, Math.ceil(l / spacing))
    for (let k = 0; k < n; k++) {
      const t = k / n
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      s.push(acc + l * t)
      edge.push(i)
    }
    acc += l
  }
  return { pts, s, edge }
}

export function polyToSvgPath(p: Poly): string {
  if (!p.length) return ''
  const f = (n: number) => +n.toFixed(4)
  return 'M' + p.map((q) => `${f(q.x)} ${f(q.y)}`).join('L') + 'Z'
}

export function shapeToSvgPath(outer: Poly, holes: Poly[] = []): string {
  return [outer, ...holes].map(polyToSvgPath).join('')
}
