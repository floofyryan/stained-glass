/**
 * Polygon meshes for the Model step. A mesh is vertices plus faces (vertex
 * loops, counter-clockwise seen from outside). Every face is one flat piece of
 * glass, so flatness is checked everywhere. Each face keeps an id (and a name)
 * through edits, which is how its glass design follows it.
 */
import type { Mesh, MeshFace, Object3D, Pt, V3 } from '../model/types'
import { faceClashes } from './clash'
import { area3, flatten2D, newell, vcross, vdist, vdot, vmean, vnorm, vsub } from './v3'

export type EdgeKey = string
export const edgeKey = (a: number, b: number): EdgeKey => (a < b ? `${a}-${b}` : `${b}-${a}`)
export const edgeEnds = (k: EdgeKey): [number, number] => k.split('-').map(Number) as [number, number]

export const faceVerts = (m: Mesh, f: MeshFace): V3[] => f.loop.map((i) => m.verts[i])

/** Every edge with the faces (indices) that use it, in the order they go along it. */
export type EdgeInfo = { a: number; b: number; faces: number[] }
const edgeCache = new WeakMap<Mesh, Map<EdgeKey, EdgeInfo>>()
export function edges(m: Mesh): Map<EdgeKey, EdgeInfo> {
  const hit = edgeCache.get(m)
  if (hit) return hit
  const out = new Map<EdgeKey, EdgeInfo>()
  m.faces.forEach((f, fi) => {
    f.loop.forEach((a, j) => {
      const b = f.loop[(j + 1) % f.loop.length]
      const k = edgeKey(a, b)
      const e = out.get(k)
      if (e) e.faces.push(fi)
      else out.set(k, { a: Math.min(a, b), b: Math.max(a, b), faces: [fi] })
    })
  })
  edgeCache.set(m, out)
  return out
}

/** Vertices joined to each vertex by an edge. */
export function vertexNeighbours(m: Mesh): Set<number>[] {
  const n = m.verts.map(() => new Set<number>())
  for (const e of edges(m).values()) {
    n[e.a].add(e.b)
    n[e.b].add(e.a)
  }
  return n
}

/** Faces (indices) around each vertex. */
export function vertexFaces(m: Mesh): number[][] {
  const out: number[][] = m.verts.map(() => [])
  m.faces.forEach((f, fi) => f.loop.forEach((v) => out[v].push(fi)))
  return out
}

export const faceNormalOf = (m: Mesh, f: MeshFace) => newell(faceVerts(m, f))
export const faceCentre = (m: Mesh, f: MeshFace) => vmean(faceVerts(m, f))
export const faceArea = (m: Mesh, f: MeshFace) => area3(faceVerts(m, f))

/** How far a face is from flat: the largest distance of a corner from its best plane (in). */
export function flatness(ps: V3[]): number {
  if (ps.length <= 3) return 0
  const n = newell(ps)
  const c = vmean(ps)
  return Math.max(...ps.map((p) => Math.abs(vdot(vsub(p, c), n))))
}

/** The biggest number used in a plain face id (f12); ids made by features (x3.side2) are left out. */
export const lastFaceNo = (m: Mesh) => m.faces.reduce((a, f) => Math.max(a, Number(/^f(\d+)/.exec(f.id)?.[1] ?? 0)), 0)

/** Next free face id. */
export function nextFaceId(m: Mesh): () => string {
  let k = lastFaceNo(m)
  return () => `f${++k}`
}

