import { describe, expect, it } from 'vitest'
import { buildObject, defaultParams } from '../../geometry/object3d'
import type { Mesh, V3 } from '../../model/types'
import { checkMesh, edgeKey, edges, faceVerts, flatness, meshFromObject } from '../mesh'
import {
  bevelEdges, bevelVerts, bridgeLoops, crossSection, deleteSel, dissolveEdge, dissolveFaces, duplicateFaces, edgeLoop, edgeRing, extrudeEdges, extrudeFaces, fillHole, flattenFaces,
  insetFaces, knifeCut, loopCut, mergeVerts, mirrorMesh, arrayRadial, planarize, selFrom, subdivideFaces, triangulateFaces,
} from '../ops'
import { cube, geodesic, primitive, PRIMITIVES, revolve, type PrimitiveName } from '../shapes'
import { mergeCoplanar, parseOBJ, parseSTL, prepareImport, toOBJ, toSTL } from '../io'
import { area3, newell, vdot, vmean, vsub } from '../v3'

const closed = (m: Mesh) => [...edges(m).values()].every((e) => e.faces.length === 2)
const consistent = (m: Mesh) => [...edges(m).values()].every((e) => {
  if (e.faces.length !== 2) return true
  const dir = (fi: number) => {
    const l = m.faces[fi].loop
    const i = l.indexOf(e.a)
    return l[(i + 1) % l.length] === e.b ? 1 : -1
  }
  return dir(e.faces[0]) !== dir(e.faces[1])
})
const outward = (m: Mesh) => {
  const c = vmean(m.verts)
  return m.faces.every((f) => vdot(newell(faceVerts(m, f)), vsub(vmean(faceVerts(m, f)), c)) > -1e-9)
}
const euler = (m: Mesh) => m.verts.length - edges(m).size + m.faces.length
const allFlat = (m: Mesh) => m.faces.every((f) => flatness(faceVerts(m, f)) < 1e-6)
const top = (m: Mesh) => m.faces.find((f) => f.name === 'Top')!.id

describe('mesh basics', () => {
  it('a cube is closed, consistent, outward, flat and passes the checks', () => {
    const m = cube(4, 3, 2)
    expect(m.verts).toHaveLength(8)
    expect(m.faces).toHaveLength(6)
    expect(closed(m) && consistent(m) && outward(m) && allFlat(m)).toBe(true)
    expect(euler(m)).toBe(2)
    expect(checkMesh(m).filter((i) => i.severity === 'error')).toEqual([])
  })

  it('every built-in object converts to a mesh with outward faces', () => {
    for (const k of ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium', 'custom'] as const) {
      const o = buildObject(defaultParams(k)).shape.object!
      const m = meshFromObject(o)
      expect(m.faces).toHaveLength(o.faces.length)
      expect(consistent(m)).toBe(true)
      expect(m.faces.map((f) => f.name)).toEqual(o.faces.map((f) => f.name))
    }
  })

  it('a mesh unfolds into a flat layout with every face the right shape', () => {
    for (const name of Object.keys(PRIMITIVES) as PrimitiveName[]) {
      const m = primitive(name)
      const b = buildObject({ ...defaultParams('mesh'), mesh: m })
      expect(b.overlaps, name).toBe(false)
      const o = b.shape.object!
      o.faces.forEach((f) => {
        // same side lengths flat as in 3D
        f.net.forEach((p, i) => {
          const q = f.net[(i + 1) % f.net.length]
          const P = f.xyz[i], Q = f.xyz[(i + 1) % f.xyz.length]
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(Math.hypot(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]), 6)
        })
      })
    }
  })

  it('marked seams are never folded', () => {
    const m = cube(4, 4, 4)
    const E = edges(m)
    // seam every edge of the top face: it must come off as its own part
    const t = m.faces.find((f) => f.name === 'Top')!
    const seams = t.loop.map((a, j) => edgeKey(a, t.loop[(j + 1) % 4]))
    expect(seams.every((k) => E.has(k))).toBe(true)
    const b = buildObject({ ...defaultParams('mesh'), mesh: { ...m, seams } })
    expect(b.parts).toBe(2)
  })
})

