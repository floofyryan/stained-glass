/**
 * Shapes to start a model from, and surfaces made from curves. Everything comes
 * out as flat faces: a surface of revolution is cut into rows of trapezoids
 * (always flat), and a loft between rings whose quads would bend is split into
 * triangles.
 */
import type { Mesh, MeshFace, Pt, V3 } from '../model/types'
import { flatness, orientOutward, weld } from './mesh'
import { triangulate2D } from './ops'
import { flatten2D, vmean } from './v3'

const ringAt = (n: number, r: number, y: number, turn = 0): V3[] =>
  Array.from({ length: n }, (_, k) => {
    // the first side faces the front (+z), as the other objects do
    const a = Math.PI / 2 + Math.PI / n - (2 * Math.PI * k) / n + turn
    return [r * Math.cos(a), y, r * Math.sin(a)] as V3
  })

/** Radius of a regular polygon with sides of length s. */
export const radiusForSide = (n: number, s: number) => s / (2 * Math.sin(Math.PI / n))
export const sideForRadius = (n: number, r: number) => 2 * r * Math.sin(Math.PI / n)

function finish(verts: V3[], faces: MeshFace[]): Mesh {
  return orientOutward(weld({ verts, faces }, 1e-6), { outward: true })
}

export function cube(w: number, h: number, d: number): Mesh {
  const x = w / 2, z = d / 2
  const verts: V3[] = [
    [-x, 0, z], [x, 0, z], [x, 0, -z], [-x, 0, -z],
    [-x, h, z], [x, h, z], [x, h, -z], [-x, h, -z],
  ]
  const faces: MeshFace[] = [
    { id: 'f1', name: 'Front', loop: [0, 1, 5, 4] },
    { id: 'f2', name: 'Right', loop: [1, 2, 6, 5] },
    { id: 'f3', name: 'Back', loop: [2, 3, 7, 6] },
    { id: 'f4', name: 'Left', loop: [3, 0, 4, 7] },
    { id: 'f5', name: 'Top', loop: [4, 5, 6, 7] },
    { id: 'f6', name: 'Bottom', loop: [3, 2, 1, 0] },
  ]
  return finish(verts, faces)
}

export type RevolveOptions = { sides: number; capBottom?: boolean; capTop?: boolean; twist?: number }

/**
 * Turn a profile (x = distance from the upright axis, y = height, bottom
 * first) round the axis into rings of flat trapezoids. A point at x = 0 closes
 * to a tip. `twist` turns each ring by that many degrees from the one below,
 * splitting the band into triangles so it stays flat.
 */
export function revolve(profile: Pt[], o: RevolveOptions): Mesh {
  const n = Math.max(3, Math.round(o.sides))
  const verts: V3[] = []
  const faces: MeshFace[] = []
  let id = 0
  const nid = () => `f${++id}`
  const rings: number[][] = profile.map((p, i) => {
    const turn = ((o.twist ?? 0) * Math.PI * i) / 180
    if (p.x < 1e-6) {
      verts.push([0, p.y, 0])
      return [verts.length - 1]
    }
    return ringAt(n, p.x, p.y, turn).map((q) => {
      verts.push(q)
      return verts.length - 1
    })
  })
  const twisted = !!o.twist
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i], B = rings[i + 1]
    for (let k = 0; k < n; k++) {
      const a0 = A[A.length === 1 ? 0 : k], a1 = A[A.length === 1 ? 0 : (k + 1) % n]
      const b0 = B[B.length === 1 ? 0 : k], b1 = B[B.length === 1 ? 0 : (k + 1) % n]
      const name = `Row ${i + 1} side ${k + 1}`
      if (A.length === 1) faces.push({ id: nid(), name, loop: [a0, b1, b0] })
      else if (B.length === 1) faces.push({ id: nid(), name, loop: [a0, a1, b0] })
      else if (twisted) {
        faces.push({ id: nid(), name: `${name} a`, loop: [a0, a1, b0] })
        faces.push({ id: nid(), name: `${name} b`, loop: [a1, b1, b0] })
      } else faces.push({ id: nid(), name, loop: [a0, a1, b1, b0] })
    }
  }
  if (o.capBottom && rings[0].length > 1) faces.push({ id: nid(), name: 'Bottom', loop: [...rings[0]].reverse() })
  const last = rings[rings.length - 1]
  if (o.capTop && last.length > 1) faces.push({ id: nid(), name: 'Top', loop: [...last] })
  return finish(verts, faces)
}