/** What a face is called on screen: its own name, or one from how it was made (x3.s1 → Side 2). */
export function faceLabel(f: MeshFace): string {
  if (f.name) return f.name
  const [whole, tail] = f.id.split('~')
  // (a face divided when an edge was pulled has the step in front and its number behind: x5.x3.s1.2)
  const [, id, piece] = /^(.*?\.(?:.*\.)?[a-z]+\d*[a-z]?|f\d+|.*?\.f\d+)\.(\d+)$/.exec(whole) ?? ['', whole, '']
  const part = [piece, tail].filter(Boolean).join('.')
  const made = /\.([a-z]+)(\d*)$/.exec(id)
  const kind = made && { s: 'Side', cap: 'End', base: 'Base', in: 'Border', cut: 'Cut face', lid: 'Opening', b: 'Bevel', r: 'Panel' }[made[1]]
  const plain = /(?:^|\.)f(\d+)$/.exec(id)
  const base = kind ? `${kind}${made[2] ? ` ${Number(made[2]) + 1}` : ''}` : plain ? `Face ${plain[1]}` : /\./.test(id) ? 'Face' : `Face ${id}`
  return part ? `${base} (${part})` : base
}

/** Drop unused vertices, repeated corners and faces with fewer than three corners. */
export function cleanup(m: Mesh): { mesh: Mesh; remap: number[] } {
  const faces: MeshFace[] = []
  for (const f of m.faces) {
    const loop: number[] = []
    for (const v of f.loop) if (loop[loop.length - 1] !== v) loop.push(v)
    while (loop.length > 1 && loop[0] === loop[loop.length - 1]) loop.pop()
    if (new Set(loop).size >= 3) faces.push({ ...f, loop })
  }
  const used = new Set(faces.flatMap((f) => f.loop))
  const remap: number[] = m.verts.map(() => -1)
  const verts: V3[] = []
  m.verts.forEach((p, i) => {
    if (used.has(i)) {
      remap[i] = verts.length
      verts.push(p)
    }
  })
  const carry = (keys: EdgeKey[] | undefined) =>
    (keys ?? [])
      .map((k) => edgeEnds(k).map((i) => remap[i]))
      .filter(([a, b]) => a >= 0 && b >= 0)
      .map(([a, b]) => edgeKey(a, b))
  return { mesh: { ...m, verts, faces: faces.map((f) => ({ ...f, loop: f.loop.map((i) => remap[i]) })), seams: carry(m.seams) }, remap }
}

/** Join vertices closer than tol. */
export function weld(m: Mesh, tol = 1e-5): Mesh {
  // corners of different solids stay apart, even where the solids touch
  const body: string[] = m.verts.map(() => '')
  for (const f of m.faces) if (f.body) for (const v of f.loop) body[v] = f.body
  const seen = new Map<string, number>()
  const remap = m.verts.map((p, i) => {
    const k = p.map((x) => Math.round(x / tol)).join(',') + body[i]
    const j = seen.get(k)
    if (j !== undefined) return j
    seen.set(k, i)
    return i
  })
  const carry = (keys: EdgeKey[] | undefined) => keys?.map((k) => edgeKey(...(edgeEnds(k).map((i) => remap[i]) as [number, number])))
  return cleanup({ ...m, faces: m.faces.map((f) => ({ ...f, loop: f.loop.map((i) => remap[i]) })), seams: carry(m.seams) }).mesh
}

/** A built object as a mesh: shared corners become shared vertices; face names are kept. */
export function meshFromObject(o: Object3D): Mesh {
  const verts: V3[] = []
  const faces: MeshFace[] = o.faces.map((f, i) => ({
    id: `f${i + 1}`,
    name: f.name,
    loop: f.xyz.map((p) => {
      verts.push(p)
      return verts.length - 1
    }),
  }))
  const m = weld({ verts, faces }, 1e-5)
  // the object's faces may wind either way; make them all face out
  return orientOutward(m, { outward: true })
}

/**
 * Make face windings agree across edges. Faces listed in `keep` keep their
 * winding (and set it for their part); with `outward`, each part is then turned
 * to face out: closed parts by volume, open ones away from their middle.
 */
