import { flattenLine } from './bezier'
import { basisIdx } from './object3d'
import { distToPolyBoundary, pointInPolygon } from './polygon'
import type { LeadLine, Object3D, ObjectFace, Pt, V3 } from '../model/types'

/** How the 3D view looks at the object: turn, tilt, zoom, pan (CSS px) and perspective. */
export type CamView = { yaw: number; pitch: number; zoom: number; panX: number; panY: number; ortho: boolean }

/** The posed object's centre and size, and the canvas size in device pixels (H defaults to W). */
export type CamFrame = { c: V3; radius: number; W: number; H?: number; dpr: number }

export type Camera = {
  /** turn a direction into view space (x right, y up, z towards the eye) */
  turn: (x: number, y: number, z: number) => V3
  /** a point on the object to the canvas (device px), with its depth */
  proj: (p: V3) => { x: number; y: number; z: number }
  /** the net point of `face` under a canvas point (device px), or null if the face is edge-on */
  unproject: (face: ObjectFace, sx: number, sy: number) => Pt | null
  scale: number
  /** depth (towards the eye) and perspective factor of a point */
  depth: (p: V3) => { z: number; k: number }
  /** world directions of the screen's right, up and towards-the-eye */
  basis: { right: V3; up: V3; toEye: V3 }
  /** view and projection matrices, row by row (for WebGL) */
  matrices: () => { view: number[]; proj: number[] }
}

/** Where the eye sits, in multiples of the object's radius. */
const EYE = 4

export function frameOf(posed: V3[][], W: number, dpr: number, H?: number): CamFrame {
  const pts = posed.flat()
  if (!pts.length) return { c: [0, 0, 0], radius: 1, W, H, dpr }
  const c = [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2) as V3
  const radius = Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]))) || 1
  return { c, radius, W, H, dpr }
}

export function camera(v: CamView, fr: CamFrame): Camera {
  const { c, radius, W, dpr } = fr
  const H = fr.H ?? W
  const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch)
  const turn = (x: number, y: number, z: number): V3 => {
    const x1 = x * cy + z * sy
    const z1 = -x * sy + z * cy
    return [x1, y * cp - z1 * sp, y * sp + z1 * cp]
  }
  const rot = (p: V3): V3 => turn(p[0] - c[0], p[1] - c[1], p[2] - c[2])
  const scale = ((Math.min(W, H) * 0.36) / radius) * v.zoom
  const cam = radius * EYE
  const ox = W / 2 + v.panX * dpr
  const oy = H / 2 + v.panY * dpr
  const proj = (p: V3) => {
    const r = rot(p)
    const k = v.ortho ? 1 : cam / Math.max(cam * 0.05, cam - r[2])
    return { x: ox + r[0] * scale * k, y: oy - r[1] * scale * k, z: r[2] }
  }
  const unproject = (f: ObjectFace, sx: number, sy: number): Pt | null => {
    const [i, j, k] = basisIdx(f.net)
    const [a, b, cc] = [f.net[i], f.net[j], f.net[k]]
    const [A, B, C] = [f.xyz[i], f.xyz[j], f.xyz[k]]
    const R0 = rot(A)
    const R1 = turn(B[0] - A[0], B[1] - A[1], B[2] - A[2])
    const R2 = turn(C[0] - A[0], C[1] - A[1], C[2] - A[2])
    const X = (sx - ox) / scale
    const Y = -(sy - oy) / scale
    // the face is A + s(B−A) + t(C−A); solve the two screen equations, linear in s and t
    let m: number[]
    if (v.ortho) m = [R1[0], R2[0], X - R0[0], R1[1], R2[1], Y - R0[1]]
    else
      m = [
        cam * R1[0] + X * R1[2], cam * R2[0] + X * R2[2], X * cam - cam * R0[0] - X * R0[2],
        cam * R1[1] + Y * R1[2], cam * R2[1] + Y * R2[2], Y * cam - cam * R0[1] - Y * R0[2],
      ]
    const det = m[0] * m[4] - m[1] * m[3]
    const size = Math.hypot(m[0], m[1]) * Math.hypot(m[3], m[4])
    if (!size || Math.abs(det) < size * 1e-4) return null
    const s = (m[2] * m[4] - m[1] * m[5]) / det
    const t = (m[0] * m[5] - m[2] * m[3]) / det
    if (!v.ortho) {
      // behind the eye: not a real hit
      const z = R0[2] + s * R1[2] + t * R2[2]
      if (z >= cam * 0.95) return null
    }
    return { x: a.x + s * (b.x - a.x) + t * (cc.x - a.x), y: a.y + s * (b.y - a.y) + t * (cc.y - a.y) }
  }
  const depth = (p: V3) => {
    const z = rot(p)[2]
    return { z, k: v.ortho ? 1 : cam / Math.max(cam * 0.05, cam - z) }
  }
  // rows of the turn: screen right, up and towards the eye, as world directions
  const R = [turn(1, 0, 0), turn(0, 1, 0), turn(0, 0, 1)]
  const basis = { right: [R[0][0], R[1][0], R[2][0]] as V3, up: [R[0][1], R[1][1], R[2][1]] as V3, toEye: [R[0][2], R[1][2], R[2][2]] as V3 }
  const matrices = () => {
    const rows = [basis.right, basis.up, basis.toEye]
    const t = rows.map((r) => -(r[0] * c[0] + r[1] * c[1] + r[2] * c[2]))
    t[2] -= cam
    const view = [...rows[0], t[0], ...rows[1], t[1], ...rows[2], t[2], 0, 0, 0, 1]
    const px = v.panX * dpr, py = v.panY * dpr
    const near = cam * 0.02, far = cam * 4
    let proj: number[]
    if (v.ortho)
      proj = [(2 * scale) / W, 0, 0, (2 * px) / W, 0, (2 * scale) / H, 0, (-2 * py) / H, 0, 0, -2 / (far - near), -(far + near) / (far - near), 0, 0, 0, 1]
    else {
      const f = scale * cam
      proj = [(2 * f) / W, 0, (-2 * px) / W, 0, 0, (2 * f) / H, (2 * py) / H, 0, 0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near), 0, 0, -1, 0]
    }
    return { view, proj }
  }
  return { turn, proj, unproject, scale, depth, basis, matrices }
}

