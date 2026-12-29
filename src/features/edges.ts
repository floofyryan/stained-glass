/** Pushing and pulling an edge: the glass on both sides follows, and only what can no longer lie flat is divided. */
import { edgeEnds, edges, faceLabel, faceVerts, flatness, type EdgeKey } from '../mesh/mesh'
import { triangulate2D } from '../mesh/ops'
import { flatten2D, newell, vadd, vcross, vdist, vdot, vnorm, vscale, vsub } from '../mesh/v3'
import { pointInPolygon } from '../geometry/polygon'
import type { Mesh, MeshFace, V3 } from '../model/types'
import type { EdgeWay } from './types'

/** Glass bent by less than this is still taken as flat. */
const FLAT = 1e-4

const alongEdge = (m: Mesh, k: EdgeKey): V3 => {
  const [a, b] = edgeEnds(k)
  return vnorm(vsub(m.verts[b], m.verts[a]))
}

/** The direction an edge goes: away from both its faces, straight up, or level. */
export function edgeDir(m: Mesh, k: EdgeKey, way: EdgeWay, E = edges(m)): V3 {
  const u = alongEdge(m, k)
  const fs = (E.get(k)?.faces ?? []).map((i) => m.faces[i])
  const sum = fs.reduce<V3>((s, f) => vadd(s, newell(faceVerts(m, f))), [0, 0, 0])
  let out: V3
  if (fs.length === 1) {
    // a loose edge goes on the way its glass runs
    const f = fs[0], i = f.loop.findIndex((v, j) => edgeEnds(k).includes(v) && edgeEnds(k).includes(f.loop[(j + 1) % f.loop.length]))
    out = vcross(vnorm(vsub(m.verts[f.loop[(i + 1) % f.loop.length]], m.verts[f.loop[i]])), newell(faceVerts(m, f)))
  } else out = Math.hypot(...sum) > 1e-3 ? vnorm(sum) : fs.length ? newell(faceVerts(m, fs[0])) : [0, 1, 0]
  if (way === 'out' || Math.abs(u[1]) > 0.99) return out
  if (way === 'up') return [0, 1, 0]
  const flat: V3 = [out[0], 0, out[2]]
  return Math.hypot(...flat) > 1e-3 ? vnorm(flat) : vnorm(vcross(u, [0, 1, 0]))
}

/** Move edges by a distance. */
export function pullEdges(m: Mesh, keys: EdgeKey[], way: EdgeWay, d: number, key: string, slide = true): Mesh | { error: string } {
  const E = edges(m)
  const at = new Map<number, { u: V3; n: V3; k: EdgeKey }[]>()
  for (const k of keys) {
    const e = { u: alongEdge(m, k), n: edgeDir(m, k, way, E), k }
    for (const v of edgeEnds(k)) at.set(v, [...(at.get(v) ?? []), e])
  }
  const verts = [...m.verts]
  for (const [v, es] of at) {
    // where edges meet, the corner goes far enough for each of them
    let mv: V3 = vscale(es[0].n, d)
    if (es.length > 1) {
      mv = [0, 0, 0]
      for (let i = 0; i < 60; i++) for (const e of es) mv = vadd(mv, vscale(e.n, d - vdot(mv, e.n)))
      const l = Math.hypot(...mv)
      if (l > 4 * Math.abs(d)) mv = vscale(mv, (4 * Math.abs(d)) / l)
    } else {
      // slid along the edge so the glass across its end stays flat
      const ends = m.faces.filter((f) => f.loop.includes(v) && !E.get(es[0].k)!.faces.includes(m.faces.indexOf(f)))
      const ns = ends.map((f) => newell(faceVerts(m, f)))
      const g = ns[0] && vdot(es[0].u, ns[0])
      if (slide && g && ends.some((f) => f.loop.length > 3) && ns.every((n) => vdot(n, ns[0]) > 1 - 1e-6) && Math.abs(g) > 0.2) {
        const t = -vdot(mv, ns[0]) / g
        // but not so far that the edge itself all but goes
        const [a, b] = edgeEnds(es[0].k)
        if (Math.abs(t) < Math.min(3 * Math.abs(d), vdist(m.verts[a], m.verts[b]) / 4)) mv = vadd(mv, vscale(es[0].u, t))
      }
    }
    verts[v] = vadd(m.verts[v], mv)
  }
  const next: Mesh = { ...m, verts }
  const faces: MeshFace[] = []
  for (const f of m.faces) {
    const ps = faceVerts(next, f)
    if (!f.loop.some((v) => at.has(v)) || flatness(ps) <= FLAT) {
      faces.push(f)
      continue
    }
    divide(ps, f.loop.map((v) => at.has(v))).forEach((loop, i) => faces.push({ ...f, id: i ? `${key}.${f.id}.${i}` : f.id, loop: loop.map((j) => f.loop[j]) }))
  }
  // pushed so far that glass turns inside out
  const was = new Map(m.faces.map((f) => [f.id, f]))
  for (const f of faces) {
    const old = was.get(f.id)
    if (!old || !f.loop.some((v) => at.has(v))) continue
    if (new Set(f.loop.map((v) => verts[v].map((x) => Math.round(x * 1e5)).join())).size < 3) continue
    if (vdot(newell(faceVerts(next, f)), newell(faceVerts(m, old))) < 0) return { error: `That’s too far: ${faceLabel(old)} would fold over. Go less far.` }
  }
  return { ...next, faces }
}

/** A bent face as flat ones, as few as will do: one corner pulled out of line comes away on its own. */
function divide(ps: V3[], moved: boolean[]): number[][] {
  const n = ps.length
  const q = flatten2D(ps)
  const all = ps.map((_, i) => i)
  const only = all.filter((i) => moved[i])
  // it may be the corners that stayed that are out of line
  for (const i of [...only, ...all.filter((i) => !moved[i])]) {
    const a = (i + n - 1) % n, b = (i + 1) % n
    const rest = all.filter((j) => j !== i)
    if (rest.length < 3 || flatness(rest.map((j) => ps[j])) > FLAT) continue
    const tri = [q[a], q[i], q[b]]
    if (!pointInPolygon({ x: (q[a].x + q[i].x + q[b].x) / 3, y: (q[a].y + q[i].y + q[b].y) / 3 }, q) || rest.some((j) => j !== a && j !== b && pointInPolygon(q[j], tri))) continue
    return [rest, [a, i, b]]
  }
  return triangulate2D(q)
}
