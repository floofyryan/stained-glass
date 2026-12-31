/** Closed solids to add or take away: straight ones from flat areas, turned ones, lofts, wedges. */
import type { Frame, Mesh, MeshFace, Pt, V3 } from '../model/types'
import { cleanup, faceParts, weld } from '../mesh/mesh'
import { flatten2D, newell, vadd, vcross, vdist, vdot, vnorm, vscale, vsub } from '../mesh/v3'
import { splitHoles } from '../solid/splitHoles'
import { stitch } from '../solid/stitch'
import { triangulate2D } from '../mesh/ops'
import { to3 } from './frame'
import type { Region } from './regions'

const rev = <T,>(l: T[]) => [...l].reverse()

/**
 * Flat loops (all in one plane with normal n, the area on their left) pulled
 * from height a to height b along n. Loops that share an edge get no wall
 * between them.
 */
export function prism(verts: V3[], loops: { loop: number[]; id?: string }[], n: V3, a: number, b: number, key: string): Mesh {
  const lo = Math.min(a, b), hi = Math.max(a, b)
  const N = verts.length
  const all = [...verts.map((p) => vadd(p, vscale(n, lo))), ...verts.map((p) => vadd(p, vscale(n, hi)))]
  const dir = new Set(loops.flatMap(({ loop }) => loop.map((u, i) => `${u}>${loop[(i + 1) % loop.length]}`)))
  const faces: MeshFace[] = []
  // the end that moves is the one people mean: it is the cap
  const top = b >= a
  loops.forEach(({ loop, id }, i) => {
    const c = id ?? `${key}.cap${i || ''}`
    faces.push({ id: top ? c : `${key}.base${i || ''}`, loop: loop.map((v) => v + N) })
    faces.push({ id: top ? `${key}.base${i || ''}` : c, loop: rev(loop) })
  })
  let k = 0
  for (const { loop } of loops)
    loop.forEach((u, i) => {
      const w = loop[(i + 1) % loop.length]
      if (!dir.has(`${w}>${u}`)) faces.push({ id: `${key}.s${k++}`, loop: [u, w, w + N, u + N] })
    })
  return weld({ verts: all, faces }, 1e-7)
}

/** An area as loops without holes, in 3D. */
export function regionLoops(r: Region): { verts: V3[]; loops: number[][] } {
  const verts: V3[] = []
  const put = (ps: Pt[]) => ps.map((p) => verts.push(to3(r.frame, p)) - 1)
  const outer = put(r.outer), holes = r.holes.map(put)
  const loops = holes.length ? splitHoles(verts, outer, holes, r.frame.n, 'corners') : [outer]
  // a split can put a new corner on a neighbour's edge
  const m = stitch(weld({ verts, faces: loops.map((loop, i) => ({ id: `a${i}`, loop })) }, 1e-7))
  return { verts: m.verts, loops: m.faces.map((f) => f.loop) }
}

export function regionPrism(r: Region, a: number, b: number, key: string): Mesh {
  const { verts, loops } = regionLoops(r)
  return prism(verts, loops.map((loop) => ({ loop })), r.frame.n, a, b, key)
}

/** Bands between two rings of corners; four-sided where flat, triangles where not. */
function band(verts: V3[], A: number[], B: number[], id: () => string): MeshFace[] {
  const out: MeshFace[] = []
  const flat = (l: number[]) => {
    const ps = l.map((v) => verts[v]), n = newell(ps)
    return ps.every((p) => Math.abs(vdot(vsub(p, ps[0]), n)) < 1e-6)
  }
  if (A.length === B.length) {
    A.forEach((a, i) => {
      const j = (i + 1) % A.length
      const q = [a, A[j], B[j], B[i]]
      if (flat(q)) out.push({ id: id(), loop: q })
      // the shorter diagonal makes the better pieces
      else if (vdist(verts[a], verts[B[j]]) <= vdist(verts[A[j]], verts[B[i]])) out.push({ id: id(), loop: [a, A[j], B[j]] }, { id: id(), loop: [a, B[j], B[i]] })
      else out.push({ id: id(), loop: [a, A[j], B[i]] }, { id: id(), loop: [A[j], B[j], B[i]] })
    })
    return out
  }
  // walk both rings together, always taking the step that keeps the crossing line short
  let i = 0, j = 0
  while (i < A.length || j < B.length) {
    const a = A[i % A.length], b = B[j % B.length], a2 = A[(i + 1) % A.length], b2 = B[(j + 1) % B.length]
    if (j >= B.length || (i < A.length && vdist(verts[a2], verts[b]) <= vdist(verts[a], verts[b2]))) out.push({ id: id(), loop: [a, a2, b] }), i++
    else out.push({ id: id(), loop: [a, b2, b] }), j++
  }
  return out
}

