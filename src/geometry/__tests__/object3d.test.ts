import { describe, expect, it } from 'vitest'
import type { LeadLine, ObjectParams } from '../../model/types'
import { buildObject, copyFaceDesign, defaultParams, faceCopies, facePoints, faceTo3D, matchingFaceMaps } from '../object3d'
import { panelOf } from '../outline'
import { area } from '../polygon'
import { detectPieces } from '../regions'

let n = 0
const id = () => `o${n++}`
const KINDS: ObjectParams['kind'][] = ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium']
const detect = (W: number, H: number, shape: ReturnType<typeof buildObject>['shape'], lines: LeadLine[] = []) => {
  const p = panelOf(W, H, shape)
  return detectPieces(W, H, [...p.folds, ...lines], { outline: p.lines })
}
const area3 = (ps: number[][]) => {
  // area of a planar 3D polygon (Newell)
  let x = 0, y = 0, z = 0
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i], b = ps[(i + 1) % ps.length]
    x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1])
  }
  return Math.hypot(x, y, z) / 2
}

describe('3D objects', () => {
  for (const kind of KINDS)
    it(`unfolds a ${kind} into one piece per face, without overlaps`, () => {
      const b = buildObject(defaultParams(kind))
      expect(b.overlaps).toBe(false)
      const o = b.shape.object!
      // each face keeps its true size when laid flat
      for (const f of o.faces) expect(area(f.net)).toBeCloseTo(area3(f.xyz), 6)
      const r = detect(b.width, b.height, b.shape)
      expect(r.pieces.length).toBe(o.faces.length)
      expect(r.gaps.length + r.looseEnds.length + r.dangling.length).toBe(0)
      // net corners fold back onto the solid
      for (const f of o.faces) {
        const to3 = faceTo3D(f)
        f.net.forEach((q, i) => to3(q).forEach((c, k) => expect(c).toBeCloseTo(f.xyz[i][k], 6)))
      }
    })

  it('a box has a bottom, four sides and a lid at the given sizes', () => {
    const b = buildObject({ ...defaultParams('box'), width: 6, depth: 4, height: 3 })
    const areas = b.shape.object!.faces.map((f) => +area(f.net).toFixed(6)).sort((a, c) => a - c)
    expect(areas).toEqual([12, 12, 18, 18, 24, 24])
  })

  it('every side of a hexagonal lantern matches every other', () => {
    const o = buildObject(defaultParams('lantern')).shape.object!
    const side = o.faces.findIndex((f) => f.name === 'Side 1')
    expect(matchingFaceMaps(o, side).length).toBe(5)
  })

  it('a line drawn on one side is repeated on all matching sides', () => {
    const b = buildObject(defaultParams('lantern'))
    const o = b.shape.object!
    const f = o.faces.find((x) => x.name === 'Side 1')!.net
    // a line across the middle of side 1, corner-to-corner of its long edges
    const mid = (a: { x: number; y: number }, c: { x: number; y: number }) => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 })
    const l: LeadLine = { id: 'x', p0: mid(f[1], f[2]), p1: mid(f[3], f[0]) }
    const copies = faceCopies([l], o, [], id)
    expect(copies.length).toBe(5)
    const r = detect(b.width, b.height, b.shape, [l, ...copies])
    expect(r.pieces.length).toBe(o.faces.length + 6)
    expect(r.looseEnds.length + r.gaps.length).toBe(0)
    expect(facePoints(o, mid(f[0], f[2])).length).toBe(6)
  })

  it('copies one face design and its glass to the matching faces', () => {
    const o = buildObject(defaultParams('pyramid')).shape.object!
    const fi = o.faces.findIndex((x) => x.name === 'Side 1')
    const f = o.faces[fi].net
    const c = { x: (f[0].x + f[1].x + f[2].x) / 3, y: (f[0].y + f[1].y + f[2].y) / 3 }
    const l: LeadLine = { id: 'y', p0: f[0], p1: { x: (f[1].x + f[2].x) / 2, y: (f[1].y + f[2].y) / 2 } }
    const r = copyFaceDesign([l], [{ id: 'a', seed: c, glassId: 'g' }], o, fi, id)
    expect(r.lines.length).toBe(4)
    expect(r.assignments.length).toBe(4)
  })
})
