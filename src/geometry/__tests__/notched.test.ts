import { beforeAll, describe, expect, it } from 'vitest'
import { refFace } from '../../features/refs'
import { FLOOR } from '../../features/frame'
import { refRegion, regionsOn } from '../../features/regions'
import { runFeature } from '../../features/run'
import type { Feature, FeatureBody } from '../../features/types'
import { faceVerts } from '../../mesh/mesh'
import { newell, vdist } from '../../mesh/v3'
import type { Mesh, V3 } from '../../model/types'
import { loadSolid } from '../../solid/engine'
import { buildObject, defaultParams } from '../object3d'

beforeAll(async () => void (await loadSolid()))
let k = 0
const run = (m: Mesh, f: FeatureBody) => {
  const r = runFeature(m, { ...f, key: `x${++k}` } as Feature)
  if ('error' in r) throw new Error(r.error)
  return r.mesh
}
const block = (m: Mesh, x: number, y: number, w: number, d: number, h: number) => {
  const n = run(m, { kind: 'sketch', on: null, sketch: { name: 'R', frame: FLOOR, curve: { kind: 'rect', x, y, w, h: d } } })
  return run(n, { kind: 'pull', regions: [refRegion(regionsOn(n, FLOOR)[0], n.sketches!)], d: h, extent: { to: 'distance' }, op: 'new', seam: false })
}

describe('laying joined shapes flat', () => {
  it('stepped and L-shaped faces keep their shape and never overlap', () => {
    for (const [y, w, h] of [[0, 4, 3], [2, 4, 3], [2, 4, 5], [-1, 6, 3], [0, 2, 1], [0, 8, 6]]) {
      const m = block(block({ verts: [], faces: [] }, 0, 0, 6, 4, 3), 9, y, 4, w, h)
      const right = m.faces.filter((f) => newell(faceVerts(m, f))[0] > 0.99).sort((a, b) => m.verts[a.loop[0]][0] - m.verts[b.loop[0]][0])[0]
      const one = run(m, { kind: 'pull', faces: [refFace(m, right)], d: 4, extent: { to: 'distance' }, op: 'auto', seam: false, connect: true })
      const b = buildObject({ ...defaultParams('mesh'), kind: 'mesh', mesh: one })
      expect(b.overlaps).toBe(false)
      if (y !== 0 || w !== 4) expect(one.faces.some((f) => f.loop.length > 4)).toBe(true)
      // every distance across every face is the same flat as it is on the model
      for (const f of b.shape.object!.faces)
        for (let i = 0; i < f.net.length; i++)
          for (let j = i + 1; j < f.net.length; j++) expect(Math.hypot(f.net[i].x - f.net[j].x, f.net[i].y - f.net[j].y)).toBeCloseTo(vdist(f.xyz[i], f.xyz[j]), 5)
    }
  })
})

it('a face hinged on a tiny edge that tilts a hair out of its plane keeps its size', () => {
  // a box whose front bottom edge is broken by a speck of an edge, one end of it a hair off the face
  const verts: V3[] = [[0, 0, 0], [6, 0, 0], [6, 0, 4], [0, 0, 4], [0, 5, 0], [6, 5, 0], [6, 5, 4], [0, 5, 4], [0.003, 0, 4.0003]]
  const loops = [[0, 1, 2, 8, 3], [4, 7, 6, 5], [3, 8, 2, 6, 7], [1, 0, 4, 5], [0, 3, 7, 4], [2, 1, 5, 6]]
  const mesh = { verts, faces: loops.map((loop, i) => ({ id: `f${i + 1}`, loop })) }
  const b = buildObject({ ...defaultParams('mesh'), kind: 'mesh', mesh })
  for (const f of b.shape.object!.faces)
    f.net.forEach((p, i) => f.net.forEach((q, j) => {
      const real = Math.hypot(...f.xyz[i].map((c, k) => c - f.xyz[j][k]))
      expect(Math.abs(Math.hypot(p.x - q.x, p.y - q.y) - real)).toBeLessThan(1e-3)
    }))
})
