/** A flat place to draw: on a face, or on the floor. Coordinates are inches from the middle of the face. */
import type { Frame, Mesh, MeshFace, Pt, V3 } from '../model/types'
import { faceVerts } from '../mesh/mesh'
import { newell, vadd, vcross, vdot, vnorm, vscale, vsub } from '../mesh/v3'

export const FLOOR: Frame = { o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] }

/** Directions on a plane: level, and up the slope (or away from you, on something lying flat). */
export function axesOf(n: V3): { u: V3; v: V3 } {
  if (Math.abs(n[1]) > 1 - 1e-6) return { u: [1, 0, 0], v: vcross(n, [1, 0, 0]) }
  const v = vnorm(vsub([0, 1, 0], vscale(n, n[1])))
  return { u: vcross(v, n), v }
}

export const to2 = (f: Frame, p: V3): Pt => {
  const d = vsub(p, f.o)
  return { x: vdot(d, f.u), y: vdot(d, f.v) }
}
export const to3 = (f: Frame, p: Pt, h = 0): V3 => vadd(vadd(f.o, vscale(f.u, p.x)), vadd(vscale(f.v, p.y), vscale(f.n, h)))

/** The drawing place on a face, with 0,0 at its middle, so what's drawn there keeps its place from the middle when the face changes size. */
export function faceFrame(m: Mesh, f: MeshFace): Frame {
  const ps = faceVerts(m, f)
  const n = newell(ps)
  const { u, v } = axesOf(n)
  const at: Frame = { o: ps[0], u, v, n }
  const q = ps.map((p) => to2(at, p))
  const mid = { x: (Math.min(...q.map((p) => p.x)) + Math.max(...q.map((p) => p.x))) / 2, y: (Math.min(...q.map((p) => p.y)) + Math.max(...q.map((p) => p.y))) / 2 }
  return { o: to3(at, mid), u, v, n }
}

export const samePlane = (a: Frame, b: Frame) => vdot(a.n, b.n) > 1 - 1e-7 && Math.abs(vdot(vsub(b.o, a.o), a.n)) < 1e-4
