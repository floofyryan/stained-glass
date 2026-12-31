/**
 * Modelling operators. Each is a pure function: a mesh and a selection in, a
 * new mesh and the selection to carry on with out. Faces keep their ids where
 * they survive (so their glass design follows them); new faces get new ids.
 */
import type { Mesh, MeshFace, Pt, V3 } from '../model/types'
import { cleanup, edgeEnds, edgeKey, edges, faceNormalOf, faceVerts, flatness, nextFaceId, orientOutward, vertexFaces, weld, type EdgeKey } from './mesh'
import { area3, flatten2D, newell, rotateAbout, vadd, vcross, vdist, vdot, vlen, vlerp, vmean, vnorm, vscale, vsub } from './v3'

export type Sel = { verts: number[]; edges: EdgeKey[]; faces: string[] }
export const noSel = (): Sel => ({ verts: [], edges: [], faces: [] })
export type OpResult = { mesh: Mesh; sel: Sel; note?: string }

const copy = (m: Mesh): Mesh => ({ verts: m.verts.map((p) => [...p] as V3), faces: m.faces.map((f) => ({ ...f, loop: [...f.loop] })), seams: [...(m.seams ?? [])], ...(m.bodies ? { bodies: m.bodies } : {}) })
const byId = (m: Mesh, ids: string[]) => {
  const s = new Set(ids)
  return m.faces.map((f, i) => (s.has(f.id) ? i : -1)).filter((i) => i >= 0)
}

// ---------------------------------------------------------------------------
// selection helpers

/** Faces whose corners are all selected. */
export function facesOfVerts(m: Mesh, verts: number[]): string[] {
  const s = new Set(verts)
  return m.faces.filter((f) => f.loop.every((v) => s.has(v))).map((f) => f.id)
}
/** Edges with both ends selected. */
export function edgesOfVerts(m: Mesh, verts: number[]): EdgeKey[] {
  const s = new Set(verts)
  return [...edges(m).keys()].filter((k) => edgeEnds(k).every((v) => s.has(v)))
}
export const vertsOfFaces = (m: Mesh, ids: string[]) => [...new Set(byId(m, ids).flatMap((i) => m.faces[i].loop))]
export const vertsOfEdges = (ks: EdgeKey[]) => [...new Set(ks.flatMap(edgeEnds))]

/** The selection made complete for a select mode (e.g. face mode: faces and their corners and edges). */
export function selFrom(m: Mesh, mode: 'vert' | 'edge' | 'face', s: Partial<Sel>): Sel {
  if (mode === 'face') {
    const faces = s.faces ?? []
    const verts = vertsOfFaces(m, faces)
    const fs = new Set(faces)
    const es = new Set<EdgeKey>()
    m.faces.forEach((f) => fs.has(f.id) && f.loop.forEach((a, j) => es.add(edgeKey(a, f.loop[(j + 1) % f.loop.length]))))
    return { verts, edges: [...es], faces }
  }
  if (mode === 'edge') {
    const es = s.edges ?? []
    const verts = vertsOfEdges(es)
    const set = new Set(es)
    const faces = m.faces.filter((f) => f.loop.every((a, j) => set.has(edgeKey(a, f.loop[(j + 1) % f.loop.length])))).map((f) => f.id)
    return { verts, edges: es, faces }
  }
  const verts = s.verts ?? []
  return { verts, edges: edgesOfVerts(m, verts), faces: facesOfVerts(m, verts) }
}

/** Everything joined to the given faces/verts. */
export function selectLinked(m: Mesh, verts: number[]): number[] {
  const vf = vertexFaces(m)
  const seen = new Set(verts)
  const q = [...verts]
  while (q.length) {
    const v = q.pop()!
    for (const fi of vf[v])
      for (const w of m.faces[fi].loop)
        if (!seen.has(w)) {
          seen.add(w)
          q.push(w)
        }
  }
  return [...seen]
}

/** Grow the selection by one ring of neighbours (shrink with grow=false). */
export function growVerts(m: Mesh, verts: number[], grow = true): number[] {
  const s = new Set(verts)
  const vf = vertexFaces(m)
  if (grow) {
    const out = new Set(verts)
    for (const v of verts) for (const fi of vf[v]) for (const w of m.faces[fi].loop) out.add(w)
    return [...out]
  }
  // shrink: keep vertices whose faces are all fully selected
  return verts.filter((v) => vf[v].every((fi) => m.faces[fi].loop.every((w) => s.has(w))))
}

/** Faces like the given ones: about the same area (within 5%). */
export function similarFaces(m: Mesh, ids: string[]): string[] {
  const areas = byId(m, ids).map((i) => area3(faceVerts(m, m.faces[i])))
  return m.faces.filter((f) => areas.some((a) => Math.abs(area3(faceVerts(m, f)) - a) <= a * 0.05 + 1e-6)).map((f) => f.id)
}

/** The other edge of a quad across from edge a–b, with its ends ordered so [0] is beside a. */
function opposite(f: MeshFace, a: number, b: number): [number, number] | null {
  if (f.loop.length !== 4) return null
  const l = f.loop
  const i = l.indexOf(a)
  const j = l.indexOf(b)
  if (i < 0 || j < 0) return null
  if (l[(i + 1) % 4] === b) return [l[(i + 3) % 4], l[(i + 2) % 4]]
  if (l[(j + 1) % 4] === a) return [l[(i + 1) % 4], l[(i + 2) % 4]]
  return null
}

/**
 * The ring of edges across a strip of quads, starting from one edge: each edge
 * with its ends ordered the same way (side A first), and the quads between them.
 */
