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

describe('custom 3D shapes', () => {
  const vol = (faces: { xyz: [number, number, number][] }[]) => {
    // divergence theorem over a closed surface (triangle fans)
    let V = 0
    for (const f of faces)
      for (let i = 1; i + 1 < f.xyz.length; i++) {
        const [a, b, c] = [f.xyz[0], f.xyz[i], f.xyz[i + 1]]
        V += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
      }
    return V
  }
  it('a closed custom box has the right volume, so every face is wound outward', async () => {
    const { buildObject, toCustom } = await import('../object3d')
    const p = toCustom({ kind: 'box', width: 6, depth: 4, height: 3, sides: 4, topWidth: 0, roofHeight: 0, top: true, bottom: true })
    const b = buildObject(p)
    expect(b.overlaps).toBe(false)
    expect(vol(b.shape.object!.faces)).toBeCloseTo(72, 6)
  })

  it('either footprint winding gives the same outward solid', async () => {
    const { buildObject } = await import('../object3d')
    const fp = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }]
    const base = { kind: 'custom' as const, width: 0, depth: 0, height: 0, sides: 4, topWidth: 0, roofHeight: 0, top: true, bottom: true, tiers: [{ height: 2, scale: 1 }] }
    expect(vol(buildObject({ ...base, footprint: fp }).shape.object!.faces)).toBeCloseTo(40, 6)
    expect(vol(buildObject({ ...base, footprint: [...fp].reverse() }).shape.object!.faces)).toBeCloseTo(40, 6)
  })

  it('an L-shaped (concave) house with a tapered tier and roof unfolds flat and closes', async () => {
    const { buildObject } = await import('../object3d')
    const L = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 5 }, { x: 0, y: 5 }]
    const b = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: 6, topWidth: 0, roofHeight: 0, top: true, bottom: true, footprint: L, tiers: [{ height: 3, scale: 1 }] })
    expect(b.overlaps).toBe(false)
    // L area = 12 + 6 = 18, × 3
    expect(vol(b.shape.object!.faces)).toBeCloseTo(54, 6)
    // the net's pieces are the faces
    const r = detectPieces(b.width, b.height, b.shape.folds!.map((f, i) => ({ ...f, id: 'f' + i })), { outline: panelOf(b.width, b.height, b.shape).lines })
    expect(r.pieces.length).toBe(b.shape.object!.faces.length)
  })

  it('a vase with several tiers: side faces are flat and each face keeps its true size', async () => {
    const { buildObject, regularFootprint } = await import('../object3d')
    const b = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: 6, topWidth: 0, roofHeight: 0, top: false, bottom: true, footprint: regularFootprint(6, 2), tiers: [{ height: 3, scale: 1.5 }, { height: 6, scale: 0.8 }, { height: 7, scale: 1 }] })
    const faces = b.shape.object!.faces
    expect(faces.length).toBe(6 * 3 + 1)
    for (const f of faces) {
      // planar: every corner on the plane of the first three
      const [a, c, d] = f.xyz
      const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      for (const q of f.xyz) expect(Math.abs(n[0] * (q[0] - a[0]) + n[1] * (q[1] - a[1]) + n[2] * (q[2] - a[2]))).toBeLessThan(1e-9)
      // net edges as long as 3D edges
      f.net.forEach((p, i) => {
        const q = f.net[(i + 1) % f.net.length]
        const A = f.xyz[i]
        const B = f.xyz[(i + 1) % f.xyz.length]
        expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeCloseTo(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), 6)
      })
    }
    expect(faces.find((f) => f.name === 'Side 1, tier 2')).toBeTruthy()
  })

  it('every template converts to a custom shape with the same faces', async () => {
    const { buildObject, defaultParams, toCustom } = await import('../object3d')
    for (const k of ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium'] as const) {
      const a = buildObject(defaultParams(k)).shape.object!.faces
      const b = buildObject(toCustom(defaultParams(k))).shape.object!.faces
      expect(b.length, k).toBe(a.length)
      const area = (fs: typeof a) => fs.reduce((s, f) => s + Math.abs(f.net.reduce((t, p, i) => t + p.x * f.net[(i + 1) % f.net.length].y - f.net[(i + 1) % f.net.length].x * p.y, 0)) / 2, 0)
      expect(area(b), k).toBeCloseTo(area(a), 3)
    }
  })

  it('explains what is wrong with a shape that cannot be built', async () => {
    const { customProblem } = await import('../object3d')
    const base = { kind: 'custom' as const, width: 0, depth: 0, height: 0, sides: 4, topWidth: 0, roofHeight: 0, top: false, bottom: true }
    expect(customProblem({ ...base, footprint: [{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }], tiers: [{ height: 2, scale: 1 }] })).toMatch(/crosses itself/)
    expect(customProblem({ ...base, footprint: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }], tiers: [] })).toMatch(/height/)
    expect(customProblem({ ...base, footprint: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }], tiers: [{ height: 2, scale: 1 }, { height: 1, scale: 1 }] })).toMatch(/higher/)
  })
})

