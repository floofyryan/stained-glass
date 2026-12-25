import type { Pt } from '../model/types'
import { signedArea, type Poly } from './polygon'
import { add, cross, dist, dot, len, lineIntersection, norm, perp, scale, sub } from './vec'

type OffEdge = { p: Pt; dir: Pt; d: number; origLen: number }

/**
 * Offset every edge of a polygon to its left (the interior of a positively
 * oriented polygon) by its own distance `d[i]`. Edge i runs from poly[i] to
 * poly[i+1]. Edges that collapse (reverse direction) are removed and the
 * neighbouring offset lines re-intersected, so tight curves stay clean.
 * Returns null if the polygon disappears entirely.
 */
export function offsetPolygon(poly: Poly, d: number[] | number): Poly | null {
  const n = poly.length
  let edges: OffEdge[] = []
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    const v = sub(b, a)
    const l = len(v)
    if (l < 1e-12) continue
    const dir = norm(v)
    const di = typeof d === 'number' ? d : d[i]
    edges.push({ p: add(a, scale(perp(dir), di)), dir, d: di, origLen: l })
  }
  for (let iter = 0; iter < 4 * n + 10; iter++) {
    if (edges.length < 3) return null
    const verts = computeVerts(edges)
    // find the worst inverted edge
    let worst = -1
    let worstVal = 0
    for (let i = 0; i < edges.length; i++) {
      const a = verts[i]
      const b = verts[(i + 1) % edges.length]
      const proj = dot(sub(b, a), edges[i].dir)
      const val = proj / edges[i].origLen
      if (proj < -1e-12 && val < worstVal) {
        worstVal = val
        worst = i
      }
    }
    if (worst < 0) {
      const out = dedupe(verts)
      if (out.length < 3) return null
      const orig = signedArea(poly)
      const now = signedArea(out)
      if (Math.sign(orig) !== Math.sign(now) || Math.abs(now) < 1e-9) return null
      return out
    }
    edges = edges.filter((_, i) => i !== worst)
  }
  return null
}

function computeVerts(edges: OffEdge[]): Pt[] {
  const m = edges.length
  const verts: Pt[] = []
  for (let i = 0; i < m; i++) {
    const prev = edges[(i - 1 + m) % m]
    const cur = edges[i]
    const c = cross(prev.dir, cur.dir)
    let v: Pt | null = null
    if (Math.abs(c) > 1e-9) v = lineIntersection(prev.p, prev.dir, cur.p, cur.dir)
    if (!v) {
      // parallel: continue straight (collinear) — project the current line start
      // back to the previous line's end region
      const along = dot(sub(cur.p, prev.p), prev.dir)
      const onPrev = add(prev.p, scale(prev.dir, along))
      v = dot(prev.dir, cur.dir) > 0 ? scale(add(onPrev, cur.p), 0.5) : cur.p
    }
    verts.push(v)
  }
  return verts
}

function dedupe(p: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const q of p) if (!out.length || dist(out[out.length - 1], q) > 1e-9) out.push(q)
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-9) out.pop()
  return out
}
