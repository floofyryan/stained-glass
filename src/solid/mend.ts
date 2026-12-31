/**
 * Finding the inside of a part that has something wrong with it somewhere: an
 * inner wall, a loose piece, two layers of glass. The rest is still a solid that
 * can be added to and cut; what doesn't belong to it is set aside, not lost.
 */
import { edges, faceVerts, weld } from '../mesh/mesh'
import { area3 } from '../mesh/v3'
import type { Mesh, MeshFace } from '../model/types'
import { balanced } from './boolean'
import { stitch } from './stitch'

/** Sheets of glass to choose between before giving up. */
const MOST = 14

/** The faces that go round a clear inside, and the ones that don't. Openings are left open. */
export function sortOut(m0: Mesh): { solid: Mesh; extra: MeshFace[]; verts: Mesh['verts'] } | null {
  const m = stitch(weld(m0, 1e-4))
  const extra: MeshFace[] = []
  // two layers face to face inside the part: neither is on the outside
  const seen = new Map<string, MeshFace>()
  const gone = new Set<MeshFace>()
  for (const f of m.faces) {
    const k = [...f.loop].sort((a, b) => a - b).join()
    const g = seen.get(k)
    if (!g || gone.has(g)) {
      seen.set(k, f)
      continue
    }
    const next = f.loop[(f.loop.indexOf(g.loop[0]) + 1) % f.loop.length]
    gone.add(f)
    if (next !== g.loop[1]) gone.add(g)
  }
  let faces = m.faces.filter((f) => !gone.has(f))
  const at = (fs: MeshFace[]) => [...edges({ ...m, faces: fs }).values()]
  // pieces that touch nothing
  if (faces.length > 1) {
    const held = new Set(at(faces).filter((e) => e.faces.length > 1).flatMap((e) => e.faces))
    extra.push(...faces.filter((_, i) => !held.has(i)))
    faces = faces.filter((_, i) => held.has(i))
  }
  if (!faces.length) return null
  const E = at(faces)
  if (E.some((e) => e.faces.length > 2)) {
    // sheets of glass, each running up to the edges where more than two meet
    const up = faces.map((_, i) => i)
    const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])))
    for (const e of E) if (e.faces.length === 2) up[find(e.faces[0])] = find(e.faces[1])
    const roots = [...new Set(faces.map((_, i) => find(i)))]
    if (roots.length > MOST) return null
    const sheet = faces.map((_, i) => roots.indexOf(find(i)))
    const size = roots.map(() => 0)
    faces.forEach((f, i) => (size[sheet[i]] += area3(faceVerts(m, f))))
    const way = (f: MeshFace, a: number, b: number) => (f.loop[(f.loop.indexOf(a) + 1) % f.loop.length] === b ? 1 : -1)
    const joints = E.filter((e) => e.faces.length > 2).map((e) => e.faces.map((i) => ({ s: sheet[i], w: way(faces[i], e.a, e.b) })))
    let best = 0, most = 0
    for (let pick = 1; pick < 1 << roots.length; pick++) {
      const area = size.reduce((t, a, i) => t + (pick & (1 << i) ? a : 0), 0)
      if (area > most && joints.every((j) => j.reduce((t, x) => t + (pick & (1 << x.s) ? x.w : 0), 0) === 0)) (best = pick), (most = area)
    }
    if (!best) return null
    extra.push(...faces.filter((_, i) => !(best & (1 << sheet[i]))))
    faces = faces.filter((_, i) => best & (1 << sheet[i]))
  }
  const solid = { ...m, faces }
  return at(faces).every((e) => e.faces.length === 1 || balanced(solid, e)) ? { solid, extra, verts: m.verts } : null
}
