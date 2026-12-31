/**
 * Joining, cutting and intersecting solids, with whole flat faces in and out.
 * The engine works in triangles; this turns faces into triangles, remembers
 * which face each came from, and afterwards gathers triangles that lie in one
 * plane back into faces. A face keeps its id wherever it survives, so its glass
 * design can follow it.
 *
 * Two faces that end up flush are joined into one, unless they were already
 * neighbours in one plane before: that seam was a deliberate glass cut.
 */
import type { Manifold } from 'manifold-3d'
import type { Mesh, MeshFace, V3 } from '../model/types'
import { cleanup, edgeEnds, edgeKey, edges, weld, type EdgeInfo } from '../mesh/mesh'
import { newell, vcross, vdist, vdot, vlen, vnorm, vsub } from '../mesh/v3'
import { solid } from './engine'
import { splitHoles, type HoleStyle } from './splitHoles'
import { stitch } from './stitch'

export type BoolOp = 'join' | 'cut' | 'intersect'
export type SolidError = { error: string }

/** Corners closer than this are the same corner (in). */
const WELD = 1e-5
const FLAT = 1 - 1e-9
/** Shorter than this is no edge at all: glass can't be cut to it (in). */
const SPECK = 2e-3

export const NOT_READY: SolidError = { error: 'Still getting ready to join and cut shapes. Try again in a moment.' }

/** Triangles of a face (indices into its loop), using every corner so neighbours still meet. */
function faceTriangles(ps: V3[]): [number, number, number][] {
  if (ps.length === 3) return [[0, 1, 2]]
  const n = newell(ps)
  const u = vnorm(vcross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n))
  const w = vcross(n, u)
  return solid()!.triangulate([ps.map((p) => [vdot(p, u), vdot(p, w)] as [number, number])], 1e-9) as [number, number, number][]
}

/** As many faces run along an edge one way as the other: where two corners of a solid meet along a line there are four. */
export const balanced = (m: Mesh, e: EdgeInfo) => e.faces.reduce((s, i) => {
  const l = m.faces[i].loop
  return s + (l[(l.indexOf(e.a) + 1) % l.length] === e.b ? 1 : -1)
}, 0) === 0
export const isClosed = (m: Mesh) => m.faces.length > 0 && [...edges(m).values()].every((e) => e.faces.length === 2 || balanced(m, e))

/** A closed mesh as an engine solid. faceID = first + face number. The caller deletes it. */
function toManifold(m: Mesh, first: number): Manifold | null {
  const w = solid()!
  const tris: number[] = [], ids: number[] = []
  m.faces.forEach((f, i) => {
    for (const t of faceTriangles(f.loop.map((v) => m.verts[v]))) {
      tris.push(f.loop[t[0]], f.loop[t[1]], f.loop[t[2]])
      ids.push(first + i)
    }
  })
  try {
    const M = new w.Manifold(new w.Mesh64({ numProp: 3, vertProperties: new Float64Array(m.verts.flat()), triVerts: new Uint32Array(tris), faceID: new Uint32Array(ids) }))
    if (M.status() !== 'NoError') {
      M.delete()
      return null
    }
    return M
  } catch {
    return null
  }
}

/** Volume enclosed by a closed mesh (cubic in). */
export function volume(m: Mesh): number {
  let v = 0
  for (const f of m.faces) {
    const ps = f.loop.map((i) => m.verts[i])
    for (let k = 1; k < ps.length - 1; k++) v += vdot(ps[0], vcross(ps[k], ps[k + 1]))
  }
  return v / 6
}

type Src = { f: MeshFace; n: V3; tool: boolean; i: number }

export type BoolOptions = {
  /** a tool face that carries on as one of the target's faces (the face being pushed) */
  rename?: Map<string, MeshFace>
  /** how a face with a hole in it is divided into pieces that can be cut from glass */
  holes?: HoleStyle
  /** keep the seams between the tool and what it joins */
  keepSeams?: boolean
}