/** A solid from one drawn area to another. */
export function loftSolid(a: Region, b: Region, key: string): Mesh | { error: string } {
  if (a.holes.length || b.holes.length) return { error: 'Loft works between plain areas, without holes.' }
  const pa = a.outer.map((p) => to3(a.frame, p))
  let pb = b.outer.map((p) => to3(b.frame, p))
  const mid = (ps: V3[]) => vscale(ps.reduce(vadd, [0, 0, 0] as V3), 1 / ps.length)
  const way = vsub(mid(pb), mid(pa))
  const na = newell(pa)
  if (Math.abs(vdot(way, na)) < 1e-3) return { error: 'The two areas are level with each other. Loft needs some distance between them.' }
  // both rings the same way round, seen along the loft
  const flip = vdot(way, na) < 0
  const A = flip ? rev(pa) : pa
  if (vdot(newell(pb), newell(A)) < 0) pb = rev(pb)
  // start each ring at the corners that lie most nearly opposite
  const ca = mid(A), cb = mid(pb)
  let best = 0, bd = Infinity
  pb.forEach((_, s) => {
    const n = Math.min(A.length, pb.length)
    let d = 0
    for (let k = 0; k < n; k++) d += vdist(vsub(A[Math.floor((k * A.length) / n)], ca), vsub(pb[(s + Math.floor((k * pb.length) / n)) % pb.length], cb))
    if (d < bd - 1e-9) (bd = d), (best = s)
  })
  pb = [...pb.slice(best), ...pb.slice(0, best)]
  const verts = [...A, ...pb]
  const ia = A.map((_, i) => i), ib = pb.map((_, i) => i + A.length)
  let k = 0
  const faces: MeshFace[] = [{ id: `${key}.base`, loop: rev(ia) }, { id: `${key}.cap`, loop: ib }, ...band(verts, ia, ib, () => `${key}.s${k++}`)]
  return { verts, faces }
}

/** A drawn area turned round an upright line on its own plane, as flat panels. */
export function revolveSolid(r: Region, axis: 'left' | 'right' | 'middle', sides: number, key: string): Mesh | { error: string } {
  if (r.holes.length) return { error: 'Revolve works on a plain area, without holes.' }
  let ps = r.outer
  const xs = ps.map((p) => p.x)
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const ax = axis === 'left' ? x0 : axis === 'right' ? x1 : (x0 + x1) / 2
  if (axis === 'middle') {
    // the right-hand half
    const half: Pt[] = []
    ps.forEach((p, i) => {
      const q = ps[(i + 1) % ps.length]
      if (p.x >= ax - 1e-9) half.push(p)
      if ((p.x - ax) * (q.x - ax) < -1e-15) half.push({ x: ax, y: p.y + ((q.y - p.y) * (ax - p.x)) / (q.x - p.x) })
    })
    ps = half
  }
  const n = Math.max(3, Math.min(64, Math.round(sides)))
  const { u, n: w } = r.frame
  const sgn = axis === 'right' ? -1 : 1
  const verts: V3[] = []
  const at = (p: Pt, k: number) => {
    const R = Math.abs(p.x - ax) < 1e-6 ? 0 : Math.abs(p.x - ax)
    const a = ((2 * k) / n) * Math.PI
    const base = to3(r.frame, { x: ax, y: p.y })
    verts.push(vadd(base, vadd(vscale(u, sgn * R * Math.cos(a)), vscale(w, R * Math.sin(a)))))
    return verts.length - 1
  }
  const rings = ps.map((p) => Array.from({ length: n }, (_, k) => at(p, k)))
  const faces: MeshFace[] = []
  let id = 0
  ps.forEach((p, i) => {
    const j = (i + 1) % ps.length
    if (Math.abs(p.x - ax) < 1e-6 && Math.abs(ps[j].x - ax) < 1e-6) return
    // a level line from the axis outwards sweeps one whole flat face
    const level = Math.abs(p.y - ps[j].y) < 1e-9 && (Math.abs(p.x - ax) < 1e-6 || Math.abs(ps[j].x - ax) < 1e-6)
    if (level) return void faces.push({ id: `${key}.r${id++}`, loop: Math.abs(p.x - ax) < 1e-6 ? rings[j] : rev(rings[i]) })
    for (let k = 0; k < n; k++) faces.push({ id: `${key}.r${id++}`, loop: [rings[i][k], rings[j][k], rings[j][(k + 1) % n], rings[i][(k + 1) % n]] })
  })
  const m = weld(cleanup({ verts, faces }).mesh, 1e-7)
  return outward(m)
}