/** The turn and tilt that look straight at a face whose outward normal is n. */
export function faceOnView(n: V3): { yaw: number; pitch: number } {
  const h = Math.hypot(n[0], n[2])
  return { yaw: h < 1e-9 ? 0 : Math.atan2(-n[0], n[2]), pitch: Math.atan2(n[1], h) }
}

/** The face a net point belongs to; a point on an edge goes to the nearest face. */
export function faceOfPoint(o: Object3D, q: Pt): number {
  const i = o.faces.findIndex((f) => pointInPolygon(q, f.net))
  if (i >= 0) return i
  let best = -1
  let bestD = 1e-3
  o.faces.forEach((f, j) => {
    const d = distToPolyBoundary(q, f.net)
    if (d < bestD) {
      bestD = d
      best = j
    }
  })
  return best
}

/** Where a segment from inside a polygon first leaves it (the end itself if it stays inside). */
export function clipToPolygon(p0: Pt, p1: Pt, poly: Pt[]): Pt {
  let best = 1
  const dx = p1.x - p0.x, dy = p1.y - p0.y
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const ex = b.x - a.x, ey = b.y - a.y
    const den = dx * ey - dy * ex
    if (Math.abs(den) < 1e-12) continue
    const t = ((a.x - p0.x) * ey - (a.y - p0.y) * ex) / den
    const u = ((a.x - p0.x) * dy - (a.y - p0.y) * dx) / den
    if (t > 1e-9 && t < best && u >= -1e-9 && u <= 1 + 1e-9) best = t
  }
  return { x: p0.x + dx * best, y: p0.y + dy * best }
}

/**
 * A net line split into the parts that lie on each face, as net points
 * (sampled every quarter inch so bends over a fold come out right). A point
 * where it crosses from one face to the next belongs to both parts.
 */
export function splitByFace(o: Object3D, l: { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }): { face: number; pts: Pt[] }[] {
  const flat = flattenLine(l as LeadLine, 0.02)
  const pts: Pt[] = []
  for (let k = 0; k < flat.length - 1; k++) {
    const a = flat[k], b = flat[k + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.25))
    for (let j = 0; j < n; j++) pts.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n })
  }
  pts.push(flat[flat.length - 1])
  const out: { face: number; pts: Pt[] }[] = []
  let cur: { face: number; pts: Pt[] } | null = null
  for (const q of pts) {
    const f = faceOfPoint(o, q)
    if (f < 0) {
      cur = null
      continue
    }
    if (cur && cur.face !== f) {
      cur.pts.push(q)
      cur = null
    }
    if (!cur) {
      cur = { face: f, pts: [] }
      out.push(cur)
    }
    cur.pts.push(q)
  }
  return out.filter((r) => r.pts.length > 1)
}
