import { beforeAll, describe, expect, it } from 'vitest'
import { FLOOR } from '../features/frame'
import { refRegion, regionsOn } from '../features/regions'
import { refFace } from '../features/refs'
import { runFeature } from '../features/run'
import type { Feature, FeatureBody } from '../features/types'
import { fieldsOf, setField } from '../features/describe'
import { edgeKey, faceVerts } from '../mesh/mesh'
import { newell, rotateAbout, vdot } from '../mesh/v3'
import { readMesh } from '../model/fileFormat'
import type { Hardware, Mesh, V3 } from '../model/types'
import { loadSolid } from '../solid/engine'
import { hardwareList, onCorner, onEdge, onFace, spotsOf, KINDS, HARDWARE } from './hardware'
import { hangerSpots } from './panel'
import { hardwareSolids } from './shapes'

beforeAll(() => loadSolid())
let n = 0
const run = (m: Mesh, f: FeatureBody) => {
  const r = runFeature(m, { ...f, key: `k${++n}` } as Feature, {})
  if ('error' in r) throw new Error(r.error)
  return r.mesh
}
const pull = (m: Mesh, d: number) => {
  const s = m.sketches![m.sketches!.length - 1]
  const r = regionsOn(m, s.frame).filter((x) => x.curves.includes(s.id)).sort((a, b) => a.area - b.area)[0]
  return run(m, { kind: 'pull', regions: [refRegion(r, m.sketches!)], d, extent: { to: 'distance' }, op: 'auto', seam: false })
}
/** a box w by 4 by h, its middle over the origin */
const box = (w = 6, h = 4) => {
  const m = run({ verts: [], faces: [] }, { kind: 'sketch', on: null, sketch: { name: 'Drawing', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w, h: 4 } } })
  return pull(m, h)
}
const facing = (m: Mesh, d: V3) => m.faces.find((f) => vdot(newell(faceVerts(m, f)), d) > 0.999)!
const TOP: V3 = [0, 1, 0], FRONT: V3 = [0, 0, 1]
const topEdge = (m: Mesh) => {
  const f = facing(m, FRONT)
  const i = f.loop.findIndex((v, k) => m.verts[v][1] > 3.9 && m.verts[f.loop[(k + 1) % f.loop.length]][1] > 3.9)
  return edgeKey(f.loop[i], f.loop[(i + 1) % f.loop.length])
}
const item = (kind: Hardware['kind'], on: Pick<Hardware, 'at' | 'face' | 'p' | 't'>, more: Partial<Hardware> = {}): Omit<Hardware, 'id'> => ({ kind, ...on, size: HARDWARE[kind].size, finish: 'brass', count: 1, length: 6, ...more })
const near = (a: V3, b: V3) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 4))

