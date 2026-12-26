import { beforeAll, describe, expect, it } from 'vitest'
import { checkMesh, faceVerts } from '../mesh/mesh'
import { gapsOf } from '../mesh/gaps'
import { newell, vdot } from '../mesh/v3'
import type { Mesh, Pt, Sketch, SketchCurve, V3 } from '../model/types'
import { isClosed, volume } from '../solid/boolean'
import { loadSolid } from '../solid/engine'
import { curvePoints, curveProblem, mirrorCurve, offsetPoints, trimAt } from './curves'
import { fieldsOf, setField } from './describe'
import { FLOOR } from './frame'
import { refRegion, regionsOn } from './regions'
import { refFace } from './refs'
import { runFeature } from './run'
import type { Feature, FeatureBody } from './types'

beforeAll(() => loadSolid())
const area = (p: Pt[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2
let n = 0
const run = (m: Mesh, f: FeatureBody) => {
  const r = runFeature(m, { ...f, key: `k${++n}` } as Feature, {})
  if ('error' in r) throw new Error(r.error)
  return r.mesh
}
const EMPTY: Mesh = { verts: [], faces: [] }
const draw = (m: Mesh, curve: SketchCurve, face?: V3) => {
  const f = face && m.faces.find((x) => vdot(newell(faceVerts(m, x)), face) > 0.999)
  return run(m, { kind: 'sketch', on: f ? refFace(m, f) : null, sketch: { name: 'Drawing', frame: FLOOR, curve } })
}
const pull = (m: Mesh, d: number) => {
  const s = m.sketches![m.sketches!.length - 1]
  const r = regionsOn(m, s.frame).filter((x) => x.curves.includes(s.id)).sort((a, b) => a.area - b.area)[0]
  return run(m, { kind: 'pull', regions: [refRegion(r, m.sketches!)], d, extent: { to: 'distance' }, op: 'auto', seam: false })
}
const rect: SketchCurve = { kind: 'rect', x: 0, y: 0, w: 4, h: 2 }

describe('drawn shapes', () => {
  it('an arc meets its ends and reaches its height on the right side', () => {
    const p = curvePoints({ kind: 'arc', a: { x: -1, y: 0 }, b: { x: 1, y: 0 }, bulge: 0.5, sides: 8 })
    expect([p[0], p[8]]).toEqual([{ x: -1, y: 0 }, { x: 1, y: 0 }])
    expect(p[4].x).toBeCloseTo(0)
    expect(p[4].y).toBeCloseTo(0.5)
    expect(curvePoints({ kind: 'arc', a: { x: -1, y: 0 }, b: { x: 1, y: 0 }, bulge: -3, sides: 8 })[4].y).toBeCloseTo(-3)
  })
  it('a slot has round ends', () => {
    const p = curvePoints({ kind: 'slot', a: { x: -2, y: 0 }, b: { x: 2, y: 0 }, w: 2, sides: 16 })
    expect(area(p)).toBeGreaterThan(8 + 3.1)
    expect(area(p)).toBeLessThan(8 + Math.PI)
    expect(Math.max(...p.map((q) => q.x))).toBeCloseTo(3)
  })
  it('rounded corners take off what they should, and no more than fits', () => {
    expect(area(curvePoints({ ...rect, round: 0.5, sides: 16 } as SketchCurve))).toBeCloseTo(8 - (4 - Math.PI) * 0.25, 2)
    const full = curvePoints({ ...rect, round: 50, sides: 16 } as SketchCurve)
    expect(area(full)).toBeGreaterThan(0)
    expect(Math.max(...full.map((q) => Math.abs(q.x)))).toBeCloseTo(2)
  })
  it('a smooth curve goes through its points', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 3, y: 1 }, { x: 4, y: 3 }]
    const p = curvePoints({ kind: 'curve', pts, closed: false, sides: 4 })
    expect(p.length).toBe(13)
    for (const [i, q] of pts.entries()) expect(p[i * 4]).toEqual(q)
  })
  it('offsets go in and out, drop sides that vanish, and say when it’s too far', () => {
    const ps = curvePoints(rect)
    expect(area(offsetPoints(ps, true, -0.5)!)).toBeCloseTo(3)
    expect(area(offsetPoints(ps, true, 0.5)!)).toBeCloseTo(15)
    expect(offsetPoints(ps, true, -1.2)).toBeNull()
    expect(area(offsetPoints([...ps].reverse(), true, -0.5)!)).toBeCloseTo(-3)
    const cut = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3.9 }, { x: 3.9, y: 4 }, { x: 0, y: 4 }]
    expect(offsetPoints(cut, true, -1)!.length).toBe(4)
    expect(curveProblem({ kind: 'offset', of: rect, d: -3 })).toMatch(/too far/)
    expect(offsetPoints([{ x: 0, y: 0 }, { x: 3, y: 0 }], false, 1)).toEqual([{ x: 0, y: 1 }, { x: 3, y: 1 }])
  })
  it('mirroring gives every kind of shape mirrored points', () => {
    const a = { x: 1, y: 0.5 }, b = { x: 3, y: 1 }
    const all: SketchCurve[] = [{ ...rect, x: 3 } as SketchCurve, { kind: 'poly', x: 2, y: 1, r: 1, sides: 5, turn: 20 }, { kind: 'arc', a, b, bulge: 0.4, sides: 5 }, { kind: 'slot', a, b, w: 0.5, sides: 4 }, { kind: 'curve', pts: [a, b, { x: 4, y: 4 }], closed: false, sides: 3 }, { kind: 'offset', of: { kind: 'arc', a, b, bulge: 0.4, sides: 5 }, d: 0.2 }]
    for (const c of all) for (const way of ['x', 'y'] as const) {
      const got = curvePoints(mirrorCurve(c, way))
      for (const p of curvePoints(c)) {
        const w = way === 'x' ? { x: -p.x, y: p.y } : { x: p.x, y: -p.y }
        expect(got.some((q) => Math.hypot(q.x - w.x, q.y - w.y) < 1e-6)).toBe(true)
      }
    }
  })
  it('settings on the card change the shape', () => {
    const f = { kind: 'sketch', key: 'a', on: null, sketch: { name: '', frame: FLOOR, curve: { kind: 'arc', a: { x: 0, y: 0 }, b: { x: 2, y: 0 }, bulge: 1, sides: 6 } } } as Feature
    expect(fieldsOf(f).map((x) => x.key)).toContain('bulge')
    const g = setField(setField(f, 'bx', 5), 'bulge', 2)
    expect(g.kind === 'sketch' && g.sketch.curve).toMatchObject({ b: { x: 5, y: 0 }, bulge: 2 })
  })
})