/** Points along a profile: preset curves, as distance from the axis at each height. */
export type ProfileName = 'cylinder' | 'cone' | 'bell' | 'dome' | 'sphere' | 'tulip' | 'vase' | 'onion' | 'bowl'
export const PROFILE_NAMES: Record<ProfileName, string> = {
  cylinder: 'Straight',
  cone: 'Cone',
  bell: 'Bell',
  dome: 'Dome (half ball)',
  sphere: 'Ball',
  tulip: 'Tulip',
  vase: 'Vase',
  onion: 'Onion',
  bowl: 'Bowl',
}

/** Profile radius at height t (0 bottom, 1 top), as a share of the widest radius. */
export function profileRadius(name: ProfileName, t: number, topShare = 0.35): number {
  switch (name) {
    case 'cylinder':
      return 1
    case 'cone':
      return 1 + (topShare - 1) * t
    case 'bell':
      return topShare + (1 - topShare) * (1 - Math.sin((t * Math.PI) / 2)) ** 1.6
    case 'dome':
      return Math.cos((t * Math.PI) / 2)
    case 'sphere':
      return Math.sin(t * Math.PI)
    case 'tulip':
      return 0.55 + 0.45 * Math.sin(t * Math.PI * 0.9 + 0.15) * (1 - 0.3 * t)
    case 'vase':
      return 0.6 + 0.4 * Math.sin(t * Math.PI * 1.5 + 0.2) ** 2
    case 'onion':
      return Math.max(0, Math.sin(t * Math.PI) * (1 - t) * 2.2)
    case 'bowl':
      return Math.sin((t * Math.PI) / 2) * 0.8 + 0.2
  }
}

export type SurfaceSpec =
  | { kind: 'revolve'; profile: ProfileName; radius: number; height: number; rows: number; sides: number; topShare: number; capBottom: boolean; capTop: boolean; twist: number; points?: Pt[] }
  | { kind: 'loft'; sides: number; bottom: number; top: number; height: number; rows: number; twist: number; capBottom: boolean; capTop: boolean }
  | { kind: 'geodesic'; radius: number; detail: number; half: boolean }

/** The profile points for a revolve spec (or its own points). */
export function profilePoints(s: Extract<SurfaceSpec, { kind: 'revolve' }>): Pt[] {
  if (s.points?.length) return s.points
  const rows = Math.max(1, Math.round(s.rows))
  const pts: Pt[] = []
  for (let i = 0; i <= rows; i++) {
    const t = i / rows
    const r = profileRadius(s.profile, t, s.topShare) * s.radius
    pts.push({ x: Math.max(0, Math.round(r * 1e6) / 1e6), y: t * s.height })
  }
  // a ring of radius 0 in the middle would pinch the shape; only allow tips at the ends
  return pts.filter((p, i) => p.x > 1e-3 || i === 0 || i === pts.length - 1)
}

export function buildSurface(s: SurfaceSpec): Mesh {
  if (s.kind === 'revolve') return revolve(profilePoints(s), { sides: s.sides, capBottom: s.capBottom, capTop: s.capTop, twist: s.twist })
  if (s.kind === 'geodesic') return geodesic(s.radius, s.detail, s.half)
  // loft between a bottom and top ring of the same number of sides, in rows
  const rows = Math.max(1, Math.round(s.rows))
  const profile: Pt[] = []
  for (let i = 0; i <= rows; i++) profile.push({ x: s.bottom + ((s.top - s.bottom) * i) / rows, y: (s.height * i) / rows })
  return revolve(profile, { sides: s.sides, capBottom: s.capBottom, capTop: s.capTop, twist: s.twist / rows })
}

