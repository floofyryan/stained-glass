/** Finding faces, edges and solids again after something earlier has changed. */
import type { Mesh, MeshFace, V3 } from '../model/types'
import { cleanup, edgeEnds, edgeKey, edges, faceLabel, faceVerts, type EdgeKey } from '../mesh/mesh'
import { newell, vadd, vdist, vdot, vmean, vsub } from '../mesh/v3'
import { pointInPolygon } from '../geometry/polygon'
import { axesOf, to2 } from './frame'
import type { EdgeRef, FaceRef } from './types'

export const refFace = (m: Mesh, f: MeshFace): FaceRef => {
  const ps = faceVerts(m, f)
  return { id: f.id, at: vmean(ps), n: newell(ps) }
}

/** The face a step means: the one with its name, or the one now lying where it was. */
export function findFace(m: Mesh, r: FaceRef): MeshFace | null {
  const named = m.faces.find((f) => f.id === r.id)
  if (named) return named
  const there = m.faces.find((f) => {
      const ps = faceVerts(m, f), n = newell(ps)
      if (vdot(n, r.n) < 1 - 1e-4 || Math.abs(vdot(vsub(r.at, ps[0]), n)) > 0.01) return false
      const fr = { o: ps[0], n, ...axesOf(n) }
      return pointInPolygon(to2(fr, r.at), ps.map((p) => to2(fr, p)))
    })
  if (there) return there
  // or, now that things have moved, the nearest piece of the same face, facing the same way
  const like = m.faces.filter((f) => stem(f.id) === stem(r.id) && vdot(newell(faceVerts(m, f)), r.n) > 1 - 1e-4)
  const far = (f: MeshFace) => vdist(vmean(faceVerts(m, f)), r.at)
  return like.sort((x, y) => far(x) - far(y))[0] ?? null
}
/** A face's name without the number it got when it was cut in pieces. */
const stem = (id: string) => id.split('~')[0]
export const goneFace = (r: FaceRef, m?: Mesh) => ({ error: `The face this was made on (${faceLabel(m?.faces.find((f) => f.id === r.id) ?? { id: r.id, loop: [] })}) is gone. Pick another, or delete this step.` })

export const refEdge = (m: Mesh, k: EdgeKey): EdgeRef => {
  const [a, b] = edgeEnds(k)
  const on = edges(m).get(k)?.faces ?? []
  return { a: m.verts[a], b: m.verts[b], ...(on.length === 2 ? { by: [m.faces[on[0]].id, m.faces[on[1]].id] as [string, string] } : {}) }
}
/**
 * The edge a step means: the one between the same two faces, wherever it is
 * now, or the one where it was. One that got longer or shorter along the same
 * line still counts.
 */
export function findEdge(m: Mesh, r: EdgeRef): EdgeKey | null {
  return between(m, r, (id) => id) ?? whereItWas(m, r) ?? between(m, r, stem)
}
function between(m: Mesh, r: EdgeRef, name: (id: string) => string): EdgeKey | null {
  if (!r.by) return null
  const want = r.by.map(name).sort().join(' ')
  let best: EdgeKey | null = null
  let bd = Infinity
  for (const [k, e] of edges(m)) {
    if (e.faces.length !== 2 || e.faces.map((i) => name(m.faces[i].id)).sort().join(' ') !== want) continue
    const p = m.verts[e.a], q = m.verts[e.b]
    const d = Math.min(vdist(p, r.a) + vdist(q, r.b), vdist(p, r.b) + vdist(q, r.a))
    if (d < bd) [bd, best] = [d, k]
  }
  return best
}
function whereItWas(m: Mesh, r: EdgeRef): EdgeKey | null {
  let best: EdgeKey | null = null
  let bd = 0.5
  for (const [k, e] of edges(m)) {
    const p = m.verts[e.a], q = m.verts[e.b]
    const d = Math.min(vdist(p, r.a) + vdist(q, r.b), vdist(p, r.b) + vdist(q, r.a))
    if (d < 1e-3) return k
    const L = vdist(r.a, r.b)
    // on the same line, sharing ground
    const off = (x: V3) => Math.abs(vdist(x, p) + vdist(x, q) - vdist(p, q))
    if ((off(r.a) < 1e-4 || off(r.b) < 1e-4) && Math.abs(Math.abs(vdot(vsub(q, p), vsub(r.b, r.a))) / (vdist(p, q) * L) - 1) < 1e-6 && d / L < bd) (bd = d / L), (best = k)
  }
  return best
}

