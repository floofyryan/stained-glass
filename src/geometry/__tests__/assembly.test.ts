import { describe, expect, it } from 'vitest'
import type { ObjectParams } from '../../model/types'
import { angleGroups, foldedFaces, jointTotals, objectJoints, placeTags, seamLetter, seamTags } from '../assembly'
import { buildObject, defaultParams, profileTiers, regularFootprint } from '../object3d'
import { pointInPolygon } from '../polygon'

const obj = (p: ObjectParams) => buildObject(p).shape.object!
const d3 = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

describe('assembly', () => {
  it('letters like a spreadsheet', () => {
    expect([0, 25, 26, 27, 51, 52].map(seamLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })
  it('a closed box has 12 edges at 90°, no rim', () => {
    const o = obj({ ...defaultParams('box'), top: true, bottom: true } as ObjectParams)
    const js = objectJoints(o)
    expect(js.length).toBe(12)
    expect(js.every((j) => j.kind !== 'rim' && j.angle === 90)).toBe(true)
    // a net of 6 squares has 5 folds; the other 7 edges are seams in pairs
    expect(js.filter((j) => j.kind === 'fold').length).toBe(5)
    expect(js.filter((j) => j.kind === 'seam').map((j) => j.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    expect(seamTags(o, 0.3).length).toBe(14)
    expect(angleGroups(o)).toEqual([{ angle: 90, count: 12, length: expect.any(Number) }])
  })
  it('keeps letters off the piece numbers, on their own edge, inside the face', () => {
    const o = obj({ ...defaultParams('box'), top: true, bottom: true, width: 0.6, depth: 1.2, height: 1.4 } as ObjectParams)
    const tags = seamTags(o, 0.3)
    const numbers = o.faces.map((f) => ({ x: f.net.reduce((s, p) => s + p.x, 0) / f.net.length, y: f.net.reduce((s, p) => s + p.y, 0) / f.net.length, w: 0.2, h: 0.18 }))
    const hits = (list: { at: { x: number; y: number }; scale?: number }[]) => list.filter((t) => numbers.some((n) => Math.abs(n.x - t.at.x) < (n.w + 0.27 * (t.scale ?? 1)) / 2 - 1e-6 && Math.abs(n.y - t.at.y) < (n.h + 0.27 * (t.scale ?? 1)) / 2 - 1e-6)).length
    expect(hits(tags)).toBeGreaterThan(0)
    const placed = placeTags(tags, numbers, () => 0.27, 0.27)
    expect(hits(placed)).toBe(0)
    for (const t of placed) expect(pointInPolygon(t.at, t.net)).toBe(true)
  })
  it('an open-topped lantern has a rim and side joints at the polygon angle', () => {
    for (const kind of ['lantern', 'lampshade', 'terrarium', 'pyramid'] as const) {
      const o = obj(defaultParams(kind))
      const js = objectJoints(o)
      // every face edge is accounted for exactly once (rims once, joints twice)
      const edges = o.faces.reduce((t, f) => t + f.xyz.length, 0)
      expect(js.reduce((t, j) => t + (j.kind === 'rim' ? 1 : 2), 0)).toBe(edges)
      expect(js.every((j) => j.angle === null || (j.angle > 0 && j.angle < 360))).toBe(true)
      expect(jointTotals(o).joints).toBe(js.filter((j) => j.kind !== 'rim').length)
    }
  })
  it('the L-shaped house has one inward corner', () => {
    const p: ObjectParams = { ...defaultParams('custom'), footprint: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 6 }, { x: 0, y: 6 }], tiers: [{ height: 3, scale: 1 }], roofHeight: 0, top: true, bottom: true } as ObjectParams
    const js = objectJoints(obj(p))
    const reflex = js.filter((j) => j.angle !== null && j.angle > 180)
    expect(reflex.length).toBe(1)
    expect(reflex[0].angle).toBe(270)
  })
  for (const [name, p] of [
    ['box', defaultParams('box')],
    ['lampshade', defaultParams('lampshade')],
    ['diamond bell', { ...defaultParams('custom'), footprint: regularFootprint(12, 2), tiers: profileTiers('bell', { rows: 4, height: 8, topScale: 0.5, diamond: true, sides: 12 }), roofHeight: 0, top: false, bottom: false } as ObjectParams],
  ] as [string, ObjectParams][])
    it(`a ${name} unfolds flat exactly like its layout`, () => {
      const o = obj(p)
      const flat = foldedFaces(o, 0)
      const net = o.faces
      // within each face and across folded neighbours, distances match the layout
      const js = objectJoints(o)
      for (const j of js.filter((j) => j.kind === 'fold')) {
        const fa = net[j.a], fb = net[j.b!]
        for (let x = 0; x < fa.net.length; x++)
          for (let y = 0; y < fb.net.length; y++) {
            const d2 = Math.hypot(fa.net[x].x - fb.net[y].x, fa.net[x].y - fb.net[y].y)
            expect(d3(flat[j.a][x], flat[j.b!][y])).toBeCloseTo(d2, 6)
          }
      }
      // folded up is the object as built
      expect(foldedFaces(o, 1)).toEqual(o.faces.map((f) => f.xyz))
      // half way keeps each face its size
      const half = foldedFaces(o, 0.5)
      o.faces.forEach((f, i) => f.xyz.forEach((q, k) => expect(d3(half[i][k], half[i][(k + 1) % f.xyz.length])).toBeCloseTo(d3(q, f.xyz[(k + 1) % f.xyz.length]), 9)))
    })
})