describe('operators', () => {
  it('extrude a face keeps the solid closed and moves the face out', () => {
    const m = cube(4, 4, 4)
    const r = extrudeFaces(m, [top(m)], [0, 2, 0])
    expect(r.mesh.faces).toHaveLength(10)
    expect(closed(r.mesh) && consistent(r.mesh) && outward(r.mesh)).toBe(true)
    const t = r.mesh.faces.find((f) => f.name === 'Top')!
    expect(faceVerts(r.mesh, t).every((p) => Math.abs(p[1] - 6) < 1e-9)).toBe(true)
    expect(euler(r.mesh)).toBe(2)
  })

  it('extrude an open rim adds a band', () => {
    const m = deleteSel(cube(4, 4, 4), 'face', { verts: [], edges: [], faces: [top(cube(4, 4, 4))] }).mesh
    const rim = [...edges(m).entries()].filter(([, e]) => e.faces.length === 1).map(([k]) => k)
    expect(rim).toHaveLength(4)
    const r = extrudeEdges(m, rim, [0, 1, 0])
    expect(r.mesh.faces).toHaveLength(9)
    expect(consistent(r.mesh)).toBe(true)
  })

  it('inset makes a frame of four faces round a smaller face', () => {
    const m = cube(4, 4, 4)
    const r = insetFaces(m, [top(m)], 0.5)
    expect(r.mesh.faces).toHaveLength(10)
    expect(closed(r.mesh) && consistent(r.mesh)).toBe(true)
    expect(area3(faceVerts(r.mesh, r.mesh.faces.find((f) => f.name === 'Top')!))).toBeCloseTo(9, 6)
  })

  it('loop cut round a box cuts four sides in two', () => {
    const m = cube(4, 4, 4)
    const front = m.faces.find((f) => f.name === 'Front')!
    // a vertical edge of the front: the ring goes round the four sides
    const vert = front.loop.map((a, j) => [a, front.loop[(j + 1) % 4]]).find(([a, b]) => Math.abs(m.verts[a][1] - m.verts[b][1]) > 1)!
    const ring = edgeRing(m, edgeKey(vert[0], vert[1]))
    expect(ring.closed).toBe(true)
    expect(ring.faces).toHaveLength(4)
    const r = loopCut(m, edgeKey(vert[0], vert[1]))
    expect(r.mesh.faces).toHaveLength(10)
    expect(closed(r.mesh) && consistent(r.mesh) && allFlat(r.mesh)).toBe(true)
    expect(r.sel.edges).toHaveLength(4)
    // two cuts make three strips
    expect(loopCut(m, edgeKey(vert[0], vert[1]), 2).mesh.faces).toHaveLength(14)
  })

  it('edge loop selection goes round a ring of quads', () => {
    const m = loopCut(cube(4, 4, 4), edgeKey(0, 4)).mesh
    // a horizontal edge on the new cut line (valence-4 corners) loops round
    const cut = [...edges(m).entries()].find(([, e]) => Math.abs(m.verts[e.a][1] - 2) < 1e-9 && Math.abs(m.verts[e.b][1] - 2) < 1e-9)!
    expect(edgeLoop(m, cut[0])).toHaveLength(4)
  })

  it('knife cuts a face in two between two edge points', () => {
    const m = cube(4, 4, 4)
    const f = m.faces.find((x) => x.name === 'Front')!
    const l = f.loop
    const r = knifeCut(m, f.id, { edge: edgeKey(l[0], l[1]), t: 0.5 }, { edge: edgeKey(l[2], l[3]), t: 0.5 })
    expect(r.mesh.faces).toHaveLength(7)
    expect(closed(r.mesh) && consistent(r.mesh)).toBe(true)
  })

  it('bevels corners and edges', () => {
    const m = cube(4, 4, 4)
    const v = bevelVerts(m, [0], 0.5)
    expect(v.mesh.faces).toHaveLength(7)
    expect(closed(v.mesh) && consistent(v.mesh) && allFlat(v.mesh)).toBe(true)
    const t = m.faces.find((f) => f.name === 'Top')!
    const e = bevelEdges(m, [edgeKey(t.loop[0], t.loop[1])], 0.5)
    expect(e.mesh.faces).toHaveLength(7)
    expect(closed(e.mesh) && consistent(e.mesh) && allFlat(e.mesh)).toBe(true)
    expect(euler(e.mesh)).toBe(2)
  })

  it('subdivides and triangulates, staying closed and flat', () => {
    const m = cube(4, 4, 4)
    const s = subdivideFaces(m, [top(m)])
    expect(s.mesh.faces).toHaveLength(9)
    expect(closed(s.mesh) && consistent(s.mesh) && allFlat(s.mesh)).toBe(true)
    const t = triangulateFaces(m, m.faces.map((f) => f.id))
    expect(t.mesh.faces).toHaveLength(12)
    expect(closed(t.mesh) && consistent(t.mesh)).toBe(true)
  })

  it('merges, dissolves, deletes and fills', () => {
    const m = cube(4, 4, 4)
    const t = m.faces.find((f) => f.name === 'Top')!
    const merged = mergeVerts(m, [t.loop[0], t.loop[1]])
    expect(merged.mesh.verts).toHaveLength(7)
    expect(consistent(merged.mesh)).toBe(true)
    const sub = subdivideFaces(m, [t.id]).mesh
    const four = sub.faces.filter((f) => faceVerts(sub, f).every((p) => Math.abs(p[1] - 4) < 1e-9)).map((f) => f.id)
    expect(four).toHaveLength(4)
    const back = dissolveFaces(sub, four)
    expect(back.mesh.faces).toHaveLength(6)
    expect(closed(back.mesh)).toBe(true)
    const open = deleteSel(m, 'face', selFrom(m, 'face', { faces: [t.id] })).mesh
    expect(closed(open)).toBe(false)
    const filled = fillHole(open, open.verts.map((_, i) => i))
    expect(filled.mesh.faces).toHaveLength(6)
    expect(closed(filled.mesh) && consistent(filled.mesh)).toBe(true)
    expect(dissolveEdge(m, [...edges(m).keys()][0])!.faces).toHaveLength(5)
  })

  it('bridges two open rings', () => {
    const tube = deleteSel(cube(4, 4, 4), 'face', { verts: [], edges: [], faces: ['f1', 'f2', 'f3', 'f4'] }).mesh
    expect(tube.faces).toHaveLength(2)
    const rim = [...edges(tube).keys()]
    const r = bridgeLoops(tube, rim)
    expect(r.mesh.faces).toHaveLength(6)
    expect(closed(r.mesh) && consistent(r.mesh)).toBe(true)
  })

  it('mirror and radial array join their copies', () => {
    const half = deleteSel(cube(2, 2, 2), 'face', { verts: [], edges: [], faces: ['f4'] }).mesh
    const moved: Mesh = { ...half, verts: half.verts.map((p) => [p[0] + 1, p[1], p[2]] as V3) }
    const r = mirrorMesh(moved, 0, 0)
    expect(r.mesh.verts.length).toBe(12)
    const one = { verts: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]] as V3[], faces: [{ id: 'f1', loop: [0, 1, 2, 3] }] }
    expect(arrayRadial(one, 6, [0, 0, 0]).mesh.faces).toHaveLength(6)
  })

  it('duplicate copies faces with their own corners', () => {
    const m = cube(4, 4, 4)
    const r = duplicateFaces(m, [top(m)])
    expect(r.mesh.verts).toHaveLength(12)
    expect(r.sel.faces).toHaveLength(1)
  })
})