/** One solid joined with, cut by or intersected with another. Both must be closed. */
export function combine(a: Mesh, b: Mesh, op: BoolOp, o: BoolOptions = {}): { mesh: Mesh } | SolidError {
  if (!solid()) return NOT_READY
  if (!isClosed(a)) return { error: 'This shape is open. Close its holes first (Close holes under More), so there is an inside to work with.' }
  if (!isClosed(b)) return { error: 'The other shape is open. Close its holes first, so there is an inside to work with.' }
  const A = toManifold(a, 0)
  const B = toManifold(b, a.faces.length)
  if (!A || !B) {
    A?.delete()
    B?.delete()
    return { error: `${A ? 'The other shape' : 'This shape'} folds through itself, so it has no clear inside. Fix the faces marked in the glass check first.` }
  }
  let R: Manifold | null = null
  try {
    R = op === 'join' ? A.add(B) : op === 'cut' ? A.subtract(B) : A.intersect(B)
    if (R.status() !== 'NoError') return { error: 'Those shapes could not be combined.' }
    if (R.isEmpty() || R.volume() < 1e-6) return { error: op === 'cut' ? 'That would cut everything away.' : 'Those shapes don’t overlap, so nothing would be left.' }
    const g = R.getMesh64()
    const src: Src[] = [
      ...a.faces.map((f, i) => ({ f, n: newell(f.loop.map((v) => a.verts[v])), tool: false, i })),
      ...b.faces.map((f, i) => {
        const n = newell(f.loop.map((v) => b.verts[v]))
        return { f, n: (op === 'cut' ? [-n[0], -n[1], -n[2]] : n) as V3, tool: true, i }
      }),
    ]
    const verts: V3[] = []
    for (let i = 0; i < g.vertProperties.length; i += g.numProp) verts.push([g.vertProperties[i], g.vertProperties[i + 1], g.vertProperties[i + 2]])
    const tris: [number, number, number][] = []
    for (let t = 0; t < g.triVerts.length; t += 3) tris.push([Number(g.triVerts[t]), Number(g.triVerts[t + 1]), Number(g.triVerts[t + 2])])
    return { mesh: regroup(verts, tris, [...g.faceID].map(Number), src, a, b, o) }
  } catch (e) {
    return { error: `Those shapes could not be combined (${(e as Error).message}).` }
  } finally {
    A.delete()
    B.delete()
    R?.delete()
  }
}

