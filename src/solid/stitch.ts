/** Make faces that touch share their corners: a corner lying on another face's edge is added to that edge. */
import type { Mesh, V3 } from '../model/types'
import { vdist } from '../mesh/v3'

export function stitch(m: Mesh, tol = 1e-5): Mesh {
  const body: (string | undefined)[] = m.verts.map(() => undefined)
  const used = m.verts.map(() => false)
  for (const f of m.faces) for (const v of f.loop) (body[v] = f.body), (used[v] = true)
  // corners in order along x, so each edge looks only at those beside it
  const order = m.verts.map((_, i) => i).filter((i) => used[i]).sort((a, b) => m.verts[a][0] - m.verts[b][0])
  const xs = order.map((i) => m.verts[i][0])
  const from = (x: number) => {
    let lo = 0, hi = xs.length
    while (lo < hi) {
      const k = (lo + hi) >> 1
      if (xs[k] < x) lo = k + 1
      else hi = k
    }
    return lo
  }
  let changed = false
  const cache = new Map<string, number[]>()
  const between = (a: number, b: number, bd?: string): number[] => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`
    const hit = cache.get(key)
    if (hit) return a < b ? hit : [...hit].reverse()
    const [s, e] = a < b ? [a, b] : [b, a]
    const p = m.verts[s], q = m.verts[e]
    const l = vdist(p, q)
    const out: { v: number; t: number }[] = []
    const lo: V3 = [Math.min(p[0], q[0]) - tol, Math.min(p[1], q[1]) - tol, Math.min(p[2], q[2]) - tol]
    const hi: V3 = [Math.max(p[0], q[0]) + tol, Math.max(p[1], q[1]) + tol, Math.max(p[2], q[2]) + tol]
    for (let k = from(lo[0]); k < order.length && xs[k] <= hi[0]; k++) {
      const v = order[k]
      if (v === s || v === e || body[v] !== bd) continue
      const r = m.verts[v]
      if (r[1] < lo[1] || r[1] > hi[1] || r[2] < lo[2] || r[2] > hi[2]) continue
      const t = ((r[0] - p[0]) * (q[0] - p[0]) + (r[1] - p[1]) * (q[1] - p[1]) + (r[2] - p[2]) * (q[2] - p[2])) / (l * l)
      if (t <= 0 || t >= 1) continue
      if (Math.hypot(p[0] + (q[0] - p[0]) * t - r[0], p[1] + (q[1] - p[1]) * t - r[1], p[2] + (q[2] - p[2]) * t - r[2]) < tol) out.push({ v, t })
    }
    const list = out.sort((x, y) => x.t - y.t).map((x) => x.v)
    cache.set(key, list)
    return a < b ? list : [...list].reverse()
  }
  const faces = m.faces.map((f) => {
    const loop: number[] = []
    f.loop.forEach((a, i) => {
      const mid = between(a, f.loop[(i + 1) % f.loop.length], f.body).filter((v) => !f.loop.includes(v))
      if (mid.length) changed = true
      loop.push(a, ...mid)
    })
    return { ...f, loop }
  })
  return changed ? { ...m, faces } : m
}