export function orientOutward(m: Mesh, opts: { keep?: number[]; outward?: boolean } = { outward: true }): Mesh {
  const faces = m.faces.map((f) => ({ ...f, loop: [...f.loop] }))
  const E = edges({ ...m, faces })
  const done = faces.map(() => false)
  const parts: number[][] = []
  const order = [...(opts.keep ?? []), ...faces.map((_, i) => i)]
  for (const s of order) {
    if (done[s]) continue
    const part: number[] = []
    const queue = [s]
    done[s] = true
    while (queue.length) {
      const fi = queue.shift()!
      part.push(fi)
      const f = faces[fi]
      for (let j = 0; j < f.loop.length; j++) {
        const a = f.loop[j], b = f.loop[(j + 1) % f.loop.length]
        for (const gi of E.get(edgeKey(a, b))!.faces) {
          if (done[gi]) continue
          const g = faces[gi]
          // a neighbour that agrees runs the shared edge the other way (b → a)
          const k = g.loop.indexOf(a)
          if (g.loop[(k + 1) % g.loop.length] === b) g.loop.reverse()
          done[gi] = true
          queue.push(gi)
        }
      }
    }
    parts.push(part)
  }
  if (opts.outward)
    for (const part of parts) {
      const closed = part.every((fi) => faces[fi].loop.every((a, j, l) => E.get(edgeKey(a, l[(j + 1) % l.length]))!.faces.length === 2))
      let score = 0
      if (closed) {
        // signed volume (divergence theorem); a negative one is inside out
        for (const fi of part) {
          const ps = faces[fi].loop.map((i) => m.verts[i])
          for (let k = 1; k < ps.length - 1; k++) score += vdot(ps[0], vcross(ps[k], ps[k + 1]))
        }
      } else {
        const c = vmean(part.flatMap((fi) => faces[fi].loop.map((i) => m.verts[i])))
        for (const fi of part) {
          const ps = faces[fi].loop.map((i) => m.verts[i])
          score += vdot(newell(ps), vsub(vmean(ps), c)) * area3(ps)
        }
      }
      if (score < 0) for (const fi of part) faces[fi].loop.reverse()
    }
  return { ...m, faces }
}

/** Separate pieces of the mesh: faces joined by edges. apart: an edge where more than two faces meet doesn't join them. */
export function faceParts(m: Mesh, apart = false): number[][] {
  const E = edges(m)
  const seen = m.faces.map(() => false)
  const out: number[][] = []
  m.faces.forEach((_, s) => {
    if (seen[s]) return
    const part: number[] = []
    const q = [s]
    seen[s] = true
    while (q.length) {
      const fi = q.pop()!
      part.push(fi)
      const f = m.faces[fi]
      f.loop.forEach((a, j) => {
        const beside = E.get(edgeKey(a, f.loop[(j + 1) % f.loop.length]))!.faces
        if (apart && beside.length > 2) return
        for (const g of beside)
          if (!seen[g]) {
            seen[g] = true
            q.push(g)
          }
      })
    }
    out.push(part)
  })
  return out
}

/** Smallest box a flat face fits in (any turn): [long side, short side]. */
export function faceBox(ps: V3[]): [number, number] {
  const q = flatten2D(ps)
  let best: [number, number] = [Infinity, Infinity]
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length]
    const l = Math.hypot(b.x - a.x, b.y - a.y)
    if (l < 1e-9) continue
    const ux = (b.x - a.x) / l, uy = (b.y - a.y) / l
    const xs = q.map((p) => p.x * ux + p.y * uy)
    const ys = q.map((p) => -p.x * uy + p.y * ux)
    const w = Math.max(...xs) - Math.min(...xs)
    const h = Math.max(...ys) - Math.min(...ys)
    if (w * h < best[0] * best[1]) best = [Math.max(w, h), Math.min(w, h)]
  }
  return best
}

export type MeshIssue = {
  kind: 'bent' | 'big' | 'small' | 'sliver' | 'sharp' | 'nonmanifold' | 'open' | 'flipped' | 'tiny-edge' | 'crossing' | 'doubled'
  severity: 'error' | 'warn'
  text: string
  faces?: string[]
  edges?: EdgeKey[]
}

export type CheckOptions = { flatTol: number; sheet: [number, number]; /** how much of a sheet's length and width can't be used */ waste?: number; minPiece: number; minAngle: number; sharpJoint: number }
export const DEFAULT_CHECK: CheckOptions = { flatTol: 1 / 32, sheet: [6, 4], minPiece: 0.5, minAngle: 15, sharpJoint: 30 }