export function edgeRing(m: Mesh, key: EdgeKey): { ring: [number, number][]; faces: number[]; closed: boolean } {
  const E = edges(m)
  const [a0, b0] = edgeEnds(key)
  const walk = (start: [number, number], fromFace: number | null) => {
    const ring: [number, number][] = []
    const faces: number[] = []
    let cur = start
    let prevFace = fromFace
    for (let guard = 0; guard < 10000; guard++) {
      const info = E.get(edgeKey(cur[0], cur[1]))
      if (!info) break
      const next = info.faces.find((fi) => fi !== prevFace)
      if (next === undefined) return { ring, faces, closed: false }
      const op = opposite(m.faces[next], cur[0], cur[1])
      if (!op) return { ring, faces, closed: false }
      faces.push(next)
      if (edgeKey(op[0], op[1]) === key) return { ring, faces, closed: true }
      ring.push(op)
      cur = op
      prevFace = next
    }
    return { ring, faces, closed: false }
  }
  const info = E.get(key)
  const fwd = walk([a0, b0], null)
  if (fwd.closed) return { ring: [[a0, b0], ...fwd.ring], faces: fwd.faces, closed: true }
  // open: go the other way from the start too
  const firstFace = fwd.faces[0] ?? null
  const back = info && info.faces.length > 1 ? walk([a0, b0], firstFace) : { ring: [], faces: [] as number[], closed: false }
  // if the forward walk stepped into face X first, the back walk must avoid X
  return { ring: [...back.ring.reverse(), [a0, b0], ...fwd.ring], faces: [...back.faces.reverse(), ...fwd.faces], closed: false }
}

/** An edge loop: through each 4-way corner straight on to the opposite edge. */
export function edgeLoop(m: Mesh, key: EdgeKey): EdgeKey[] {
  const E = edges(m)
  const vf = vertexFaces(m)
  const out = new Set<EdgeKey>([key])
  const step = (from: number, at: number) => {
    for (let guard = 0; guard < 10000; guard++) {
      const fs = vf[at]
      if (fs.length !== 4 || !fs.every((fi) => m.faces[fi].loop.length === 4)) return
      // the edge at `at` that shares no face with the edge we came along
      const came = E.get(edgeKey(from, at))!.faces
      const nbrs = new Set<number>()
      for (const fi of fs) for (const w of m.faces[fi].loop) if (w !== at && E.has(edgeKey(at, w))) nbrs.add(w)
      const next = [...nbrs].find((w) => w !== from && !E.get(edgeKey(at, w))!.faces.some((fi) => came.includes(fi)))
      if (next === undefined) return
      const k = edgeKey(at, next)
      if (out.has(k)) return
      out.add(k)
      from = at
      at = next
    }
  }
  const [a, b] = edgeEnds(key)
  step(a, b)
  step(b, a)
  return [...out]
}

// ---------------------------------------------------------------------------
// moving

/** Move vertices with a function (grab, rotate, scale). */
export function moveVerts(m: Mesh, verts: number[], fn: (p: V3, i: number) => V3): Mesh {
  const s = new Set(verts)
  return { ...m, verts: m.verts.map((p, i) => (s.has(i) ? fn(p, i) : p)) }
}

/** Where a flat face crosses the plane “axis = at”, as segments (an edge lying in the plane counts). */
export function crossSection(xyz: V3[], axis: 0 | 1 | 2, at: number): [V3, V3][] {
  const n = xyz.length
  const d = xyz.map((p) => (Math.abs(p[axis] - at) < 1e-6 ? 0 : p[axis] - at))
  if (d.every((x) => x === 0)) return []
  const out: [V3, V3][] = []
  const hits: V3[] = []
  xyz.forEach((a, i) => {
    const j = (i + 1) % n
    const b = xyz[j]
    if (!d[i] && !d[j]) out.push([a, b])
    else if (d[i] * d[j] < 0) hits.push(a.map((v, k) => v + ((b[k] - v) * d[i]) / (d[i] - d[j])) as V3)
    else if (!d[i] && d[(i + n - 1) % n] * d[j] < 0) hits.push(a)
  })
  if (hits.length < 2) return out
  // along the line they all lie on, inside and outside take turns
  const u = hits[1].map((v, k) => v - hits[0][k])
  hits.sort((p, q) => p.reduce((s, v, k) => s + (v - q[k]) * u[k], 0))
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i], hits[i + 1]])
  return out
}

/** The whole mesh made wider, taller or deeper: standing where it stood, about its middle. */
export function resizeMesh(m: Mesh, b: { min: V3; centre: V3 }, k: V3): OpResult {
  const at: V3 = [b.centre[0], b.min[1], b.centre[2]]
  return { mesh: { ...m, verts: m.verts.map((p) => [0, 1, 2].map((i) => at[i] + (p[i] - at[i]) * k[i]) as V3) }, sel: noSel() }
}

/** For X-mirror editing: the vertex across the mirror plane x = cx from each vertex (or -1). */
export function mirrorPartners(m: Mesh, cx: number, tol = 1e-4): number[] {
  const key = (p: V3) => `${Math.round(p[1] / tol)},${Math.round(p[2] / tol)}`
  const byYZ = new Map<string, number[]>()
  m.verts.forEach((p, i) => byYZ.set(key(p), [...(byYZ.get(key(p)) ?? []), i]))
  return m.verts.map((p, i) => {
    const want = 2 * cx - p[0]
    const hit = (byYZ.get(key(p)) ?? []).find((j) => Math.abs(m.verts[j][0] - want) < tol * 10)
    return hit === undefined || hit === i ? -1 : hit
  })
}

// ---------------------------------------------------------------------------
// extrude, inset

/** Area-weighted normal of a group of faces. */
export function regionNormal(m: Mesh, idx: number[]): V3 {
  let n: V3 = [0, 0, 0]
  for (const i of idx) {
    const ps = faceVerts(m, m.faces[i])
    n = vadd(n, vscale(newell(ps), area3(ps)))
  }
  return vnorm(n)
}

/** Extrude a region of faces: the faces are lifted by `offset`, with new side faces around the region's edge. */
export function extrudeFaces(m0: Mesh, ids: string[], offset: V3): OpResult {
  const m = copy(m0)
  const idx = byId(m, ids)
  if (!idx.length) return { mesh: m0, sel: noSel(), note: 'Select faces to extrude.' }
  const nid = nextFaceId(m)
  const inR = new Set(idx)
  const E = edges(m0)
  const dup = new Map<number, number>()
  const d = (v: number) => {
    let n = dup.get(v)
    if (n === undefined) {
      n = m.verts.length
      m.verts.push(vadd(m.verts[v], offset))
      dup.set(v, n)
    }
    return n
  }
  const sides: MeshFace[] = []
  for (const fi of idx) {
    const f = m0.faces[fi]
    f.loop.forEach((a, j) => {
      const b = f.loop[(j + 1) % f.loop.length]
      const users = E.get(edgeKey(a, b))!.faces.filter((g) => inR.has(g))
      if (users.length === 1) sides.push({ id: nid(), loop: [a, b, d(b), d(a)] })
    })
  }
  for (const fi of idx) m.faces[fi].loop = m.faces[fi].loop.map(d)
  m.faces.push(...sides)
  const out = cleanup(m).mesh
  return { mesh: out, sel: selFrom(out, 'face', { faces: ids }) }
}