// ---- solids ---------------------------------------------------------------

/** The solid a face belongs to; '' is the first one, which needs no name. */
export const bodyId = (f: MeshFace) => f.body ?? ''
export const bodyIds = (m: Mesh) => [...new Set(m.faces.map(bodyId))]
export function bodyName(m: Mesh, id: string): string {
  const b = m.bodies?.find((x) => x.id === id)
  if (b) return b.name
  // the one it began with, wherever it comes in the list now
  if (!id) return 'Part 1'
  const i = bodyIds(m).indexOf(id)
  return `Part ${i < 0 ? 1 : i + 1}`
}
export const isHiddenBody = (m: Mesh, id: string) => !!m.bodies?.find((b) => b.id === id)?.hidden

export function takeBody(m: Mesh, id: string): Mesh {
  if (bodyIds(m).length === 1) return m
  return cleanup({ verts: m.verts, faces: m.faces.filter((f) => bodyId(f) === id), seams: m.seams }).mesh
}

/** Put a solid (back) into the model in place of the one with that name; null takes it out. */
export function putBody(m: Mesh, id: string, b: Mesh | null): Mesh {
  const rest = m.faces.filter((f) => bodyId(f) !== id)
  const off = m.verts.length
  const taken = new Set(rest.map((f) => f.id))
  const add = (b?.faces ?? []).map((f) => {
    let name = f.id
    if (taken.has(name)) {
      const stem = name.split('~')[0]
      let k = 2
      while (taken.has((name = `${stem}~${k}`))) k++
    }
    taken.add(name)
    const { body: _b, ...g } = f
    return { ...g, id: name, loop: f.loop.map((v) => v + off), ...(id ? { body: id } : {}) }
  })
  const seams = [...(m.seams ?? []), ...(b?.seams ?? []).map((k) => edgeKey(...(edgeEnds(k).map((v) => v + off) as [number, number])))]
  const out = cleanup({ ...m, verts: [...m.verts, ...(b?.verts ?? [])], faces: [...rest, ...add], seams }).mesh
  // seams of what was replaced went with its corners
  const E = edges(out)
  return { ...out, seams: (out.seams ?? []).filter((k) => E.has(k)), ...(out.bodies ? { bodies: out.bodies.filter((x) => bodyIds(out).includes(x.id)) } : {}) }
}

export function nameBody(m: Mesh, id: string, name?: string): Mesh {
  const have = m.bodies ?? []
  if (have.some((b) => b.id === id)) return m
  const used = new Set([...have.map((b) => b.name), ...bodyIds(m).filter((x) => x !== id && !have.some((b) => b.id === x)).map((x) => bodyName(m, x))])
  let k = bodyIds(m).length
  let n = name ?? `Part ${k}`
  while (used.has(n)) n = `${name ?? 'Part'} ${++k}`
  return { ...m, bodies: [...have, { id, name: n }] }
}

export const mapMesh = (m: Mesh, fn: (p: V3) => V3, flip = false): Mesh => ({ ...m, verts: m.verts.map(fn), ...(flip ? { faces: m.faces.map((f) => ({ ...f, loop: [...f.loop].reverse() })) } : {}) })
export const shiftMesh = (m: Mesh, d: V3) => mapMesh(m, (p) => vadd(p, d))
