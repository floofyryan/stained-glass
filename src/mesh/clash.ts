/**
 * Faces that get in each other's way: ones that cut through each other, and
 * ones that lie on top of each other. Neither can be built in glass, and both
 * are what you get from putting two shapes together without joining them.
 */
import type { Mesh, Pt, V3 } from '../model/types'
import { newell, vadd, vcross, vdot, vnorm, vscale } from './v3'

const EPS = 1e-4
/** Overlaps smaller than this (in) are touching, not overlapping. */
const TOUCH = 1 / 128
/** Bend that two faces apart from each other may have between them (in). */
const FLAT = 1 / 16

type F = { loop: number[]; /** how far its corners are off its plane */ bend: number; ps: V3[]; n: V3; d: number; lo: V3; hi: V3; u: V3; w: V3; q: Pt[] }

const inside = (p: Pt, poly: Pt[]) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c
  }
  return c
}

/** The stretches of a line (origin o, direction d, in 2D) that are inside a polygon. */
function spans(o: Pt, d: Pt, poly: Pt[]): [number, number][] {
  const ts: number[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const ex = b.x - a.x, ey = b.y - a.y
    const den = d.x * ey - d.y * ex
    if (Math.abs(den) < 1e-12) continue
    const s = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den
    if (s < -1e-9 || s > 1 + 1e-9) continue
    ts.push(((a.x - o.x) * ey - (a.y - o.y) * ex) / den)
  }
  ts.sort((x, y) => x - y)
  const out: [number, number][] = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-7) continue
    const m = (ts[i] + ts[i + 1]) / 2
    if (inside({ x: o.x + d.x * m, y: o.y + d.y * m }, poly)) out.push([ts[i], ts[i + 1]])
  }
  return out
}

/** How far a point is from a polygon's edges. */
function rim(p: Pt, poly: Pt[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const ex = b.x - a.x, ey = b.y - a.y
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1)))
    best = Math.min(best, Math.hypot(a.x + t * ex - p.x, a.y + t * ey - p.y))
  }
  return best
}

export function faceClashes(m: Mesh): { crossing: string[]; doubled: string[] } {
  const fs: F[] = m.faces.map((f) => {
    const ps = f.loop.map((v) => m.verts[v])
    const n = newell(ps)
    const u = vnorm(vcross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n))
    const w = vcross(n, u)
    const at = (k: number, fn: (...x: number[]) => number) => fn(...ps.map((p) => p[k]))
    // the plane through its middle, so a slightly bent face is as near it as can be on every side
    const d = ps.reduce((t, p) => t + vdot(n, p), 0) / ps.length
    return { loop: f.loop, bend: Math.max(...ps.map((p) => Math.abs(vdot(n, p) - d))), ps, n, d, lo: [at(0, Math.min), at(1, Math.min), at(2, Math.min)], hi: [at(0, Math.max), at(1, Math.max), at(2, Math.max)], u, w, q: ps.map((p) => ({ x: vdot(p, u), y: vdot(p, w) })) }
  })
  const crossing = new Set<string>(), doubled = new Set<string>()
  const order = fs.map((_, i) => i).sort((a, b) => fs[a].lo[0] - fs[b].lo[0])
  for (let x = 0; x < order.length; x++) {
    const i = order[x], A = fs[i]
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y], B = fs[j]
      if (B.lo[0] > A.hi[0] + EPS) break
      if (B.lo[1] > A.hi[1] + EPS || B.hi[1] < A.lo[1] - EPS || B.lo[2] > A.hi[2] + EPS || B.hi[2] < A.lo[2] - EPS) continue
      // faces are allowed a little bend, so only what goes deeper than that is a cut; faces joined
      // at a corner can be bent by more, which is a problem of its own
      const bend = A.bend + B.bend
      const slack = Math.max(EPS, A.loop.some((v) => B.loop.includes(v)) ? bend : Math.min(bend, FLAT))
      const db = B.ps.map((p) => vdot(p, A.n) - A.d)
      if (db.every((d) => Math.abs(d) < EPS)) {
        // the same plane: do they share ground?
        const q = B.ps.map((p) => ({ x: vdot(p, A.u), y: vdot(p, A.w) }))
        if (shareGround(A.q, q)) doubled.add(m.faces[i].id), doubled.add(m.faces[j].id)
        continue
      }
      if (db.every((d) => d > -slack) || db.every((d) => d < slack)) continue
      const da = A.ps.map((p) => vdot(p, B.n) - B.d)
      if (da.every((d) => d > -slack) || da.every((d) => d < slack)) continue
      // where their planes meet: do both cover the same stretch of it?
      const dir = vnorm(vcross(A.n, B.n))
      const c = vdot(A.n, B.n)
      const det = 1 - c * c
      if (det < 1e-10) continue
      const o = vadd(vscale(A.n, (A.d - B.d * c) / det), vscale(B.n, (B.d - A.d * c) / det))
      const flat = (F: F) => [{ x: vdot(o, F.u), y: vdot(o, F.w) }, { x: vdot(dir, F.u), y: vdot(dir, F.w) }] as const
      const [oa, ua] = flat(A), [ob, ub] = flat(B)
      const sa = spans(oa, ua, A.q), sb = spans(ob, ub, B.q)
      const hit = sa.some(([a0, a1]) =>
        sb.some(([b0, b1]) => {
          const s = Math.max(a0, b0), e = Math.min(a1, b1)
          if (e - s < TOUCH) return false
          const t = (s + e) / 2
          // running along an edge of either is touching (a T-joint), not crossing
          return rim({ x: oa.x + ua.x * t, y: oa.y + ua.y * t }, A.q) > Math.max(EPS * 10, slack) && rim({ x: ob.x + ub.x * t, y: ob.y + ub.y * t }, B.q) > Math.max(EPS * 10, slack)
        }),
      )
      if (hit) crossing.add(m.faces[i].id), crossing.add(m.faces[j].id)
    }
  }
  return { crossing: [...crossing], doubled: [...doubled] }
}

/** Do two polygons in the same plane cover some of the same ground (more than touching along an edge)? */
export function shareGround(a: Pt[], b: Pt[]): boolean {
  // look along a line just inside every edge of each, on the side that is inside it
  const probe = (p: Pt[], q: Pt[]) => {
    for (let i = 0; i < p.length; i++) {
      const s = p[i], e = p[(i + 1) % p.length]
      const l = Math.hypot(e.x - s.x, e.y - s.y)
      if (l < TOUCH) continue
      const d = { x: (e.x - s.x) / l, y: (e.y - s.y) / l }
      for (const side of [1, -1]) {
        const o = { x: s.x - d.y * TOUCH * side, y: s.y + d.x * TOUCH * side }
        for (const [a0, a1] of spans(o, d, p)) for (const [b0, b1] of spans(o, d, q)) if (Math.min(a1, b1, l) - Math.max(a0, b0, 0) > TOUCH * 3) return true
      }
    }
    return false
  }
  return probe(a, b) || probe(b, a)
}