describe('complex lampshades', () => {
  const vol = (faces: { xyz: [number, number, number][] }[]) => {
    let V = 0
    for (const f of faces)
      for (let i = 1; i + 1 < f.xyz.length; i++) {
        const [a, b, c] = [f.xyz[0], f.xyz[i], f.xyz[i + 1]]
        V += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
      }
    return V
  }
  it('a twisted (diamond) tier splits sides into outward triangles and closes', async () => {
    const { buildObject, regularFootprint } = await import('../object3d')
    const n = 8
    const b = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: n, topWidth: 0, roofHeight: 0, top: true, bottom: true, footprint: regularFootprint(n, 2), tiers: [{ height: 3, scale: 1, twist: 180 / n }] })
    const faces = b.shape.object!.faces
    expect(faces.length).toBe(2 * n + 2)
    expect(faces.filter((f) => f.xyz.length === 3).length).toBe(2 * n)
    expect(vol(faces)).toBeGreaterThan(0)
    // a twisted band is a prismatoid: V = h/6 (A0 + 4 Amid + A1), its middle section a 2n-gon
    const R = 2 / (2 * Math.sin(Math.PI / n))
    const A0 = 0.5 * n * R * R * Math.sin((2 * Math.PI) / n)
    const r = R * Math.cos(Math.PI / (2 * n))
    const Am = 0.5 * 2 * n * r * r * Math.sin((2 * Math.PI) / (2 * n))
    expect(vol(faces)).toBeCloseTo((3 / 6) * (2 * A0 + 4 * Am), 4)
    expect(b.overlaps).toBe(false)
  })

  it('a 16-panel bell with six rows and a diamond band lies flat without overlaps', async () => {
    const { buildObject, profileTiers, regularFootprint } = await import('../object3d')
    const tiers = profileTiers('bell', { rows: 6, height: 8, topScale: 0.35, diamond: false, sides: 16 })
    expect(tiers.length).toBe(6)
    const b = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: 16, topWidth: 0, roofHeight: 0, top: false, bottom: false, footprint: regularFootprint(16, 1.5), tiers })
    expect(b.overlaps).toBe(false)
    expect(b.shape.object!.faces.length).toBe(96)
    const d = profileTiers('dome', { rows: 4, height: 6, topScale: 0.3, diamond: true, sides: 12 })
    const b2 = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: 12, topWidth: 0, roofHeight: 0, top: false, bottom: false, footprint: regularFootprint(12, 1.5), tiers: d })
    expect(b2.shape.object!.faces.filter((f) => f.xyz.length === 3).length).toBe(12 * 2 * 4)
    expect(b2.overlaps).toBe(false)
  })
})

describe('layouts in separate parts', () => {
  it('a wide bell is laid out in parts that do not overlap, and every face is still a piece', async () => {
    const { buildObject, profileTiers, regularFootprint } = await import('../object3d')
    const b = buildObject({ kind: 'custom', width: 0, depth: 0, height: 0, sides: 16, topWidth: 0, roofHeight: 0, top: false, bottom: false, footprint: regularFootprint(16, 1.5), tiers: profileTiers('bell', { rows: 6, height: 8, topScale: 0.35, diamond: false, sides: 16 }) })
    expect(b.overlaps).toBe(false)
    const panel = panelOf(b.width, b.height, b.shape)
    expect(panel.polys.length).toBe(b.parts)
    const r = detectPieces(b.width, b.height, panel.folds, { outline: panel.lines })
    expect(r.pieces.length).toBe(96)
  })
})