describe('new shapes as solids', () => {
  const shapes: [string, SketchCurve][] = [
    ['slot', { kind: 'slot', a: { x: -1, y: 0 }, b: { x: 1, y: 0 }, w: 1, sides: 4 }],
    ['rounded', { kind: 'rect', x: 0, y: 0, w: 2, h: 1.5, round: 0.25, sides: 3 }],
    ['smooth', { kind: 'curve', pts: [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }], closed: true, sides: 3 }],
    ['offset', { kind: 'offset', of: { kind: 'poly', x: 0, y: 0, r: 1.5, sides: 8, turn: 0 }, d: -0.5 }],
  ]
  it.each(shapes)('a %s cut into the front of a box takes out its own area', (_, curve) => {
    const box = pull(draw(EMPTY, { kind: 'rect', x: 0, y: 0, w: 6, h: 4 }), 5)
    const m = pull(draw(box, curve, [0, 0, 1]), -1)
    expect(isClosed(m)).toBe(true)
    expect(volume(m)).toBeCloseTo(120 - Math.abs(area(curvePoints(curve))), 3)
    expect(checkMesh(m).filter((i) => i.severity === 'error')).toEqual([])
  })
})

describe('trim', () => {
  const sk = (id: string, curve: SketchCurve): Sketch => ({ id, name: '', frame: FLOOR, curve })
  const line = (...pts: Pt[]): SketchCurve => ({ kind: 'path', pts, closed: false })
  it('takes the middle of a line out between two others', () => {
    const s = sk('a', line({ x: -4, y: 0 }, { x: 4, y: 0 }))
    const m: Mesh = { ...EMPTY, sketches: [s, sk('b', line({ x: -1, y: -2 }, { x: -1, y: 2 })), sk('c', line({ x: 1, y: -2 }, { x: 1, y: 2 }))] }
    expect(trimAt(m, s, { x: 0, y: 0.1 })).toEqual({ gone: [{ x: -1, y: 0 }, { x: 1, y: 0 }], left: [[{ x: -4, y: 0 }, { x: -1, y: 0 }], [{ x: 1, y: 0 }, { x: 4, y: 0 }]] })
    const r = run(m, { kind: 'trim', sketch: 'a', at: { x: 0, y: 0 } })
    expect(r.sketches!.filter((x) => !x.used).length).toBe(4)
  })
  it('opens a closed shape where another crosses it, wherever its first corner is', () => {
    const s = sk('a', rect)
    const m: Mesh = { ...EMPTY, sketches: [s, sk('b', line({ x: 0, y: -3 }, { x: 0, y: 3 }))] }
    for (const side of [-1, 1]) {
      const { gone, left } = trimAt(m, s, { x: side * 2, y: 0 })
      const len = (p: Pt[]) => p.slice(1).reduce((t, q, i) => t + Math.hypot(q.x - p[i].x, q.y - p[i].y), 0)
      expect(left.length).toBe(1)
      expect(len(gone)).toBeCloseTo(6)
      expect(len(left[0])).toBeCloseTo(6)
      expect(left[0].every((p) => p.x * side < 1e-6)).toBe(true)
    }
  })
  it('takes the whole of something nothing crosses', () => {
    const s = sk('a', rect)
    expect(trimAt({ ...EMPTY, sketches: [s] }, s, { x: 2, y: 0 }).left).toEqual([])
  })
})

describe('places with no glass', () => {
  const box = () => pull(draw(EMPTY, { kind: 'rect', x: 0, y: 0, w: 6, h: 4 }), 5)
  it('a closed box has none; an open face and a missing face are one each', () => {
    const m = box()
    expect(gapsOf(m)).toEqual([])
    expect(gapsOf({ ...m, faces: m.faces.map((f, i) => (i ? f : { ...f, open: true })) }).length).toBe(1)
    const gone = gapsOf({ ...m, faces: m.faces.slice(1) })
    expect(gone.length).toBe(1)
    expect(gone[0].length).toBe(4)
  })
})