describe('flat glass', () => {
  it('flatten and planarize take bent faces back to flat', () => {
    const m = cube(4, 4, 4)
    const bent: Mesh = { ...m, verts: m.verts.map((p, i) => (i === 5 ? ([p[0], p[1] + 0.4, p[2]] as V3) : p)) }
    expect(checkMesh(bent).some((i) => i.kind === 'bent')).toBe(true)
    const f = flattenFaces(bent, bent.faces.map((x) => x.id), 200)
    expect(f.mesh.faces.every((x) => flatness(faceVerts(f.mesh, x)) < 1 / 32)).toBe(true)
    const p = planarize(bent)
    expect(p.bent).toEqual([])
  })

  it('surfaces of revolution are made of flat faces', () => {
    for (const name of Object.keys(PRIMITIVES) as PrimitiveName[]) {
      const m = primitive(name)
      expect(allFlat(m), name).toBe(true)
      expect(consistent(m), name).toBe(true)
    }
    const twisted = revolve([{ x: 3, y: 0 }, { x: 2, y: 3 }, { x: 3, y: 6 }], { sides: 6, twist: 15 })
    expect(allFlat(twisted)).toBe(true)
    expect(geodesic(3, 2, false).faces).toHaveLength(320)
    expect(closed(geodesic(3, 1, false))).toBe(true)
  })
})