/** Everything about the mesh that would be hard or impossible in glass. */
export function checkMesh(m: Mesh, o: CheckOptions = DEFAULT_CHECK): MeshIssue[] {
  const out: MeshIssue[] = []
  const hits = faceClashes(m)
  if (hits.crossing.length) out.push({ kind: 'crossing', severity: 'error', text: `${hits.crossing.length} faces cut through each other. Join the shapes into one, or move them apart.`, faces: hits.crossing })
  if (hits.doubled.length) out.push({ kind: 'doubled', severity: 'error', text: `${hits.doubled.length} faces lie on top of each other, which would be two layers of glass. Join the shapes into one.`, faces: hits.doubled })
  const E = edges(m)
  const non = [...E.entries()].filter(([, e]) => e.faces.length > 2).map(([k]) => k)
  if (non.length) out.push({ kind: 'nonmanifold', severity: 'error', text: `${non.length} edge${non.length > 1 ? 's are' : ' is'} shared by more than two faces.`, edges: non })
  const flipped: EdgeKey[] = []
  for (const [k, e] of E) {
    if (e.faces.length !== 2) continue
    const [f, g] = e.faces.map((i) => m.faces[i].loop)
    const dir = (l: number[]) => {
      const i = l.indexOf(e.a)
      return l[(i + 1) % l.length] === e.b ? 1 : -1
    }
    if (dir(f) === dir(g)) flipped.push(k)
  }
  if (flipped.length) out.push({ kind: 'flipped', severity: 'warn', text: 'Some faces point inward.', edges: flipped })
  const short = [...E.entries()].filter(([, e]) => vdist(m.verts[e.a], m.verts[e.b]) < 0.05).map(([k]) => k)
  if (short.length) out.push({ kind: 'tiny-edge', severity: 'warn', text: `${short.length} edge${short.length > 1 ? 's are' : ' is'} under 1/16". Merge those corners.`, edges: short })
  const bent: string[] = [], big: string[] = [], small: string[] = [], sliver: string[] = []
  for (const f of m.faces) {
    const ps = faceVerts(m, f)
    if (flatness(ps) > o.flatTol) bent.push(f.id)
    const [L, S] = faceBox(ps)
    const [SL, SS] = [Math.max(...o.sheet) - (o.waste ?? 0), Math.min(...o.sheet) - (o.waste ?? 0)]
    if (L > SL + 1e-6 || S > SS + 1e-6) big.push(f.id)
    if (S < o.minPiece) small.push(f.id)
    // corner angles
    const q = flatten2D(ps)
    for (let i = 0; i < q.length; i++) {
      const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length]
      const u = { x: a.x - b.x, y: a.y - b.y }, w = { x: c.x - b.x, y: c.y - b.y }
      const ang = (Math.acos(Math.max(-1, Math.min(1, (u.x * w.x + u.y * w.y) / (Math.hypot(u.x, u.y) * Math.hypot(w.x, w.y) || 1)))) * 180) / Math.PI
      if (ang < o.minAngle) {
        sliver.push(f.id)
        break
      }
    }
  }
  const plural = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`
  if (bent.length) out.push({ kind: 'bent', severity: 'error', text: `${plural(bent.length, 'face is', 'faces are')} not flat (more than ${fmtTol(o.flatTol)} off).`, faces: bent })
  if (big.length) out.push({ kind: 'big', severity: 'warn', text: `${plural(big.length, 'face is', 'faces are')} bigger than a ${o.sheet[0]}×${o.sheet[1]}" sheet${o.waste ? ' has room for' : ''}.`, faces: big })
  if (small.length) out.push({ kind: 'small', severity: 'warn', text: `${plural(small.length, 'face is', 'faces are')} narrower than ${o.minPiece}": hard to cut and foil.`, faces: small })
  if (sliver.length) out.push({ kind: 'sliver', severity: 'warn', text: `${plural(sliver.length, 'face has', 'faces have')} a corner sharper than ${o.minAngle}°, which tends to snap.`, faces: sliver })
  const sharp: EdgeKey[] = []
  for (const [k, e] of E) {
    if (e.faces.length !== 2) continue
    const [na, nb] = e.faces.map((i) => faceNormalOf(m, m.faces[i]))
    const between = (Math.acos(Math.max(-1, Math.min(1, vdot(na, nb)))) * 180) / Math.PI
    // the inside angle between the panels
    if (180 - between < o.sharpJoint) sharp.push(k)
  }
  if (sharp.length) out.push({ kind: 'sharp', severity: 'warn', text: `${plural(sharp.length, 'joint meets', 'joints meet')} at under ${o.sharpJoint}°: very hard to solder.`, edges: sharp })
  const open = [...E.entries()].filter(([, e]) => e.faces.length === 1).map(([k]) => k)
  if (open.length) out.push({ kind: 'open', severity: 'warn', text: `${plural(open.length, 'edge is', 'edges are')} open (a rim). Fine for a lampshade; finish them with came or a bead of solder.`, edges: open })
  return out
}