/** Triangles back into whole faces. */
function regroup(verts0: V3[], tris0: [number, number, number][], faceOf0: number[], src: Src[], a: Mesh, b: Mesh, o: BoolOptions): Mesh {
  // corners on the grid of the original ones, so what didn't change stays exactly as it was
  const near = new Map<string, V3>()
  const cell = (p: V3, d: V3 = [0, 0, 0]) => p.map((x, k) => Math.round(x / WELD) + d[k]).join(',')
  const verts: V3[] = []
  const at = new Map<string, number>()
  for (const p of [...a.verts, ...b.verts]) if (!near.has(cell(p))) near.set(cell(p), p)
  const snap = (p: V3): number => {
    let hit: number | undefined = at.get(cell(p))
    let orig: V3 | undefined = near.get(cell(p))
    if (hit === undefined || !orig)
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
        const k = cell(p, [x, y, z])
        hit ??= at.get(k)
        orig ??= near.get(k)
      }
    if (hit !== undefined) return hit
    const q = orig ?? p
    const known = at.get(cell(q))
    if (known !== undefined) return known
    verts.push(q)
    at.set(cell(q), verts.length - 1)
    return verts.length - 1
  }
  const map = verts0.map(snap)
  const tris: [number, number, number][] = [], from: number[] = []
  tris0.forEach((t, i) => {
    const q = t.map((v) => map[v]) as [number, number, number]
    if (q[0] === q[1] || q[1] === q[2] || q[2] === q[0]) return
    tris.push(q)
    from.push(faceOf0[i])
  })
  // seams that were there before between flush faces of the same shape
  const kept = new Set<string>()
  const flushPairs = (m: Mesh, off: number) => {
    for (const e of edges(m).values()) if (e.faces.length === 2 && vdot(src[off + e.faces[0]].n, src[off + e.faces[1]].n) > FLAT) kept.add(edgeKey(off + e.faces[0], off + e.faces[1]))
  }
  flushPairs(a, 0)
  flushPairs(b, a.faces.length)
  const groupable = (i: number, j: number) => {
    const p = from[i], q = from[j]
    if (p === q) return true
    if (vdot(src[p].n, src[q].n) < FLAT || !!src[p].f.open !== !!src[q].f.open) return false
    if (o.keepSeams && src[p].tool !== src[q].tool) return false
    return !kept.has(edgeKey(p, q))
  }
  // gather
  const g = tris.map((_, i) => i)
  const find = (i: number): number => (g[i] === i ? i : (g[i] = find(g[i])))
  const he = new Map<string, number[]>()
  tris.forEach((t, i) => t.forEach((u, k) => {
    const key = `${u}>${t[(k + 1) % 3]}`
    he.set(key, [...(he.get(key) ?? []), i])
  }))
  tris.forEach((t, i) => t.forEach((u, k) => {
    for (const j of he.get(`${t[(k + 1) % 3]}>${u}`) ?? []) if (groupable(i, j)) g[find(i)] = find(j)
  }))
  const groups = new Map<number, number[]>()
  tris.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]))

  // each group's outline, and whose face it is
  type Out = { outer: number[]; holes: number[][]; n: V3; area: number; owner: MeshFace; tool: boolean }
  const out: Out[] = []
  for (const list of groups.values()) {
    const share = new Map<number, number>()
    let area = 0
    for (const i of list) {
      const [p, q, r] = tris[i].map((v) => verts[v])
      const s = vlen(vcross(vsub(q, p), vsub(r, p))) / 2
      area += s
      share.set(from[i], (share.get(from[i]) ?? 0) + s)
    }
    if (area < 1e-9) continue
    // the face being pushed first, then the target's own, then the biggest
    const rank = (i: number) => (src[i].tool ? (o.rename?.has(src[i].f.id) ? 2 : 0) : 1)
    const best = [...share.keys()].sort((x, y) => rank(y) - rank(x) || share.get(y)! - share.get(x)! || x - y)[0]
    const n = src[best].n
    const next = new Map<number, number[]>()
    const inside = new Set(list.flatMap((i) => tris[i].map((u, k) => `${u}>${tris[i][(k + 1) % 3]}`)))
    for (const e of inside) {
      const [u, v] = e.split('>').map(Number)
      if (!inside.has(`${v}>${u}`)) next.set(u, [...(next.get(u) ?? []), v])
    }
    const loops = trace(verts, next, n).flatMap(simple)
    const signed = loops.map((l) => ({ l, s: loopArea(verts, l, n) }))
    const outers = signed.filter((x) => x.s > 1e-9), holes = signed.filter((x) => x.s < -1e-9)
    const mine = src[best].tool ? (o.rename?.get(src[best].f.id) ?? src[best].f) : src[best].f
    const made = outers.map((x): Out => ({ outer: x.l, holes: [], n, area: x.s, owner: mine, tool: src[best].tool && !o.rename?.has(src[best].f.id) }))
    for (const h of holes) (made.find((x) => insideLoop(verts, x.outer, verts[h.l[0]], n)) ?? made[0])?.holes.push(h.l)
    out.push(...made)
  }
  // the biggest part of a face keeps its id; the order is fixed so running again gives the same names
  const mid = (l: number[]) => l.reduce((s, v) => s + verts[v][0] * 7 + verts[v][1] * 31 + verts[v][2] * 131, 0) / l.length
  out.sort((x, y) => (Math.abs(y.area - x.area) > 1e-6 ? y.area - x.area : mid(x.outer) - mid(y.outer)))
  const taken = new Set<string>()
  const known = new Set(a.faces.map((f) => f.id))
  /** A part of a face gets its name with a number: f3, f3~2, f3~3. */
  const nameFor = (id: string, tool: boolean) => {
    if (!taken.has(id) && !(tool && known.has(id))) return id
    const stem = id.split('~')[0]
    let k = 2
    while (taken.has(`${stem}~${k}`) || known.has(`${stem}~${k}`)) k++
    return `${stem}~${k}`
  }
  const faces: MeshFace[] = []
  const names = new Map<string, number>()
  const named = (f: MeshFace, first: boolean) => {
    if (first || !f.name) return first ? f.name : undefined
    const k = (names.get(f.name) ?? 1) + 1
    names.set(f.name, k)
    return `${f.name} (${k})`
  }
  dropStraight(verts, out.flatMap((x) => [x.outer, ...x.holes]))
  const body = a.faces[0]?.body
  for (const x of out) {
    if (x.outer.length < 3) continue
    const parts = x.holes.length ? splitHoles(verts, x.outer, x.holes, x.n, o.holes ?? 'corners') : [x.outer]
    parts.forEach((loop) => {
      const first = !x.tool && !taken.has(x.owner.id)
      const id = nameFor(x.owner.id, x.tool)
      taken.add(id)
      faces.push({ id, loop, name: x.tool ? x.owner.name : named(x.owner, first), ...(x.owner.open ? { open: true } : {}), ...(body ? { body } : {}) })
    })
  }
  for (const f of faces) if (f.name === undefined) delete f.name
  let mesh: Mesh = cleanup(stitch({ ...(a.bodies ? { bodies: a.bodies } : {}), ...(a.sketches ? { sketches: a.sketches } : {}), ...(a.hardware ? { hardware: a.hardware } : {}), verts, faces })).mesh
  // corners a hair apart, left where cuts only just miss each other, are one corner
  const specks = (m: Mesh) => [...edges(m).values()].some((e) => vdist(m.verts[e.a], m.verts[e.b]) < SPECK)
  if (specks(mesh)) for (const tol of [SPECK, SPECK * 1.5, SPECK * 2]) {
    const m = cleanup(stitch(weld(mesh, tol))).mesh
    if (!isClosed(m)) continue
    mesh = m
    if (!specks(m)) break
  }
  mesh = { ...mesh, seams: carrySeams([a, b], mesh) }
  return mesh
}