/** Extrude open edges (a rim) into new faces, moved by `offset`. */
export function extrudeEdges(m0: Mesh, keys: EdgeKey[], offset: V3): OpResult {
  const m = copy(m0)
  const E = edges(m0)
  const nid = nextFaceId(m)
  const dup = new Map<number, number>()
  const d = (v: number) => {
    let n = dup.get(v)
    if (n === undefined) {
      n = m.verts.length
      m.verts.push(vadd(m.verts[v], offset))
      dup.set(v, n)
    }
    return n
  }
  const made: EdgeKey[] = []
  for (const k of keys) {
    const info = E.get(k)
    if (!info || info.faces.length !== 1) continue
    const f = m0.faces[info.faces[0]].loop
    const i = f.indexOf(info.a)
    const [a, b] = f[(i + 1) % f.length] === info.b ? [info.a, info.b] : [info.b, info.a]
    m.faces.push({ id: nid(), loop: [b, a, d(a), d(b)] })
    made.push(edgeKey(d(a), d(b)))
  }
  if (!made.length) return { mesh: m0, sel: noSel(), note: 'Only open edges (a rim) can be extruded. Select faces to extrude a solid part.' }
  return { mesh: m, sel: selFrom(m, 'edge', { edges: made }) }
}

/** Inset each face: a smaller copy inside it, joined to its edges by a border of new faces. */
export function insetFaces(m0: Mesh, ids: string[], t: number): OpResult {
  const m = copy(m0)
  const idx = byId(m, ids)
  if (!idx.length) return { mesh: m0, sel: noSel(), note: 'Select faces to inset.' }
  const nid = nextFaceId(m)
  for (const fi of idx) {
    const f = m.faces[fi]
    const ps = f.loop.map((i) => m0.verts[i])
    const n = newell(ps)
    const k = ps.length
    // keep the inset inside the face
    const minEdge = Math.min(...ps.map((p, i) => vdist(p, ps[(i + 1) % k])))
    const tt = Math.max(0, Math.min(t, minEdge * 0.45))
    const inner = ps.map((p, i) => {
      const e1 = vnorm(vsub(p, ps[(i + k - 1) % k]))
      const e2 = vnorm(vsub(ps[(i + 1) % k], p))
      const in1 = vnorm(vcross(n, e1))
      const in2 = vnorm(vcross(n, e2))
      const den = 1 + vdot(in1, in2)
      return vadd(p, vscale(vadd(in1, in2), den > 0.05 ? tt / den : tt))
    })
    const il = inner.map((p) => {
      m.verts.push(p)
      return m.verts.length - 1
    })
    const ol = f.loop
    for (let i = 0; i < k; i++) m.faces.push({ id: nid(), loop: [ol[i], ol[(i + 1) % k], il[(i + 1) % k], il[i]] })
    f.loop = il
  }
  return { mesh: m, sel: selFrom(m, 'face', { faces: ids }) }
}

// ---------------------------------------------------------------------------
// cutting

/** Cut a ring of quads across the middle (or into several strips); `t` slides a single cut. */
export function loopCut(m0: Mesh, key: EdgeKey, cuts = 1, t = 0.5): OpResult {
  const { ring, faces, closed } = edgeRing(m0, key)
  if (!faces.length) return { mesh: m0, sel: noSel(), note: 'Loop cut needs an edge between four-sided faces.' }
  const m = copy(m0)
  const nid = nextFaceId(m)
  const n = Math.max(1, Math.round(cuts))
  // new points along each ring edge, side A to side B
  const pts = ring.map(([u, v]) => {
    const row = [u]
    for (let k = 1; k <= n; k++) {
      m.verts.push(vlerp(m0.verts[u], m0.verts[v], n === 1 ? t : k / (n + 1)))
      row.push(m.verts.length - 1)
    }
    row.push(v)
    return row
  })
  const ringKeys = new Map(ring.map(([u, v], i) => [edgeKey(u, v), i]))
  const ringFaces = new Set(faces)
  const replaced = new Map<number, MeshFace[]>()
  faces.forEach((fi, j) => {
    const r1 = pts[j]
    const r2 = pts[closed ? (j + 1) % ring.length : j + 1]
    if (!r2) return
    const f = m0.faces[fi]
    const i1 = f.loop.indexOf(r1[0])
    const forward = f.loop[(i1 + 1) % 4] === r1[n + 1]
    const strips: MeshFace[] = []
    for (let k = 0; k <= n; k++) {
      const loop = [r1[k], r1[k + 1], r2[k + 1], r2[k]]
      strips.push({ id: k === 0 ? f.id : nid(), name: k === 0 ? f.name : undefined, loop: forward ? loop : loop.reverse() })
    }
    replaced.set(fi, strips)
  })
  const out: MeshFace[] = []
  m0.faces.forEach((f, fi) => {
    const r = replaced.get(fi)
    if (r) return out.push(...r)
    if (ringFaces.has(fi)) return out.push(f)
    // a face at the end of the ring that shares a cut edge gets the new points too
    const loop: number[] = []
    f.loop.forEach((a, j) => {
      const b = f.loop[(j + 1) % f.loop.length]
      loop.push(a)
      const ri = ringKeys.get(edgeKey(a, b))
      if (ri === undefined) return
      const row = pts[ri]
      const mid = row.slice(1, -1)
      loop.push(...(row[0] === a ? mid : [...mid].reverse()))
    })
    out.push({ ...f, loop })
  })
  m.faces = out
  const made: EdgeKey[] = []
  for (let j = 0; j < pts.length - (closed ? 0 : 1); j++) {
    const r1 = pts[j], r2 = pts[(j + 1) % pts.length]
    for (let k = 1; k <= n; k++) made.push(edgeKey(r1[k], r2[k]))
  }
  return { mesh: m, sel: selFrom(m, 'edge', { edges: made }) }
}