/** Turn a closed mesh to face out, if it is inside out. */
export function outward(m: Mesh): Mesh {
  let v = 0
  for (const f of m.faces) {
    const p = f.loop.map((i) => m.verts[i])
    for (let k = 1; k < p.length - 1; k++) v += vdot(p[0], vcross(p[k], p[k + 1]))
  }
  return v < 0 ? { ...m, faces: m.faces.map((f) => ({ ...f, loop: rev(f.loop) })) } : m
}

/** A box big enough to hold everything on the far side of a plane. */
export function halfSpace(o: V3, n: V3, size: number, key: string): Mesh {
  const u = vnorm(vcross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), w = vcross(n, u)
  const S = size
  const c = [[-S, -S], [S, -S], [S, S], [-S, S]].map(([x, y]) => vadd(o, vadd(vscale(u, x), vscale(w, y))))
  // it reaches back from the plane, so its cap is the cut
  const m = prism(c, [{ loop: [0, 1, 2, 3] }], n, 0, S, key)
  return { ...m, faces: m.faces.map((f) => ({ ...f, id: f.id === `${key}.base` ? `${key}.cut` : f.id })) }
}

/** Close a mesh's rims with faces marked open: no glass, but the inside is known. */
export function closeRims(m: Mesh, key = 'rim'): Mesh | null {
  const dir = new Map<string, true>()
  for (const f of m.faces) f.loop.forEach((a, i) => dir.set(`${a}>${f.loop[(i + 1) % f.loop.length]}`, true))
  const next = new Map<number, number[]>()
  for (const e of dir.keys()) {
    const [a, b] = e.split('>').map(Number)
    if (!dir.has(`${b}>${a}`)) next.set(b, [...(next.get(b) ?? []), a])
  }
  if (!next.size) return m
  const faces: MeshFace[] = []
  const bodyOf = new Map<number, string | undefined>()
  for (const f of m.faces) for (const v of f.loop) bodyOf.set(v, f.body)
  const taken = new Set(m.faces.map((f) => f.id))
  let k = 0
  const id = () => {
    while (taken.has(`${key}.lid${k}`)) k++
    taken.add(`${key}.lid${k}`)
    return `${key}.lid${k}`
  }
  while (next.size) {
    const start = next.keys().next().value!
    const loop: number[] = []
    let c = start
    do {
      loop.push(c)
      const o = next.get(c)
      if (!o?.length) return null
      const d = o.pop()!
      if (!o.length) next.delete(c)
      c = d
    } while (c !== start && loop.length < 1e5)
    if (loop.length < 3) return null
    const ps = loop.map((v) => m.verts[v]), n = newell(ps)
    const extra = { open: true, ...(bodyOf.get(loop[0]) ? { body: bodyOf.get(loop[0]) } : {}) }
    if (ps.every((p) => Math.abs(vdot(vsub(p, ps[0]), n)) < 1e-5)) faces.push({ id: id(), name: 'Opening', loop, ...extra })
    else for (const t of triangulate2D(flatten2D(ps))) faces.push({ id: id(), name: 'Opening', loop: t.map((i) => loop[i]), ...extra })
  }
  return { ...m, faces: [...m.faces, ...faces] }
}

export const partsOf = (m: Mesh) => faceParts(m).length
export type { Frame }