/** An outline that comes back to a corner it has been at is really two that touch there. */
function simple(loop: number[]): number[][] {
  const out: number[][] = [], path: number[] = []
  for (const v of loop) {
    const i = path.indexOf(v)
    if (i >= 0) out.push(path.splice(i))
    path.push(v)
  }
  out.push(path)
  return out.filter((l) => l.length > 2)
}

/** Boundary edges into closed loops, turning as tightly as possible where several meet at a corner. */
function trace(verts: V3[], next: Map<number, number[]>, n: V3): number[][] {
  const loops: number[][] = []
  for (;;) {
    const start = [...next.entries()].find(([, v]) => v.length)
    if (!start) return loops
    const loop = [start[0]]
    let prev = start[0], cur = start[1].shift()!
    for (let guard = 0; cur !== loop[0] && guard < 1e5; guard++) {
      loop.push(cur)
      const opts = next.get(cur) ?? []
      if (!opts.length) break
      let pick = 0
      if (opts.length > 1) {
        // the sharpest left turn (the face is on the left)
        const back = vsub(verts[prev], verts[cur])
        let best = Infinity
        opts.forEach((v, i) => {
          const d = vsub(verts[v], verts[cur])
          let ang = Math.atan2(vdot(vcross(d, back), n), vdot(d, back))
          if (ang <= 1e-9) ang += Math.PI * 2
          if (ang < best) (best = ang), (pick = i)
        })
      }
      const [v] = opts.splice(pick, 1)
      prev = cur
      cur = v
    }
    loops.push(loop)
  }
}

export function loopArea(verts: V3[], l: number[], n: V3): number {
  let s = 0
  for (let k = 1; k < l.length - 1; k++) s += vdot(vcross(vsub(verts[l[k]], verts[l[0]]), vsub(verts[l[k + 1]], verts[l[0]])), n)
  return s / 2
}

function insideLoop(verts: V3[], l: number[], p: V3, n: V3): boolean {
  const u = vnorm(vcross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), w = vcross(n, u)
  const px = vdot(p, u), py = vdot(p, w)
  let c = false
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const ax = vdot(verts[l[i]], u), ay = vdot(verts[l[i]], w), bx = vdot(verts[l[j]], u), by = vdot(verts[l[j]], w)
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) c = !c
  }
  return c
}

/** Take out corners where every outline through them runs straight on. Changes the loops. */
export function dropStraight(verts: V3[], loops: number[][]) {
  const bent = new Set<number>()
  for (const l of loops)
    l.forEach((v, i) => {
      const u = vsub(verts[v], verts[l[(i + l.length - 1) % l.length]]), w = vsub(verts[l[(i + 1) % l.length]], verts[v])
      const lu = vlen(u), lw = vlen(w)
      if (lu < 1e-9 || lw < 1e-9 || vdot(u, w) < 0 || vlen(vcross(u, w)) / Math.max(lu, lw) > 1e-5) bent.add(v)
    })
  for (const l of loops) {
    const keep = l.filter((v) => bent.has(v))
    if (keep.length >= 3) l.splice(0, l.length, ...keep)
  }
}

/** Marked pattern seams that still have an edge lying on them. */
function carrySeams(old: Mesh[], m: Mesh): string[] {
  const segs = old.flatMap((o) => (o.seams ?? []).map((k) => edgeEnds(k).map((i) => o.verts[i]) as [V3, V3])).filter(([p, q]) => p && q)
  if (!segs.length) return []
  const on = (p: V3, [s, e]: [V3, V3]) => Math.abs(vdist(p, s) + vdist(p, e) - vdist(s, e)) < 1e-6
  return [...edges(m).entries()].filter(([, e]) => segs.some((s) => on(m.verts[e.a], s) && on(m.verts[e.b], s))).map(([k]) => k)
}