/** Put a new corner on an edge (at t from its smaller-numbered end), in every face that uses it. */
export function splitEdge(m0: Mesh, key: EdgeKey, t: number): { mesh: Mesh; vert: number } {
  const m = copy(m0)
  const [a, b] = edgeEnds(key)
  m.verts.push(vlerp(m.verts[a], m.verts[b], t))
  const v = m.verts.length - 1
  for (const f of m.faces) {
    const l = f.loop
    for (let j = 0; j < l.length; j++) {
      const p = l[j], q = l[(j + 1) % l.length]
      if (edgeKey(p, q) === key) {
        l.splice(j + 1, 0, v)
        break
      }
    }
  }
  return { mesh: m, vert: v }
}

/** Split a face in two along a straight cut between two of its corners. */
export function splitFace(m0: Mesh, faceId: string, va: number, vb: number): OpResult {
  const fi = m0.faces.findIndex((f) => f.id === faceId)
  const f = m0.faces[fi]
  if (!f) return { mesh: m0, sel: noSel() }
  const i = f.loop.indexOf(va), j = f.loop.indexOf(vb)
  const k = f.loop.length
  if (i < 0 || j < 0 || i === j || (i + 1) % k === j || (j + 1) % k === i) return { mesh: m0, sel: noSel(), note: 'Those corners are already joined by an edge.' }
  const part = (s: number, e: number) => {
    const out = [f.loop[s]]
    for (let x = s; x !== e; ) {
      x = (x + 1) % k
      out.push(f.loop[x])
    }
    return out
  }
  const p1 = part(i, j), p2 = part(j, i)
  const m = copy(m0)
  const nid = nextFaceId(m)
  const big = area3(p1.map((v) => m.verts[v])) >= area3(p2.map((v) => m.verts[v]))
  m.faces[fi] = { ...f, loop: big ? p1 : p2 }
  m.faces.push({ id: nid(), loop: big ? p2 : p1 })
  return { mesh: m, sel: selFrom(m, 'edge', { edges: [edgeKey(va, vb)] }) }
}

/** A point for the knife: a corner, or a place along an edge. */
export type KnifePoint = { vert: number } | { edge: EdgeKey; t: number }

/** Cut a face along a line between two knife points on its boundary. */
export function knifeCut(m0: Mesh, faceId: string, a: KnifePoint, b: KnifePoint): OpResult & { verts: [number, number] } {
  let m = m0
  const place = (p: KnifePoint) => {
    if ('vert' in p) return p.vert
    const r = splitEdge(m, p.edge, p.t)
    m = r.mesh
    return r.vert
  }
  // split the second edge first when both are on the same edge, so the first stays valid
  const va = place(a)
  const vb = 'edge' in b && 'edge' in a && b.edge === a.edge ? -1 : place(b)
  if (vb < 0) return { mesh: m0, sel: noSel(), verts: [-1, -1], note: 'Both points are on the same edge.' }
  const r = splitFace(m, faceId, va, vb)
  return { ...r, verts: [va, vb] }
}

// ---------------------------------------------------------------------------
// bevel

/** Cut off corners: each vertex becomes a small face, `w` in along each of its edges. */
export function bevelVerts(m0: Mesh, verts: number[], w: number): OpResult {
  let m = copy(m0)
  const nid = nextFaceId(m)
  const made: string[] = []
  for (const v of verts) {
    const vf = vertexFaces(m)
    const fs = vf[v]
    if (fs.length < 2) continue
    const nbrs = new Set<number>()
    for (const fi of fs) {
      const l = m.faces[fi].loop
      const i = l.indexOf(v)
      nbrs.add(l[(i + l.length - 1) % l.length])
      nbrs.add(l[(i + 1) % l.length])
    }
    const minEdge = Math.min(...[...nbrs].map((n) => vdist(m.verts[n], m.verts[v])))
    const ww = Math.min(w, minEdge * 0.45)
    const pt = new Map<number, number>()
    for (const n of nbrs) {
      m.verts.push(vadd(m.verts[v], vscale(vnorm(vsub(m.verts[n], m.verts[v])), ww)))
      pt.set(n, m.verts.length - 1)
    }
    const next = new Map<number, number>()
    for (const fi of fs) {
      const l = m.faces[fi].loop
      const i = l.indexOf(v)
      const prev = l[(i + l.length - 1) % l.length], nxt = l[(i + 1) % l.length]
      l.splice(i, 1, pt.get(prev)!, pt.get(nxt)!)
      next.set(pt.get(nxt)!, pt.get(prev)!)
    }
    // the cap runs each face's new edge the other way
    const starts = [...next.keys()].filter((k) => ![...next.values()].includes(k))
    let cur = starts[0] ?? [...next.keys()][0]
    const cap: number[] = []
    for (let g = 0; g < 64 && cur !== undefined && !cap.includes(cur); g++) {
      cap.push(cur)
      cur = next.get(cur)!
    }
    if (cap.length >= 3) {
      const id = nid()
      m.faces.push({ id, loop: cap })
      made.push(id)
    }
  }
  m = cleanup(m).mesh
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }) }
}

/**
 * Bevel edges: each edge becomes a narrow face, `w` in along the edges at its
 * ends. Works for edges between two faces whose ends join three faces (box
 * corners); others are skipped and counted.
 */