describe('hardware', () => {
  it('spaces hinges along an edge, a leaf on each face', () => {
    const m = box()
    const h = run(m, { kind: 'hardware', item: item('hinge', onEdge(m, facing(m, FRONT), topEdge(m), 0.5), { count: 2 }) })
    const s = spotsOf(h, h.hardware![0])!
    expect(s.map((x) => x.o[0]).sort((a, b) => a - b)).toEqual([expect.closeTo(-1.5), expect.closeTo(1.5)])
    near(s[0].a, [0, -1, 0])
    near(s[0].b!, [0, 0, -1])
    expect(h.faces).toEqual(m.faces)
  })
  it('puts one where the edge was clicked, whichever way the edge runs', () => {
    const m = box(), k = topEdge(m)
    const [a, b] = k.split('-').map(Number).map((v) => m.verts[v])
    const [s] = spotsOf(m, { id: 'x', ...item('clasp', onEdge(m, facing(m, FRONT), k, 0.2)) })!
    expect(s.o[0]).toBeCloseTo(a[0] + (b[0] - a[0]) * 0.2)
  })
  it('keeps its place when the box is resized', () => {
    const at = (m: Mesh) => onCorner(m, facing(m, TOP), m.verts.findIndex((v) => v[0] > 0 && v[1] > 1 && v[2] > 0))
    const small = box()
    const on = at(small), big = box(10, 7)
    // re-run, the face has the same name
    const [s] = spotsOf(big, { id: 'x', ...item('hanger', { ...on, face: { ...on.face, id: facing(big, TOP).id } }) })!
    near(s.o, [5, 7, 2])
  })
  it('puts feet at every bottom corner, reaching down', () => {
    const m = box(), f = facing(m, FRONT)
    const v = f.loop.find((x) => m.verts[x][1] < 0.1)!
    const h = run(m, { kind: 'hardware', item: item('foot', onCorner(m, f, v), { all: true }) })
    expect(spotsOf(h, h.hardware![0])).toHaveLength(4)
    expect(hardwareList(h)).toEqual([{ name: 'Feet', detail: '1/2" across, brass', count: 4 }])
    const ys = hardwareSolids(h)!.pos.filter((_, i) => i % 3 === 1)
    expect(Math.min(...ys)).toBeLessThan(-0.4)
  })
  it('hangs straight up from the top', () => {
    const m = box()
    const h = run(m, { kind: 'hardware', item: item('chain', onEdge(m, facing(m, TOP), topEdge(m), 0.5), { length: 8 }) })
    const ys = hardwareSolids(h)!.pos.filter((_, i) => i % 3 === 1)
    expect(Math.max(...ys)).toBeGreaterThan(4 + 7.4)
    expect(Math.max(...ys)).toBeLessThan(4 + 9)
  })
  it('stays on through later cuts, and comes off', () => {
    const m = box(), f = facing(m, TOP)
    let h = run(m, { kind: 'hardware', item: item('knob', onFace(m, f, [0, 4, 0])) })
    const g = facing(h, FRONT)
    h = run(h, { kind: 'sketch', on: refFace(h, g), sketch: { name: 'Drawing', frame: FLOOR, curve: { kind: 'rect', x: -1, y: -1, w: 1, h: 1 } } })
    h = pull(h, -1)
    expect(h.faces.length).toBeGreaterThan(6)
    near(spotsOf(h, h.hardware![0])![0].o, [0, 4, 0])
    expect(run(h, { kind: 'unhardware', ids: [h.hardware![0].id] }).hardware).toEqual([])
  })
  it('goes round with a part that is turned', () => {
    const m = box(), f = facing(m, FRONT), k = topEdge(m)
    const v = f.loop.find((x) => m.verts[x][1] > 3.9 && m.verts[x][0] > 0)!
    let h = m
    for (const x of [item('lock', onEdge(m, f, k, 0.2)), item('hanger', onCorner(m, f, v)), item('handle', onFace(m, f, [1, 3, 2]))]) h = run(h, { kind: 'hardware', item: x })
    const was = h.hardware!.map((x) => spotsOf(h, x)![0])
    for (const [axis, angle] of [[2, 90], [2, 180], [0, 90], [1, 133]] as const) {
      const t = run(h, { kind: 'move', body: null, d: [1, 2, 3], turn: { axis, angle }, scale: 1 })
      const now = t.hardware!.map((x) => spotsOf(t, x)![0])
      const map = (p: V3) => { const c: V3 = [0, 2, 0], r = rotateAbout(p, c, ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[])[axis], (angle * Math.PI) / 180); return [r[0] + 1, r[1] + 2, r[2] + 3] as V3 }
      now.forEach((s, i) => near(s.o, map(was[i].o)))
      if (axis === 2) expect(Math.abs(vdot(now[2].u, rotateAbout(was[2].u, [0, 0, 0], [0, 0, 1], (angle * Math.PI) / 180)))).toBeCloseTo(1)
    }
  })
  it('brings chains from every corner to one ring', () => {
    const m = box(), f = facing(m, TOP)
    const s = spotsOf(m, { id: 'x', ...item('chain', onCorner(m, f, f.loop[0]), { all: true, length: 8 }) })!
    expect(s).toHaveLength(4)
    const tops = s.map((x) => x.o.map((o, i) => o + x.up[i] * x.to!) as V3)
    tops.forEach((p) => near(p, tops[0]))
    expect(s[0].to).toBeCloseTo(8)
  })
  it('is saved and read back, dropping what makes no sense', () => {
    const m = box()
    const h = run(m, { kind: 'hardware', item: item('lock', onEdge(m, facing(m, FRONT), topEdge(m), 0.3), { finish: 'copper' }) })
    const back = readMesh(JSON.parse(JSON.stringify(h)))!
    expect(back.hardware).toEqual(h.hardware)
    expect(readMesh({ ...h, hardware: [{ ...h.hardware![0], kind: 'rocket' }, 3] })!.hardware).toEqual([])
  })
  it('draws every kind with sound numbers and changes from its card', () => {
    const m = box(), f = facing(m, FRONT)
    for (const kind of KINDS) {
      const w = HARDWARE[kind].where[0]
      const on = w === 'edge' ? onEdge(m, f, topEdge(m), 0.5) : w === 'corner' ? onCorner(m, f, f.loop[0]) : onFace(m, f, [0, 2, 2])
      const feat = { kind: 'hardware', key: 'q', item: item(kind, on) } as Feature
      const s = hardwareSolids({ ...m, hardware: [{ ...item(kind, on), id: 'q' }] })!
      expect(s.pos.every(Number.isFinite) && s.col.every(Number.isFinite)).toBe(true)
      expect(s.col.length / 4).toBe(s.pos.length / 3)
      for (const x of fieldsOf(feat)) if (x.type === 'in') expect(fieldsOf(setField(feat, x.key, 2)).find((y) => y.key === x.key)!.value).toBe(2)
    }
  })
  it('sits on the top of a flat panel, arched or not', () => {
    const p = { width: 10, height: 12, hangers: { kind: 'ring' as const, count: 2, inset: 1, size: 0.5 } }
    expect(hangerSpots(p)).toEqual([{ x: 1, y: 0 }, { x: 9, y: 0 }])
    const arch = hangerSpots({ ...p, shape: { kind: 'arch', rise: 5 } })
    expect(arch[0].y).toBeGreaterThan(1.8)
    expect(arch[0].y).toBeCloseTo(arch[1].y, 2)
    expect(hangerSpots({ ...p, hangers: { ...p.hangers, count: 1 }, shape: { kind: 'arch', rise: 5 } })[0].y).toBeCloseTo(0, 2)
  })
})