const fmtTol = (t: number) => (Math.abs(t - 1 / 32) < 1e-9 ? '1/32"' : `${Math.round(t * 1000) / 1000}"`)

/** Bounding box of the mesh. */
export function meshBounds(m: Mesh): { min: V3; max: V3; centre: V3; size: number } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity]
  for (const p of m.verts) for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k], p[k])), (max[k] = Math.max(max[k], p[k]))
  const centre: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  return { min, max, centre, size: vdist(min, max) }
}

/** A face in its own plane, as an object face (net = flat corners), for picking and drawing. */
export function faceAsObjectFace(m: Mesh, f: MeshFace): { name: string; net: Pt[]; xyz: V3[] } {
  const xyz = faceVerts(m, f)
  return { name: faceLabel(f), net: flatten2D(xyz), xyz }
}

export const unitNormal = (ps: V3[]) => vnorm(newell(ps))

/**
 * The angle between the two pieces of glass at an edge, measured inside the
 * object in degrees: 90 at a box's corner, 180 where they lie flat, more where
 * the corner turns inwards. What a jig is set to, and what the assembly sheet
 * says. Null where fewer than two pieces of glass meet.
 */
export const edgeAngle = (m: Mesh, key: EdgeKey): number | null => edgeCorner(m, key)?.angle ?? null

/**
 * An edge's angle with where it lies: `from` runs into the first piece, square
 * to the edge, and turning it towards `inside` by the angle reaches the second.
 * `reach` is how far the narrower piece goes from the edge.
 */
export function edgeCorner(m: Mesh, key: EdgeKey): { angle: number; from: V3; inside: V3; reach: number; faces: [number, number] } | null {
  const e = edges(m).get(key)
  const is = e?.faces.filter((i) => !m.faces[i].open) ?? []
  if (is.length !== 2) return null
  const fs = is.map((i) => m.faces[i])
  const side = (f: MeshFace) => {
    const n = newell(faceVerts(m, f))
    const i = f.loop.findIndex((v, k) => edgeKey(v, f.loop[(k + 1) % f.loop.length]) === key)
    const a = m.verts[f.loop[i]]
    const into = vnorm(vcross(n, vsub(m.verts[f.loop[(i + 1) % f.loop.length]], a)))
    return { n, into, reach: Math.max(...faceVerts(m, f).map((p) => vdot(vsub(p, a), into))) }
  }
  const A = side(fs[0]), B = side(fs[1])
  const between = (Math.acos(Math.max(-1, Math.min(1, vdot(A.n, B.n)))) * 180) / Math.PI
  // the second piece is behind the first at an outside corner
  const angle = Math.round((vdot(A.n, B.into) < 1e-9 ? 180 - between : 180 + between) * 10) / 10
  return { angle, from: A.into, inside: [-A.n[0], -A.n[1], -A.n[2]], reach: Math.min(A.reach, B.reach), faces: [is[0], is[1]] }
}