export function bevelEdges(m0: Mesh, keys: EdgeKey[], w: number): OpResult {
  let m = copy(m0)
  const nid = nextFaceId(m)
  const made: string[] = []
  let skipped = 0
  const used = new Set<number>()
  for (const key of keys) {
    const E = edges(m)
    const info = E.get(key)
    const vf = vertexFaces(m)
    const [a, b] = edgeEnds(key)
    if (!info || info.faces.length !== 2 || vf[a].length !== 3 || vf[b].length !== 3 || used.has(a) || used.has(b)) {
      skipped++
      continue
    }
    const [F1, F2] = info.faces
    const ends = [a, b].map((x) => {
      const y = x === a ? b : a
      const other = (fi: number) => {
        const l = m.faces[fi].loop
        const i = l.indexOf(x)
        const p = l[(i + l.length - 1) % l.length], n = l[(i + 1) % l.length]
        return p === y ? n : p
      }
      const c1 = other(F1), c2 = other(F2)
      const F3 = vf[x].find((fi) => fi !== F1 && fi !== F2)!
      const lim = Math.min(vdist(m.verts[x], m.verts[c1]), vdist(m.verts[x], m.verts[c2])) * 0.45
      const ww = Math.min(w, lim)
      m.verts.push(vadd(m.verts[x], vscale(vnorm(vsub(m.verts[c1], m.verts[x])), ww)))
      const x1 = m.verts.length - 1
      m.verts.push(vadd(m.verts[x], vscale(vnorm(vsub(m.verts[c2], m.verts[x])), ww)))
      const x2 = m.verts.length - 1
      return { x, c1, x1, x2, F3 }
    })
    for (const { x, c1, x1, x2, F3 } of ends) {
      const swap = (fi: number, nv: number) => {
        const l = m.faces[fi].loop
        l[l.indexOf(x)] = nv
      }
      swap(F1, x1)
      swap(F2, x2)
      const l = m.faces[F3].loop
      const i = l.indexOf(x)
      const prev = l[(i + l.length - 1) % l.length]
      l.splice(i, 1, ...(prev === c1 ? [x1, x2] : [x2, x1]))
    }
    // the bevel face runs F1's new edge the other way
    const l1 = m.faces[F1].loop
    const A1 = ends[0].x1, B1 = ends[1].x1, A2 = ends[0].x2, B2 = ends[1].x2
    const ia = l1.indexOf(A1)
    const aToB = l1[(ia + 1) % l1.length] === B1
    const id = nid()
    m.faces.push({ id, loop: aToB ? [B1, A1, A2, B2] : [A1, B1, B2, A2] })
    made.push(id)
    used.add(a)
    used.add(b)
  }
  m = cleanup(m).mesh
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }), note: skipped ? `${skipped} edge${skipped > 1 ? 's' : ''} skipped: bevel works on edges whose ends join three faces, one edge per corner at a time.` : undefined }
}

// ---------------------------------------------------------------------------
// subdivide, triangulate

/** Split faces into smaller flat faces (quads into four, others into quads round a middle point). */
export function subdivideFaces(m0: Mesh, ids: string[]): OpResult {
  const m = copy(m0)
  const idx = byId(m, ids)
  if (!idx.length) return { mesh: m0, sel: noSel(), note: 'Select faces to subdivide.' }
  const nid = nextFaceId(m)
  const mids = new Map<EdgeKey, number>()
  const midOf = (a: number, b: number) => {
    const k = edgeKey(a, b)
    let v = mids.get(k)
    if (v === undefined) {
      m.verts.push(vlerp(m.verts[a], m.verts[b], 0.5))
      v = m.verts.length - 1
      mids.set(k, v)
    }
    return v
  }
  const sel = new Set(idx)
  const made: string[] = []
  const out: MeshFace[] = []
  // make every midpoint first, so neighbours can take them
  for (const fi of idx) m0.faces[fi].loop.forEach((a, j, l) => midOf(a, l[(j + 1) % l.length]))
  m0.faces.forEach((f, fi) => {
    const l = f.loop
    const k = l.length
    if (!sel.has(fi)) {
      const loop: number[] = []
      l.forEach((a, j) => {
        loop.push(a)
        const mv = mids.get(edgeKey(a, l[(j + 1) % k]))
        if (mv !== undefined) loop.push(mv)
      })
      return out.push({ ...f, loop })
    }
    const ms = l.map((a, j) => midOf(a, l[(j + 1) % k]))
    if (k === 3) {
      const tris = [
        [l[0], ms[0], ms[2]],
        [l[1], ms[1], ms[0]],
        [l[2], ms[2], ms[1]],
        [ms[0], ms[1], ms[2]],
      ]
      tris.forEach((loop, i) => {
        const id = i === 0 ? f.id : nid()
        out.push({ id, name: i === 0 ? f.name : undefined, loop })
        made.push(id)
      })
      return
    }
    m.verts.push(vmean(l.map((v) => m.verts[v])))
    const c = m.verts.length - 1
    for (let i = 0; i < k; i++) {
      const id = i === 0 ? f.id : nid()
      out.push({ id, name: i === 0 ? f.name : undefined, loop: [l[i], ms[i], c, ms[(i + k - 1) % k]] })
      made.push(id)
    }
  })
  m.faces = out
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }) }
}

/** Ear-clipping triangulation of a simple polygon (indices into pts). */
export function triangulate2D(pts: Pt[]): [number, number, number][] {
  const idx = pts.map((_, i) => i)
  let area = 0
  for (let i = 0; i < pts.length; i++) area += pts[i].x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * pts[i].y
  if (area < 0) idx.reverse()
  const out: [number, number, number][] = []
  const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const inside = (p: Pt, a: Pt, b: Pt, c: Pt) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12
  let guard = 0
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length]
      if (cross(pts[a], pts[b], pts[c]) <= 1e-12) continue
      if (idx.some((j) => j !== a && j !== b && j !== c && inside(pts[j], pts[a], pts[b], pts[c]))) continue
      out.push(area < 0 ? [c, b, a] : [a, b, c])
      idx.splice(i, 1)
      cut = true
      break
    }
    if (!cut) idx.splice(0, 1)
  }
  if (idx.length === 3) out.push(area < 0 ? [idx[2], idx[1], idx[0]] : [idx[0], idx[1], idx[2]])
  return out
}

/** Split faces into triangles, which are always flat. */
export function triangulateFaces(m0: Mesh, ids: string[]): OpResult {
  const m = copy(m0)
  const idx = new Set(byId(m, ids))
  const nid = nextFaceId(m)
  const out: MeshFace[] = []
  const made: string[] = []
  m.faces.forEach((f, fi) => {
    if (!idx.has(fi) || f.loop.length <= 3) {
      out.push(f)
      if (idx.has(fi)) made.push(f.id)
      return
    }
    const tris = triangulate2D(flatten2D(faceVerts(m, f)))
    tris.forEach((t, i) => {
      const id = i === 0 ? f.id : nid()
      out.push({ id, name: i === 0 ? f.name : undefined, loop: t.map((k) => f.loop[k]) })
      made.push(id)
    })
  })
  m.faces = out
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }) }
}

// ---------------------------------------------------------------------------
// merge, dissolve, fill, bridge, delete

