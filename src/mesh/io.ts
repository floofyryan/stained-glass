/** Reading and writing meshes: OBJ, STL (text or binary) in; OBJ and STL out. */
import type { Mesh, MeshFace, V3 } from '../model/types'
import { cleanup, edgeKey, edges, faceVerts, meshBounds, orientOutward, weld } from './mesh'
import { dissolveEdge, triangulate2D } from './ops'
import { flatten2D, newell, vdot } from './v3'

/** Read an OBJ file: vertices and faces (texture and normal indices are ignored). */
export function parseOBJ(text: string): Mesh {
  const verts: V3[] = []
  const faces: MeshFace[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('v ')) {
      const [, x, y, z] = line.split(/\s+/)
      verts.push([+x, +y, +z])
    } else if (line.startsWith('f ')) {
      const loop = line
        .split(/\s+/)
        .slice(1)
        .map((t) => {
          const i = parseInt(t.split('/')[0], 10)
          return i < 0 ? verts.length + i : i - 1
        })
      if (loop.length >= 3 && loop.every((i) => i >= 0 && i < verts.length)) faces.push({ id: `f${faces.length + 1}`, loop })
    }
  }
  if (!faces.length) throw new Error('No faces found in that OBJ file.')
  return { verts, faces }
}

/** Read an STL file (text or binary): every triangle. */
export function parseSTL(data: ArrayBuffer): Mesh {
  const bytes = new Uint8Array(data)
  const head = new TextDecoder().decode(bytes.slice(0, Math.min(512, bytes.length)))
  const verts: V3[] = []
  const faces: MeshFace[] = []
  const tri = (a: V3, b: V3, c: V3) => {
    verts.push(a, b, c)
    faces.push({ id: `f${faces.length + 1}`, loop: [verts.length - 3, verts.length - 2, verts.length - 1] })
  }
  const dv = new DataView(data)
  const binaryCount = bytes.length >= 84 ? dv.getUint32(80, true) : -1
  const looksBinary = binaryCount >= 0 && 84 + binaryCount * 50 === bytes.length
  if (!looksBinary && /^\s*solid/.test(head)) {
    const text = new TextDecoder().decode(bytes)
    const vs = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [+m[1], +m[2], +m[3]] as V3)
    for (let i = 0; i + 2 < vs.length; i += 3) tri(vs[i], vs[i + 1], vs[i + 2])
  } else {
    for (let i = 0; i < binaryCount; i++) {
      const o = 84 + i * 50 + 12
      const p = (k: number): V3 => [dv.getFloat32(o + k * 12, true), dv.getFloat32(o + k * 12 + 4, true), dv.getFloat32(o + k * 12 + 8, true)]
      tri(p(0), p(1), p(2))
    }
  }
  if (!faces.length) throw new Error('No triangles found in that STL file.')
  return { verts, faces }
}

/**
 * Tidy an imported mesh for glass: join shared corners, drop slivers, point
 * faces out, scale to inches, stand it on the table, and merge triangles that
 * lie in one plane back into single faces.
 */
export function prepareImport(m0: Mesh, opts: { unitsToInches: number; mergeFlat?: boolean; fitTo?: number }): Mesh {
  let m: Mesh = { ...m0, verts: m0.verts.map((p) => [p[0] * opts.unitsToInches, p[1] * opts.unitsToInches, p[2] * opts.unitsToInches] as V3) }
  const b0 = meshBounds(m)
  if (opts.fitTo && b0.size > 0) {
    const k = opts.fitTo / Math.max(b0.max[0] - b0.min[0], b0.max[1] - b0.min[1], b0.max[2] - b0.min[2])
    m = { ...m, verts: m.verts.map((p) => [p[0] * k, p[1] * k, p[2] * k] as V3) }
  }
  m = weld(m, Math.max(1e-4, meshBounds(m).size * 1e-6))
  m = orientOutward(m, { outward: true })
  if (opts.mergeFlat !== false) m = mergeCoplanar(m)
  const b = meshBounds(m)
  m = { ...m, verts: m.verts.map((p) => [p[0] - b.centre[0], p[1] - b.min[1], p[2] - b.centre[2]] as V3) }
  return { ...m, faces: m.faces.map((f, i) => ({ ...f, id: `f${i + 1}`, name: f.name ?? `Face ${i + 1}` })) }
}