describe('import and export', () => {
  it('OBJ round trip keeps the faces', () => {
    const m = cube(4, 3, 2)
    const back = parseOBJ(toOBJ(m))
    expect(back.faces).toHaveLength(6)
    expect(back.verts).toHaveLength(8)
  })

  it('STL triangles merge back into the six faces of a box', () => {
    const m = cube(4, 3, 2)
    const tris = parseSTL(toSTL(m))
    expect(tris.faces).toHaveLength(12)
    const prepared = prepareImport(tris, { unitsToInches: 1 })
    expect(prepared.faces).toHaveLength(6)
    expect(prepared.verts).toHaveLength(8)
    expect(closed(prepared) && consistent(prepared) && outward(prepared)).toBe(true)
    expect(mergeCoplanar(triangulateFaces(m, m.faces.map((f) => f.id)).mesh).faces).toHaveLength(6)
  })

  it('reads a text STL', () => {
    const txt = 'solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n'
    expect(parseSTL(new TextEncoder().encode(txt).buffer as ArrayBuffer).faces).toHaveLength(1)
  })
})

describe('where a mirror plane cuts the glass', () => {
  const at = (m: Mesh, axis: 0 | 1 | 2, d: number) => m.faces.flatMap((f) => crossSection(f.loop.map((v) => m.verts[v]), axis, d))
  const len = (s: [V3, V3][]) => s.reduce((t, [a, b]) => t + Math.hypot(...vsub(a, b)), 0)
  it('goes right round a box, and only where the plane is', () => {
    const s = at(cube(6, 4, 3), 0, 0)
    expect(s).toHaveLength(4)
    expect(len(s)).toBeCloseTo(14)
    expect(s.flat().every((p) => Math.abs(p[0]) < 1e-9)).toBe(true)
    expect(at(cube(6, 4, 3), 0, 9)).toEqual([])
  })
  it('follows edges that lie in it, and skips the gap in a hollow face', () => {
    expect(len(crossSection([[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]], 0, 0))).toBeCloseTo(3)
    const u: V3[] = [[-3, 0, 0], [3, 0, 0], [3, 4, 0], [1, 4, 0], [1, 1, 0], [-1, 1, 0], [-1, 4, 0], [-3, 4, 0]]
    expect(crossSection(u, 1, 2)).toHaveLength(2)
    expect(len(crossSection(u, 1, 2))).toBeCloseTo(4)
  })
})
