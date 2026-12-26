import type { Pt, V3 } from '../model/types'

export const v3 = (x: number, y: number, z: number): V3 => [x, y, z]
export const vadd = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const vscale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
export const vdot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const vcross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const vlen = (a: V3) => Math.hypot(a[0], a[1], a[2])
export const vdist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const vnorm = (a: V3): V3 => vscale(a, 1 / (vlen(a) || 1))
export const vlerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const vmean = (ps: V3[]): V3 => vscale(ps.reduce(vadd, [0, 0, 0] as V3), 1 / (ps.length || 1))

/** Newell normal of a polygon (follows its winding), unit length. */
export function newell(ps: V3[]): V3 {
  let n: V3 = [0, 0, 0]
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i]
    const b = ps[(i + 1) % ps.length]
    n = vadd(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
  }
  return vnorm(n)
}

/** Area of a planar polygon in 3D. */
export function area3(ps: V3[]): number {
  let n: V3 = [0, 0, 0]
  for (let i = 0; i < ps.length; i++) n = vadd(n, vcross(ps[i], ps[(i + 1) % ps.length]))
  return vlen(n) / 2
}

/** A polygon's corners in its own plane: x along its first edge, y across (as seen from outside). */
export function flatten2D(ps: V3[]): Pt[] {
  const o = ps[0]
  let k = 1
  while (k < ps.length - 1 && vdist(ps[k], o) < 1e-9) k++
  const ex = vnorm(vsub(ps[k], o))
  const ey = vcross(newell(ps), ex)
  return ps.map((q) => ({ x: vdot(vsub(q, o), ex), y: vdot(vsub(q, o), ey) }))
}

/** Rotate p about an axis through c (Rodrigues). */
export function rotateAbout(p: V3, c: V3, axis: V3, angle: number): V3 {
  const k = vnorm(axis)
  const d = vsub(p, c)
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const r = vadd(vadd(vscale(d, cos), vscale(vcross(k, d), sin)), vscale(k, vdot(k, d) * (1 - cos)))
  return vadd(c, r)
}