/** Merge vertices into one point: their middle, or a given point. */
export function mergeVerts(m0: Mesh, verts: number[], at?: V3): OpResult {
  if (verts.length < 2) return { mesh: m0, sel: noSel(), note: 'Select two or more corners to merge.' }
  const p = at ?? vmean(verts.map((v) => m0.verts[v]))
  const keep = verts[0]
  const s = new Set(verts)
  const m = copy(m0)
  m.verts[keep] = p
  m.faces = m.faces.map((f) => ({ ...f, loop: f.loop.map((v) => (s.has(v) ? keep : v)) }))
  const r = cleanup(m)
  return { mesh: r.mesh, sel: selFrom(r.mesh, 'vert', { verts: [r.remap[keep]] }) }
}

/** Merge corners closer than `dist` (all corners, or the given ones). */
export function mergeByDistance(m0: Mesh, dist: number, verts?: number[]): OpResult {
  const cand = verts ?? m0.verts.map((_, i) => i)
  const remap = m0.verts.map((_, i) => i)
  let merged = 0
  for (let i = 0; i < cand.length; i++)
    for (let j = i + 1; j < cand.length; j++) {
      const a = cand[i], b = cand[j]
      if (remap[b] !== b || remap[a] !== a) continue
      if (vdist(m0.verts[a], m0.verts[b]) <= dist) {
        remap[b] = a
        merged++
      }
    }
  const r = cleanup({ ...m0, faces: m0.faces.map((f) => ({ ...f, loop: f.loop.map((v) => remap[v]) })) })
  return { mesh: r.mesh, sel: noSel(), note: `Merged ${merged} corner${merged === 1 ? '' : 's'}.` }
}

/** Remove back-and-forth spikes (… a b a …) left by joining faces along more than one edge. */
function despike(loop: number[]): number[] {
  let l = [...loop]
  let changed = true
  while (changed && l.length > 2) {
    changed = false
    for (let i = 0; i < l.length; i++) {
      const p = l[(i + l.length - 1) % l.length], n = l[(i + 1) % l.length]
      if (p === n) {
        // drop the spike tip and one copy of its base
        const drop = new Set([i, (i + 1) % l.length])
        l = l.filter((_, k) => !drop.has(k))
        changed = true
        break
      }
    }
  }
  return l
}

/** Join the two faces either side of an edge into one face. */
export function dissolveEdge(m0: Mesh, key: EdgeKey): Mesh | null {
  const info = edges(m0).get(key)
  if (!info || info.faces.length !== 2) return null
  const [fi, gi] = info.faces
  const f = m0.faces[fi].loop, g = m0.faces[gi].loop
  const rot = (l: number[], start: number) => [...l.slice(start), ...l.slice(0, start)]
  // f runs a→b (or b→a); turn it to start just after the edge and end on its first end
  const ia = f.indexOf(info.a)
  const [x, y] = f[(ia + 1) % f.length] === info.b ? [info.a, info.b] : [info.b, info.a]
  const fr = rot(f, f.indexOf(y)) // y … x
  const gr = rot(g, g.indexOf(x)) // x … y
  const loop = despike([...fr, ...gr.slice(1, -1)])
  const keepF = area3(f.map((v) => m0.verts[v])) >= area3(g.map((v) => m0.verts[v]))
  const base = keepF ? m0.faces[fi] : m0.faces[gi]
  const faces = m0.faces.filter((_, i) => i !== fi && i !== gi)
  faces.push({ ...base, loop })
  return cleanup({ ...m0, faces }).mesh
}

/** Join neighbouring selected faces into one face per connected group. */
export function dissolveFaces(m0: Mesh, ids: string[]): OpResult {
  let m = m0
  let keep = new Set(ids)
  for (let guard = 0; guard < 1000; guard++) {
    const E = edges(m)
    const inner = [...E.entries()].find(([, e]) => e.faces.length === 2 && e.faces.every((fi) => keep.has(m.faces[fi].id)))
    if (!inner) break
    const next = dissolveEdge(m, inner[0])
    if (!next) break
    m = next
    keep = new Set(m.faces.map((f) => f.id).filter((id) => keep.has(id)))
  }
  return { mesh: m, sel: selFrom(m, 'face', { faces: [...keep] }) }
}

/** Dissolve edges: join the faces either side of each one. */
export function dissolveEdges(m0: Mesh, keys: EdgeKey[]): OpResult {
  let m = m0
  // edge keys change as vertices are dropped, so find them again by position
  const at = keys.map((k) => edgeEnds(k).map((v) => m0.verts[v]))
  const find = (mm: Mesh, [p, q]: V3[]) => {
    const a = mm.verts.findIndex((v) => vdist(v, p) < 1e-9), b = mm.verts.findIndex((v) => vdist(v, q) < 1e-9)
    return a >= 0 && b >= 0 ? edgeKey(a, b) : null
  }
  let done = 0
  for (const e of at) {
    const k = find(m, e)
    const next = k && dissolveEdge(m, k)
    if (next) {
      m = next
      done++
    }
  }
  return { mesh: m, sel: noSel(), note: done < keys.length ? 'Open edges can’t be dissolved; they were left.' : undefined }
}

/** Remove corners that only sit along a straight edge (or join the faces round a corner into one). */
export function dissolveVerts(m0: Mesh, verts: number[]): OpResult {
  let m = copy(m0)
  for (const v of verts) {
    const vf = vertexFaces(m)[v]
    if (!vf.length) continue
    const nbr = new Set<number>()
    for (const fi of vf) {
      const l = m.faces[fi].loop
      const i = l.indexOf(v)
      nbr.add(l[(i + 1) % l.length])
      nbr.add(l[(i + l.length - 1) % l.length])
    }
    if (nbr.size === 2) {
      // a corner part-way along an edge: drop it from its faces
      m = { ...m, faces: m.faces.map((f) => (f.loop.includes(v) && f.loop.length > 3 ? { ...f, loop: f.loop.filter((x) => x !== v) } : f)) }
      continue
    }
    // join the faces round it into one, then drop it
    const r = dissolveFaces(m, vf.map((fi) => m.faces[fi].id))
    m = { ...r.mesh, faces: r.mesh.faces.map((f) => (f.loop.includes(v) && f.loop.length > 3 ? { ...f, loop: f.loop.filter((x) => x !== v) } : f)) }
  }
  return { mesh: cleanup(m).mesh, sel: noSel() }
}