/** Join neighbouring faces that lie in the same plane (within about a degree). */
export function mergeCoplanar(m0: Mesh, cosTol = Math.cos((0.5 * Math.PI) / 180)): Mesh {
  let m = m0
  for (let guard = 0; guard < 20000; guard++) {
    const E = edges(m)
    let done = false
    for (const [k, e] of E) {
      if (e.faces.length !== 2) continue
      const [f, g] = e.faces.map((i) => m.faces[i])
      const nf = newell(faceVerts(m, f)), ng = newell(faceVerts(m, g))
      if (vdot(nf, ng) < cosTol) continue
      // only join along a single shared edge (so the result has no hole)
      const shared = f.loop.filter((v) => g.loop.includes(v)).length
      if (shared !== 2) continue
      const next = dissolveEdge(m, k)
      if (next) {
        m = next
        done = true
        break
      }
    }
    if (!done) break
  }
  // drop corners that now sit in the middle of a straight edge
  return dropStraightCorners(m)
}

/** Remove corners where a face's edge runs straight on (when every face there agrees). */
export function dropStraightCorners(m: Mesh): Mesh {
  const faces = m.faces.map((f) => ({ ...f, loop: [...f.loop] }))
  const E = edges(m)
  const valence = new Map<number, number>()
  for (const e of E.values()) {
    valence.set(e.a, (valence.get(e.a) ?? 0) + 1)
    valence.set(e.b, (valence.get(e.b) ?? 0) + 1)
  }
  const straight = (l: number[], i: number) => {
    const a = m.verts[l[(i + l.length - 1) % l.length]], b = m.verts[l[i]], c = m.verts[l[(i + 1) % l.length]]
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w: V3 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]
    const lu = Math.hypot(...u), lw = Math.hypot(...w)
    return lu > 0 && lw > 0 && vdot(u, w) / (lu * lw) > 0.99999
  }
  for (const f of faces) {
    for (let i = f.loop.length - 1; i >= 0 && f.loop.length > 3; i--) if (valence.get(f.loop[i]) === 2 && straight(f.loop, i)) f.loop.splice(i, 1)
  }
  return cleanup({ ...m, faces }).mesh
}

/** Write an OBJ file (one object, faces as polygons). */
export function toOBJ(m: Mesh, name = 'glass'): string {
  const lines = [`# Glass Studio model, inches`, `o ${name.replace(/\s+/g, '_')}`]
  for (const p of m.verts) lines.push(`v ${p.map((x) => +x.toFixed(6)).join(' ')}`)
  for (const f of m.faces) lines.push(`f ${f.loop.map((i) => i + 1).join(' ')}`)
  return lines.join('\n') + '\n'
}

/** Write a binary STL (faces split into triangles). */
export function toSTL(m: Mesh): ArrayBuffer {
  const tris: V3[][] = []
  for (const f of m.faces) {
    const ps = faceVerts(m, f)
    for (const t of triangulate2D(flatten2D(ps))) tris.push(t.map((i) => ps[i]))
  }
  const buf = new ArrayBuffer(84 + tris.length * 50)
  const dv = new DataView(buf)
  dv.setUint32(80, tris.length, true)
  tris.forEach((t, i) => {
    const o = 84 + i * 50
    const n = newell(t)
    n.forEach((x, k) => dv.setFloat32(o + k * 4, x, true))
    t.forEach((p, j) => p.forEach((x, k) => dv.setFloat32(o + 12 + j * 12 + k * 4, x, true)))
  })
  return buf
}

export { edgeKey }