/** A geodesic ball (or dome) of triangles: subdivided icosahedron pushed out to the sphere. */
export function geodesic(radius: number, detail: number, half: boolean): Mesh {
  const t = (1 + Math.sqrt(5)) / 2
  let verts: V3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ]
  let tris: number[][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  const norm = (p: V3): V3 => {
    const l = Math.hypot(...p)
    return [p[0] / l, p[1] / l, p[2] / l]
  }
  verts = verts.map(norm)
  for (let d = 0; d < Math.max(0, Math.min(3, Math.round(detail))); d++) {
    const cache = new Map<string, number>()
    const mid = (a: number, b: number) => {
      const k = a < b ? `${a}-${b}` : `${b}-${a}`
      let i = cache.get(k)
      if (i === undefined) {
        verts.push(norm([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2]))
        i = verts.length - 1
        cache.set(k, i)
      }
      return i
    }
    tris = tris.flatMap(([a, b, c]) => {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
      return [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
    })
  }
  // stand it on the table, top up
  const lowest = Math.min(...verts.map((p) => p[1]))
  if (half) tris = tris.filter((tr) => vmean(tr.map((i) => verts[i]))[1] > -1e-6)
  const base = half ? Math.min(...tris.flat().map((i) => verts[i][1])) : lowest
  const faces = tris.map((loop, i) => ({ id: `f${i + 1}`, name: `Triangle ${i + 1}`, loop }))
  return finish(
    verts.map((p) => [p[0] * radius, (p[1] - base) * radius, p[2] * radius] as V3),
    faces,
  )
}

/** A straight-sided solid from an outline seen from above (x right, y towards the front). */
export function extrudeOutline(outline: Pt[], height: number, caps = { bottom: true, top: true }): Mesh {
  const n = outline.length
  const verts: V3[] = [...outline.map((p) => [p.x, 0, p.y] as V3), ...outline.map((p) => [p.x, height, p.y] as V3)]
  const faces: MeshFace[] = outline.map((_, i) => ({ id: `f${i + 1}`, name: `Side ${i + 1}`, loop: [i, (i + 1) % n, n + ((i + 1) % n), n + i] }))
  if (caps.bottom) faces.push({ id: `f${n + 1}`, name: 'Bottom', loop: outline.map((_, i) => i) })
  if (caps.top) faces.push({ id: `f${n + 2}`, name: 'Top', loop: outline.map((_, i) => n + i) })
  return finish(verts, faces)
}

/** Split any face that isn't flat into triangles. */
export function triangulateBent(m: Mesh, tol = 1 / 32): Mesh {
  let k = m.faces.reduce((a, f) => Math.max(a, Number(f.id.replace(/\D/g, '')) || 0), 0)
  const faces: MeshFace[] = []
  for (const f of m.faces) {
    const ps = f.loop.map((v) => m.verts[v])
    if (ps.length <= 3 || flatness(ps) <= tol) {
      faces.push(f)
      continue
    }
    triangulate2D(flatten2D(ps)).forEach((t, i) => faces.push({ id: i === 0 ? f.id : `f${++k}`, name: i === 0 ? f.name : undefined, loop: t.map((j) => f.loop[j]) }))
  }
  return { ...m, faces }
}

export const PRIMITIVES = {
  cube: 'Box',
  prism: 'Prism (lantern)',
  frustum: 'Tapered (lampshade)',
  pyramid: 'Pyramid',
  dome: 'Faceted dome',
  ball: 'Faceted ball',
  geodome: 'Geodesic dome',
  bell: 'Bell',
  vase: 'Vase',
} as const
export type PrimitiveName = keyof typeof PRIMITIVES

export function primitive(name: PrimitiveName): Mesh {
  switch (name) {
    case 'cube':
      return cube(4, 4, 4)
    case 'prism':
      return revolve([{ x: radiusForSide(6, 2.5), y: 0 }, { x: radiusForSide(6, 2.5), y: 6 }], { sides: 6, capBottom: true })
    case 'frustum':
      return revolve([{ x: radiusForSide(6, 5), y: 0 }, { x: radiusForSide(6, 2), y: 5 }], { sides: 6 })
    case 'pyramid':
      return revolve([{ x: radiusForSide(4, 4), y: 0 }, { x: 0, y: 4 }], { sides: 4, capBottom: true })
    case 'dome':
      return buildSurface({ kind: 'revolve', profile: 'dome', radius: 4, height: 4, rows: 4, sides: 8, topShare: 0, capBottom: false, capTop: false, twist: 0 })
    case 'ball':
      return buildSurface({ kind: 'revolve', profile: 'sphere', radius: 3, height: 6, rows: 6, sides: 8, topShare: 0, capBottom: false, capTop: false, twist: 0 })
    case 'geodome':
      return geodesic(4, 1, true)
    case 'bell':
      return buildSurface({ kind: 'revolve', profile: 'bell', radius: 5, height: 6, rows: 4, sides: 8, topShare: 0.3, capBottom: false, capTop: true, twist: 0 })
    case 'vase':
      return buildSurface({ kind: 'revolve', profile: 'vase', radius: 3, height: 8, rows: 5, sides: 8, topShare: 0.3, capBottom: true, capTop: false, twist: 0 })
  }
}