/** Fill a hole: a new face across a ring of open edges among the selected corners. */
export function fillHole(m0: Mesh, verts: number[]): OpResult {
  const s = new Set(verts)
  const E = edges(m0)
  const next = new Map<number, number>()
  for (const e of E.values()) {
    if (e.faces.length !== 1 || !s.has(e.a) || !s.has(e.b)) continue
    const l = m0.faces[e.faces[0]].loop
    const i = l.indexOf(e.a)
    const [a, b] = l[(i + 1) % l.length] === e.b ? [e.a, e.b] : [e.b, e.a]
    // the new face runs this edge b → a
    next.set(b, a)
  }
  const start = [...next.keys()][0]
  if (start === undefined) return { mesh: m0, sel: noSel(), note: 'Select the corners round an open hole to fill it.' }
  const loop: number[] = []
  let cur: number | undefined = start
  while (cur !== undefined && !loop.includes(cur)) {
    loop.push(cur)
    cur = next.get(cur)
  }
  if (cur !== start || loop.length < 3) return { mesh: m0, sel: noSel(), note: 'Those open edges don’t go all the way round a hole.' }
  const m = copy(m0)
  const id = nextFaceId(m)()
  m.faces.push({ id, loop })
  const ps = loop.map((v) => m.verts[v])
  return { mesh: m, sel: selFrom(m, 'face', { faces: [id] }), note: flatness(ps) > 1 / 32 ? 'The new face isn’t flat. Flatten it or split it into triangles.' : undefined }
}

/** Chains of open edges among the given ones, each in the direction its face runs it. */
function openLoops(m: Mesh, keys: EdgeKey[]): number[][] {
  const E = edges(m)
  const next = new Map<number, number>()
  for (const k of keys) {
    const e = E.get(k)
    if (!e || e.faces.length !== 1) continue
    const l = m.faces[e.faces[0]].loop
    const i = l.indexOf(e.a)
    const [a, b] = l[(i + 1) % l.length] === e.b ? [e.a, e.b] : [e.b, e.a]
    next.set(a, b)
  }
  const loops: number[][] = []
  const used = new Set<number>()
  for (const s of next.keys()) {
    if (used.has(s)) continue
    const loop: number[] = []
    let c: number | undefined = s
    while (c !== undefined && !used.has(c)) {
      used.add(c)
      loop.push(c)
      c = next.get(c)
    }
    loops.push(loop)
  }
  return loops
}

/** Join two open rings with a band of four-sided faces (they need the same number of corners). */
export function bridgeLoops(m0: Mesh, keys: EdgeKey[]): OpResult {
  const loops = openLoops(m0, keys)
  if (loops.length !== 2) return { mesh: m0, sel: noSel(), note: 'Select two open rings of edges to bridge.' }
  const [A, B] = loops
  if (A.length !== B.length) return { mesh: m0, sel: noSel(), note: `The rings have ${A.length} and ${B.length} corners; they need the same number.` }
  const n = A.length
  let best = 0, bestD = Infinity
  for (let s = 0; s < n; s++) {
    let d = 0
    for (let i = 0; i < n; i++) d += vdist(m0.verts[A[i]], m0.verts[B[(((s - i) % n) + n) % n]])
    if (d < bestD) (bestD = d), (best = s)
  }
  const m = copy(m0)
  const nid = nextFaceId(m)
  const made: string[] = []
  const b = (k: number) => B[(((k % n) + n) % n)]
  for (let i = 0; i < n; i++) {
    const id = nid()
    m.faces.push({ id, loop: [A[(i + 1) % n], A[i], b(best - i), b(best - i - 1)] })
    made.push(id)
  }
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }) }
}

/** Delete: corners (and their faces), edges (and their faces), or faces only. */
export function deleteSel(m0: Mesh, mode: 'vert' | 'edge' | 'face', sel: Sel): OpResult {
  let faces: MeshFace[]
  if (mode === 'vert') {
    const s = new Set(sel.verts)
    faces = m0.faces.filter((f) => !f.loop.some((v) => s.has(v)))
  } else if (mode === 'edge') {
    const s = new Set(sel.edges)
    faces = m0.faces.filter((f) => !f.loop.some((a, j) => s.has(edgeKey(a, f.loop[(j + 1) % f.loop.length]))))
  } else {
    const s = new Set(sel.faces)
    faces = m0.faces.filter((f) => !s.has(f.id))
  }
  return { mesh: cleanup({ ...m0, faces }).mesh, sel: noSel() }
}

/** Copy faces (with their own corners), for moving away. */
export function duplicateFaces(m0: Mesh, ids: string[]): OpResult {
  const m = copy(m0)
  const nid = nextFaceId(m)
  const map = new Map<number, number>()
  const made: string[] = []
  for (const fi of byId(m0, ids)) {
    const loop = m0.faces[fi].loop.map((v) => {
      if (!map.has(v)) {
        m.verts.push([...m0.verts[v]] as V3)
        map.set(v, m.verts.length - 1)
      }
      return map.get(v)!
    })
    const id = nid()
    m.faces.push({ id, loop })
    made.push(id)
  }
  return { mesh: m, sel: selFrom(m, 'face', { faces: made }) }
}

export function flipFaces(m0: Mesh, ids: string[]): OpResult {
  const s = new Set(ids)
  const mesh = { ...m0, faces: m0.faces.map((f) => (s.has(f.id) ? { ...f, loop: [...f.loop].reverse() } : f)) }
  return { mesh, sel: selFrom(mesh, 'face', { faces: ids }) }
}

/** Make every face point out. */
export function recalcNormals(m0: Mesh): OpResult {
  return { mesh: orientOutward(m0, { outward: true }), sel: noSel() }
}

/** Mark or clear seams: edges the pattern is always cut along. */
export function markSeams(m0: Mesh, keys: EdgeKey[], on: boolean): Mesh {
  const s = new Set(m0.seams ?? [])
  for (const k of keys) on ? s.add(k) : s.delete(k)
  return { ...m0, seams: [...s] }
}

// ---------------------------------------------------------------------------
// mirror, array

/** Mirror the whole mesh across a plane through `c` (axis 0 = x, 1 = y, 2 = z) and join it along the plane. */
export function mirrorMesh(m0: Mesh, axis: 0 | 1 | 2, c: number): OpResult {
  const n = m0.verts.length
  const nid = nextFaceId(m0)
  const verts = [...m0.verts, ...m0.verts.map((p) => p.map((x, k) => (k === axis ? 2 * c - x : x)) as V3)]
  const faces = [...m0.faces, ...m0.faces.map((f) => ({ id: nid(), name: f.name ? `${f.name} (mirror)` : undefined, loop: [...f.loop].reverse().map((v) => v + n) }))]
  let m = weld({ verts, faces, seams: m0.seams }, 1e-5)
  // a face lying on the mirror plane would be doubled; keep one
  const seen = new Set<string>()
  m = { ...m, faces: m.faces.filter((f) => {
    const k = [...f.loop].sort((a, b) => a - b).join(',')
    if (seen.has(k)) return false
    seen.add(k)
    return true
  }) }
  m = cleanup(m).mesh
  return { mesh: m, sel: noSel() }
}

/** Copies round the upright axis through `c` (count in all, including the original), joined where they touch. */
export function arrayRadial(m0: Mesh, count: number, c: V3): OpResult {
  const n = Math.max(2, Math.round(count))
  const nid = nextFaceId(m0)
  const verts: V3[] = [...m0.verts]
  const faces: MeshFace[] = [...m0.faces]
  for (let k = 1; k < n; k++) {
    const off = verts.length
    for (const p of m0.verts) verts.push(rotateAbout(p, c, [0, 1, 0], (2 * Math.PI * k) / n))
    for (const f of m0.faces) faces.push({ id: nid(), loop: f.loop.map((v) => v + off) })
  }
  const m = weld({ verts, faces, seams: m0.seams }, 1e-4)
  return { mesh: m, sel: noSel() }
}

/** Copies in a straight line, `step` apart. */
export function arrayLinear(m0: Mesh, count: number, step: V3): OpResult {
  const n = Math.max(2, Math.round(count))
  const nid = nextFaceId(m0)
  const verts: V3[] = [...m0.verts]
  const faces: MeshFace[] = [...m0.faces]
  for (let k = 1; k < n; k++) {
    const off = verts.length
    for (const p of m0.verts) verts.push(vadd(p, vscale(step, k)))
    for (const f of m0.faces) faces.push({ id: nid(), loop: f.loop.map((v) => v + off) })
  }
  return { mesh: weld({ verts, faces, seams: m0.seams }, 1e-4), sel: noSel() }
}

// ---------------------------------------------------------------------------
// flat glass

/** Move each face's corners onto its best plane, a few rounds, so neighbours settle together. */
export function flattenFaces(m0: Mesh, ids: string[], rounds = 30, pinned: number[] = []): OpResult {
  const idx = byId(m0, ids)
  const pin = new Set(pinned)
  let verts = m0.verts
  for (let r = 0; r < rounds; r++) {
    const acc = verts.map(() => ({ s: [0, 0, 0] as V3, n: 0 }))
    for (const fi of idx) {
      const l = m0.faces[fi].loop
      const ps = l.map((v) => verts[v])
      if (ps.length <= 3) continue
      const nrm = newell(ps)
      const c = vmean(ps)
      l.forEach((v, k) => {
        const d = vdot(vsub(ps[k], c), nrm)
        acc[v].s = vadd(acc[v].s, vsub(ps[k], vscale(nrm, d)))
        acc[v].n++
      })
    }
    verts = verts.map((p, i) => (acc[i].n && !pin.has(i) ? vscale(acc[i].s, 1 / acc[i].n) : p))
  }
  const mesh = { ...m0, verts }
  return { mesh, sel: selFrom(mesh, 'face', { faces: ids }) }
}

/**
 * Make every face flat while keeping the shape close: alternately project each
 * face onto its plane and average where faces disagree, pulling gently back to
 * the start. Reports the faces it couldn't get flat.
 */
export function planarize(m0: Mesh, opts: { tol?: number; rounds?: number; pinned?: number[] } = {}): OpResult & { bent: string[] } {
  const tol = opts.tol ?? 1 / 32
  const pin = new Set(opts.pinned ?? [])
  let verts = m0.verts
  const start = m0.verts
  const rounds = opts.rounds ?? 400
  for (let r = 0; r < rounds; r++) {
    const acc = verts.map(() => ({ s: [0, 0, 0] as V3, n: 0 }))
    let worst = 0
    for (const f of m0.faces) {
      const ps = f.loop.map((v) => verts[v])
      if (ps.length <= 3) {
        f.loop.forEach((v, k) => {
          acc[v].s = vadd(acc[v].s, ps[k])
          acc[v].n++
        })
        continue
      }
      const nrm = newell(ps)
      const c = vmean(ps)
      f.loop.forEach((v, k) => {
        const d = vdot(vsub(ps[k], c), nrm)
        worst = Math.max(worst, Math.abs(d))
        acc[v].s = vadd(acc[v].s, vsub(ps[k], vscale(nrm, d)))
        acc[v].n++
      })
    }
    if (worst <= tol * 0.25) break
    verts = verts.map((p, i) => {
      if (pin.has(i) || !acc[i].n) return p
      const avg = vscale(acc[i].s, 1 / acc[i].n)
      // a light pull back towards where it started keeps the shape from drifting
      return vlerp(avg, start[i], 0.002)
    })
  }
  const mesh = { ...m0, verts }
  const bent = mesh.faces.filter((f) => flatness(faceVerts(mesh, f)) > tol).map((f) => f.id)
  return { mesh, sel: selFrom(mesh, 'face', { faces: bent }), bent, note: bent.length ? `${bent.length} face${bent.length > 1 ? 's' : ''} couldn’t be made flat; split ${bent.length > 1 ? 'them' : 'it'} into triangles.` : 'Every face is flat.' }
}

/** Largest distance any vertex moved between two versions (same vertex count). */
export function maxShift(a: Mesh, b: Mesh): number {
  return Math.max(0, ...a.verts.map((p, i) => (b.verts[i] ? vdist(p, b.verts[i]) : 0)))
}

export { vlen, faceNormalOf }
