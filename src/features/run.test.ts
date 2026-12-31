import { beforeAll, describe, expect, it } from 'vitest'
import { objectJoints } from '../geometry/assembly'
import { newProject } from '../model/defaults'
import { applyObject, meshParams } from '../store/features'
import type { Mesh, V3 } from '../model/types'
import { checkMesh, edgeAngle, edgeCorner, edges, edgeEnds, faceVerts, flatness, meshBounds, weld } from '../mesh/mesh'
import { primitive } from '../mesh/shapes'
import { newell, vdot, vnorm } from '../mesh/v3'
import { isClosed, volume } from '../solid/boolean'
import { loadSolid } from '../solid/engine'
import { stitch } from '../solid/stitch'
import { FLOOR } from './frame'
import { bodyIds, bodyName, refEdge, refFace } from './refs'
import { refRegion, regionsOn } from './regions'
import { runFeature } from './run'
import { closeRims } from './solids'
import type { Feature, FeatureBody, RunResult } from './types'

beforeAll(async () => void (await loadSolid()))

const EMPTY: Mesh = { verts: [], faces: [] }
let k = 0
const run = (m: Mesh, f: FeatureBody, src?: (key: string) => { mesh: Mesh; feature: Feature } | null): RunResult & { feature: Feature } => {
  const feature = { ...f, key: `x${++k}` } as Feature
  const r = runFeature(m, feature, { source: src })
  if ('error' in r) throw new Error(r.error)
  return { ...r, feature }
}
const face = (m: Mesh, n: V3) => {
  const f = m.faces.filter((x) => vdot(newell(faceVerts(m, x)), n) > 0.999)
  if (!f.length) throw new Error('no such face')
  return f.sort((a, b) => vdot(m.verts[b.loop[0]], n) - vdot(m.verts[a.loop[0]], n))[0]
}
const ref = (m: Mesh, n: V3) => refFace(m, face(m, n))
const rect = (m: Mesh, on: V3 | null, x: number, y: number, w: number, h: number) => run(m, { kind: 'sketch', on: on && ref(m, on), sketch: { name: 'Rectangle', frame: FLOOR, curve: { kind: 'rect', x, y, w, h } } }).mesh
const line = (m: Mesh, on: V3, pts: [number, number][]) => run(m, { kind: 'sketch', on: ref(m, on), sketch: { name: 'Line', frame: FLOOR, curve: { kind: 'path', closed: false, pts: pts.map(([x, y]) => ({ x, y })) } } }).mesh
const region = (m: Mesh, i = 0) => {
  const s = m.sketches![m.sketches!.length - 1]
  const rs = regionsOn(m, s.frame).filter((r) => r.curves.includes(s.id)).sort((a, b) => a.area - b.area)
  return refRegion(rs[i], m.sketches!)
}
const pull = (m: Mesh, d: number, o: Partial<Extract<FeatureBody, { kind: 'pull' }>> = {}) => run(m, { kind: 'pull', regions: [region(m)], d, extent: { to: 'distance' }, op: 'auto', seam: false, ...o })
const box = (w: number, d: number, h: number) => pull(rect(EMPTY, null, 0, 0, w, d), h).mesh
const pullFace = (m: Mesh, n: V3, d: number, o: Partial<Extract<FeatureBody, { kind: 'pull' }>> = {}) => run(m, { kind: 'pull', faces: [ref(m, n)], d, extent: { to: 'distance' }, op: 'auto', seam: false, ...o })
const flat = (m: Mesh) => m.faces.every((f) => flatness(faceVerts(m, f)) < 1e-5)
const sound = (m: Mesh, vol?: number) => {
  expect(isClosed(m)).toBe(true)
  expect(flat(m)).toBe(true)
  expect(checkMesh(m).filter((i) => ['crossing', 'doubled', 'flipped', 'nonmanifold'].includes(i.kind))).toEqual([])
  if (vol !== undefined) expect(volume(m)).toBeCloseTo(vol, 3)
}
const UP: V3 = [0, 1, 0], FRONT: V3 = [0, 0, 1], RIGHT: V3 = [1, 0, 0], BACK: V3 = [0, 0, -1]

describe('push and pull', () => {
  it('a drawn rectangle pulled up is a box', () => {
    const m = box(6, 4, 8)
    sound(m, 192)
    expect(m.faces.length).toBe(6)
    expect(meshBounds(m).max).toEqual([3, 8, 2])
  })
  it('a face pulled out grows the box with no seam, and keeps its name', () => {
    const m = box(6, 4, 8)
    const id = face(m, UP).id
    const r = pullFace(m, UP, 2)
    sound(r.mesh, 240)
    expect(r.mesh.faces.length).toBe(6)
    expect(face(r.mesh, UP).id).toBe(id)
    expect(r.op).toBe('join')
    expect(pullFace(m, UP, 2, { seam: true }).mesh.faces.length).toBe(10)
    const down = pullFace(m, UP, -2)
    sound(down.mesh, 144)
    expect(face(down.mesh, UP).id).toBe(id)
  })
  it('an L made by pulling has 8 faces', () => {
    const m = pull(rect(box(4, 4, 4), UP, -1, 0, 2, 4), 4).mesh
    sound(m, 96)
    expect(m.faces.length).toBe(8)
  })
  it('a shape drawn on a wall joins outward, cuts inward, and makes a hole past the far side', () => {
    const m = rect(box(6, 6, 6), FRONT, 0, 0, 2, 2)
    const out = pull(m, 1)
    expect(out.op).toBe('join')
    sound(out.mesh, 220)
    const dent = pull(m, -1)
    expect(dent.op).toBe('cut')
    sound(dent.mesh, 212)
    const hole = pull(m, -9)
    sound(hole.mesh, 216 - 24)
    expect(hole.mesh.faces.length).toBe(16)
    sound(pull(m, -1, { extent: { to: 'all' } }).mesh, 216 - 24)
  })
  it('stops level with another face', () => {
    const m = pull(rect(box(8, 4, 4), UP, -3, 0, 2, 4), 5).mesh
    const low = m.faces.find((f) => vdot(newell(faceVerts(m, f)), UP) > 0.99 && Math.abs(m.verts[f.loop[0]][1] - 4) < 1e-6)!
    const r = run(m, { kind: 'pull', faces: [refFace(m, low)], d: 1, extent: { to: 'face', face: ref(m, UP) }, op: 'auto', seam: false })
    sound(r.mesh, 8 * 4 * 9)
    expect(r.mesh.faces.length).toBe(6)
  })
  it('works on faces at any angle', () => {
    for (const name of ['pyramid', 'frustum', 'prism'] as const) {
      const m = closeRims(primitive(name))!
      for (const f of m.faces) for (const d of [0.5, -0.3]) {
        const r = run(m, { kind: 'pull', faces: [refFace(m, f)], d, extent: { to: 'distance' }, op: 'auto', seam: false })
        expect(isClosed(r.mesh)).toBe(true)
        expect(flat(r.mesh)).toBe(true)
        expect(volume(r.mesh) - volume(m) > 0).toBe(d > 0)
      }
    }
  })
  it('several faces at once, and drawings with a ring', () => {
    const m = box(4, 4, 4)
    sound(run(m, { kind: 'pull', faces: [ref(m, FRONT), ref(m, UP)], d: 1, extent: { to: 'distance' }, op: 'auto', seam: false }).mesh)
    const two = rect(rect(EMPTY, null, 0, 0, 6, 6), null, 0, 0, 2, 2)
    const ring = regionsOn(two, FLOOR).find((r) => r.holes.length)!
    const r = run(two, { kind: 'pull', regions: [refRegion(ring, two.sketches!)], d: 3, extent: { to: 'distance' }, op: 'auto', seam: false })
    sound(r.mesh, (36 - 4) * 3)
    // the middle square can still be pulled
    expect(r.mesh.sketches!.filter((s) => !s.used).length).toBe(1)
  })
})

describe('openings, ridges, slices', () => {
  it('cuts a window in an open lampshade', () => {
    const shade = primitive('frustum')
    const open: Mesh = { ...shade, faces: shade.faces.filter((f) => Math.abs(newell(faceVerts(shade, f))[1]) < 0.99) }
    expect(isClosed(open)).toBe(false)
    const f = open.faces[0]
    const drawn = run(open, { kind: 'sketch', on: refFace(open, f), sketch: { name: 'Rectangle', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 0.8, h: 0.8 } } }).mesh
    const r = run(drawn, { kind: 'imprint', regions: [region(drawn)], sketches: [], as: 'opening' })
    expect(r.mesh.faces.filter((x) => x.open).length).toBe(1)
    expect(r.mesh.faces.filter((x) => !x.open).length).toBe(open.faces.length + 3)
    expect(flat(r.mesh)).toBe(true)
    // and cutting into the solid works too, with the rims marked open
    const cut = pull(drawn, -0.4)
    expect(cut.op).toBe('cut')
    expect(isClosed(cut.mesh)).toBe(true)
    expect(cut.mesh.faces.filter((x) => x.open).length).toBe(2)
  })
  it('a line across the top lifted into a pitched roof', () => {
    const m = line(box(6, 4, 8), UP, [[-3, 0], [3, 0]])
    const r = run(m, { kind: 'ridge', sketch: m.sketches![m.sketches!.length - 1].id, d: 3 })
    sound(r.mesh, 192 + 0.5 * 4 * 3 * 6)
    expect(r.mesh.faces.length).toBe(7)
    expect(r.note).toBeUndefined()
  })
  it('a line short of the edges makes a hipped roof', () => {
    const m = line(box(8, 4, 4), UP, [[-2, 0], [2, 0]])
    const r = run(m, { kind: 'ridge', sketch: m.sketches![m.sketches!.length - 1].id, d: 2 })
    sound(r.mesh)
    expect(r.mesh.faces.length).toBe(9)
  })
  it('slices: a glass seam, one side, or two parts', () => {
    const m = box(4, 4, 6)
    const o: V3 = [0, 2, 0]
    const s = (keep: 'seam' | 'both' | 'above' | 'below', n: V3 = UP) => run(m, { kind: 'slice', o, n, keep, open: false, body: null }).mesh
    sound(s('seam'), 96)
    expect(s('seam').faces.length).toBe(10)
    sound(s('above'), 64)
    sound(s('below'), 32)
    const two = s('both', [0.3, 1, 0.1])
    expect(new Set(two.faces.map((f) => f.body ?? '')).size).toBe(2)
    expect(volume(two)).toBeCloseTo(96, 4)
    expect(two.bodies!.length).toBe(2)
  })
})

describe('parts, repeats, edges', () => {
  it('adds shapes joined where they touch, apart where they don’t, and combines parts', () => {
    const m = box(4, 4, 4)
    const add = (at: V3, op: 'auto' | 'new' = 'auto') => run(m, { kind: 'shape', name: 'Cube', mesh: primitive('cube'), at, op })
    expect(add([0, 4, 0]).op).toBe('join')
    sound(add([0, 4, 0]).mesh)
    const apart = add([12, 0, 0])
    expect(apart.op).toBe('new')
    expect(apart.mesh.bodies!.at(-1)!.name).toBe('Cube')
    const sep = add([0, 4, 0], 'new').mesh
    const ids = [...new Set(sep.faces.map((f) => f.body ?? ''))]
    expect(ids.length).toBe(2)
    const joined = run(sep, { kind: 'combine', target: ids[0], tools: [ids[1]], op: 'join', keep: false }).mesh
    sound(joined, volume(sep))
    expect(new Set(joined.faces.map((f) => f.body ?? '')).size).toBe(1)
  })
  it('repeats a window round a box, and in a row, and mirrored', () => {
    const base = rect(box(6, 6, 6), FRONT, 0, 0, 2, 2)
    const cut = pull(base, -0.5)
    const src = () => ({ mesh: base, feature: cut.feature })
    const r = run(cut.mesh, { kind: 'repeat', of: cut.feature.key, how: 'round', axis: 1, count: 4, gap: 0 }, src)
    sound(r.mesh, 216 - 4 * 2)
    sound(run(cut.mesh, { kind: 'repeat', of: cut.feature.key, how: 'mirror', axis: 2, count: 2, gap: 0 }, src).mesh, 216 - 4)
    const b2 = rect(box(12, 4, 6), FRONT, -4, 0, 2, 2)
    const c2 = pull(b2, -0.5)
    sound(run(c2.mesh, { kind: 'repeat', of: c2.feature.key, how: 'row', axis: 0, count: 3, gap: 4 }, () => ({ mesh: b2, feature: c2.feature })).mesh, 288 - 6)
    sound(run(box(4, 4, 4), { kind: 'repeat', of: null, how: 'mirror', axis: 0, count: 2, gap: 0 }).mesh, 128)
  })
  it('bevels edges that meet', () => {
    const m = box(4, 4, 4)
    const top = [...edges(m).keys()].filter((e) => edgeEnds(e).every((v) => m.verts[v][1] > 3.9))
    expect(top.length).toBe(4)
    const r = run(m, { kind: 'bevel', edges: top.map((e) => refEdge(m, e)), w: 0.5 })
    sound(r.mesh)
    expect(r.mesh.faces.length).toBe(10)
    const all = run(m, { kind: 'bevel', edges: [...edges(m).keys()].map((e) => refEdge(m, e)), w: 0.5 })
    sound(all.mesh)
    expect(all.mesh.faces.length).toBe(18)
    // an inside corner is filled
    const L = pull(rect(box(4, 4, 4), UP, -1, 0, 2, 4), 4).mesh
    const inner = [...edges(L).keys()].find((e) => edgeEnds(e).every((v) => Math.abs(L.verts[v][0]) < 1e-6 && Math.abs(L.verts[v][1] - 4) < 1e-6))!
    sound(run(L, { kind: 'bevel', edges: [refEdge(L, inner)], w: 1 }).mesh, 96 + 2)
  })
  it('says what angle the glass meets at along an edge', () => {
    const all = (m: Mesh) => [...edges(m).keys()].map((e) => edgeAngle(m, e))
    const cube = box(4, 4, 4)
    expect(new Set(all(cube))).toEqual(new Set([90]))
    // one corner cut off flat: two edges of 135
    const up = [...edges(cube).keys()].find((e) => { const [a, b] = edgeEnds(e); return Math.abs(cube.verts[a][1] - cube.verts[b][1]) > 1 })!
    const cut = run(cube, { kind: 'bevel', edges: [refEdge(cube, up)], w: 1 }).mesh
    expect(all(cut).filter((a) => a === 135).length).toBe(2)
    // an L: its inside corner turns the other way
    const L = pull(rect(box(4, 4, 4), UP, -1, 0, 2, 4), 4).mesh
    expect(all(L).filter((a) => a === 270).length).toBe(1)
    // turning from the first piece through the inside by the angle reaches the second, as the arc is drawn
    for (const m of [cube, cut, L])
      for (const [e, info] of edges(m)) {
        const c = edgeCorner(m, e)!, a = (c.angle * Math.PI) / 180
        const end = c.from.map((x, i) => x * Math.cos(a) + c.inside[i] * Math.sin(a)) as V3
        const other = m.faces[info.faces[1]], n = newell(faceVerts(m, other)), at = m.verts[info.a]
        expect(Math.abs(vdot(end, n))).toBeLessThan(2e-3)
        expect(Math.max(...faceVerts(m, other).map((p) => vdot([p[0] - at[0], p[1] - at[1], p[2] - at[2]], end)))).toBeGreaterThan(0.5)
      }
    // no angle where a side has no glass
    const open = { ...cube, faces: cube.faces.map((f) => (f.id === face(cube, UP).id ? { ...f, open: true } : f)) }
    expect(all(open).filter((a) => a === null).length).toBe(4)
    // and it's the angle the assembly sheet gives
    for (const m of [cube, cut, L, open, primitive('geodome')]) {
      const made = applyObject(newProject(), meshParams(newProject(), m))
      if ('error' in made) throw new Error(made.error)
      const sheet = objectJoints(made.shape!.object!).flatMap((j) => (j.angle === null ? [] : [j.angle])).sort((a, b) => a - b)
      const here = all(m).filter((a) => a !== null).sort((a, b) => a - b)
      expect(here.length).toBe(sheet.length)
      here.forEach((a, i) => expect(Math.abs(a - sheet[i])).toBeLessThan(0.11))
    }
  })
  it('rounds edges in flat strips', () => {
    const m = box(4, 4, 4)
    const upright = [...edges(m).keys()].filter((e) => { const [a, b] = edgeEnds(e); return Math.abs(m.verts[a][1] - m.verts[b][1]) > 1 })
    // the strips lie along a circle that just touches both faces
    for (const flats of [1, 2, 3, 6]) {
      const r = run(m, { kind: 'bevel', edges: upright.map((e) => refEdge(m, e)), w: 1, flats })
      const arc = 1 - (flats * Math.sin(Math.PI / 2 / flats)) / 2
      sound(r.mesh, 64 - 4 * 4 * arc)
      expect(r.mesh.faces.length).toBe(6 + 4 * flats)
      expect(r.sel.length).toBe(4 * flats)
    }
    const top = [...edges(m).keys()].filter((e) => edgeEnds(e).every((v) => m.verts[v][1] > 3.9))
    const t = run(m, { kind: 'bevel', edges: top.map((e) => refEdge(m, e)), w: 0.75, flats: 3 })
    sound(t.mesh)
    expect(t.mesh.faces.length).toBe(18)
    sound(run(m, { kind: 'bevel', edges: [...edges(m).keys()].map((e) => refEdge(m, e)), w: 0.75, flats: 2 }).mesh)
    // an inside corner is filled, hollow side out
    const L = pull(rect(box(4, 4, 4), UP, -1, 0, 2, 4), 4).mesh
    const inner = [...edges(L).keys()].find((e) => edgeEnds(e).every((v) => Math.abs(L.verts[v][0]) < 1e-6 && Math.abs(L.verts[v][1] - 4) < 1e-6))!
    sound(run(L, { kind: 'bevel', edges: [refEdge(L, inner)], w: 1, flats: 2 }).mesh, 96 + 4 * (1 - Math.SQRT1_2))
  })
  it('a border fits any outline, or says it doesn’t', () => {
    const L = pull(rect(box(4, 4, 4), UP, -1, 0, 2, 4), 4).mesh
    const r = run(L, { kind: 'border', faces: [ref(L, FRONT)], w: 0.5 })
    sound(r.mesh, 96)
    expect(r.mesh.faces.length).toBe(14)
    expect(runFeature(L, { key: 'q', kind: 'border', faces: [ref(L, FRONT)], w: 1.5 })).toHaveProperty('error')
  })
  it('loft and revolve', () => {
    const a = rect(box(4, 4, 1), UP, 0, 0, 4, 4)
    const ra = region(a)
    const b = run(a, { kind: 'sketch', on: null, sketch: { name: 'Hexagon', frame: { ...FLOOR, o: [0, 6, 0] }, curve: { kind: 'poly', x: 0, y: 0, r: 1, sides: 6, turn: 0 } } }).mesh
    const r = run(b, { kind: 'loft', a: ra, b: region(b), op: 'auto' })
    sound(r.mesh)
    expect(r.op).toBe('join')
    const p = run(EMPTY, { kind: 'sketch', on: null, sketch: { name: 'Profile', frame: { o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] }, curve: { kind: 'path', closed: true, pts: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 2, y: 4 }, { x: 0, y: 6 }] } } }).mesh
    const t = run(p, { kind: 'revolve', region: region(p), axis: 'left', sides: 8, op: 'auto' })
    sound(t.mesh)
    expect(t.mesh.faces.length).toBe(17)
    expect(volume(t.mesh)).toBeGreaterThan(0)
  })
})

describe('any angle, any order', () => {
  it('80 random pulls and cuts on a turned model stay closed and flat', () => {
    let seed = 11
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    let done = 0, refused = 0
    for (let t = 0; t < 16; t++) {
      let m = run(box(6, 6, 6), { kind: 'move', body: null, d: [0.123, 1, 2.7], turn: { axis: (t % 3) as 0 | 1 | 2, angle: 17 + t * 7.3 }, scale: 1 }).mesh
      for (let s = 0; s < 5; s++) {
        const f = m.faces[Math.floor(rnd() * m.faces.length)]
        const key = `r${t}_${s}`
        const drawn = runFeature(m, { key: key + 'd', kind: 'sketch', on: refFace(m, f), sketch: { name: 'R', frame: FLOOR, curve: { kind: 'rect', x: 0, y: rnd() < 0.5 ? 0 : 0.5, w: 1 + rnd(), h: 1 + rnd() } } })
        if ('error' in drawn) throw new Error(drawn.error)
        const sk = drawn.mesh.sketches!.at(-1)!
        const rs = regionsOn(drawn.mesh, sk.frame, [sk]).filter((r) => r.curves.includes(sk.id))
        const best = rs.sort((a, b) => Math.hypot(a.at.x, a.at.y) - Math.hypot(b.at.x, b.at.y))[0]
        const r = runFeature(drawn.mesh, { key, kind: 'pull', regions: [refRegion(best, [sk])], d: rnd() < 0.5 ? 1 : -1, extent: { to: 'distance' }, op: 'auto', seam: false })
        if ('error' in r || !isClosed(r.mesh)) {
          refused++
          continue
        }
        done++
        expect(flat(r.mesh)).toBe(true)
        expect(checkMesh(r.mesh).filter((i) => i.kind === 'crossing' || i.kind === 'doubled')).toEqual([])
        m = r.mesh
      }
    }
    expect(done + refused).toBe(80)
    expect(refused).toBeLessThanOrEqual(4)
  }, 60000)
})

describe('the lantern', () => {
  const lantern = (w: number) => {
    const steps: string[] = []
    let m = box(w, 4, 8)
    m = pull(rect(m, FRONT, 0, 0, 3, 5), -0.5).mesh
    steps.push('window')
    m = line(m, UP, [[-w / 2, 0], [w / 2, 0]])
    m = run(m, { kind: 'ridge', sketch: m.sketches!.at(-1)!.id, d: 2 }).mesh
    return m
  }
  it('is built from a rectangle, a window and a ridge', () => {
    const m = lantern(6)
    sound(m, 192 - 7.5 + 24)
    expect(face(m, BACK)).toBeTruthy()
    expect(face(m, RIGHT)).toBeTruthy()
    expect(m.sketches!.every((s) => s.used)).toBe(true)
  })

  it('random runs of pulling, cutting, slicing, bevelling and joining stay closed, flat and unfoldable', () => {
    let seed = 5
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
    const p = newProject()
    let done = 0, refused = 0
    for (let t = 0; t < 12; t++) {
      let m = box(6, 5, 4)
      for (let s = 0; s < 6; s++) {
        const key = `q${t}_${s}`
        const at = (a: number) => (rnd() - 0.5) * a
        const which = Math.floor(rnd() * 4)
        const f = m.faces[Math.floor(rnd() * m.faces.length)]
        const e = [...edges(m).values()].filter((x) => vdot(newell(faceVerts(m, m.faces[x.faces[0]])), newell(faceVerts(m, m.faces[x.faces[1]]))) < 0.99)[0]
        const step: Feature = which === 0 ? { key, kind: 'pull', faces: [refFace(m, f)], d: rnd() < 0.6 ? 0.75 : -0.5, extent: { to: 'distance' }, op: 'auto', seam: false }
          : which === 1 ? { key, kind: 'slice', o: [at(3), 2 + at(2), at(3)], n: vnorm([at(1), at(1), at(1)]), keep: rnd() < 0.5 ? 'seam' : 'above', open: false, body: null }
            : which === 2 ? { key, kind: 'bevel', edges: [refEdge(m, `${e.a}-${e.b}`)], w: 0.25 }
              : { key, kind: 'shape', name: 'Box', mesh: primitive('cube'), at: [at(6), at(4) + 1, at(6)], op: rnd() < 0.5 ? 'join' : 'cut' }
        const r = runFeature(m, step)
        if ('error' in r || !r.mesh.faces.length || !isClosed(r.mesh)) {
          refused++
          continue
        }
        done++
        expect(flat(r.mesh), `${key} ${step.kind}`).toBe(true)
        expect(checkMesh(r.mesh).filter((i) => i.kind === 'crossing' || i.kind === 'doubled'), `${key} ${step.kind}`).toEqual([])
        const net = applyObject(p, meshParams(p, r.mesh))
        expect('error' in net, `${key} ${step.kind}`).toBe(false)
        m = r.mesh
      }
    }
    expect(refused).toBeLessThan(done / 4)
  }, 30000)
})

describe('parts that meet', () => {
  const LEFT: V3 = [-1, 0, 0]
  const parts = (m: Mesh) => new Set(m.faces.map((f) => f.body ?? '')).size
  const cube = (m: Mesh, at: V3, name = 'Cube') => run(m, { kind: 'shape', name, mesh: primitive('cube'), at, op: 'new' }).mesh
  /** a 4 × 4 × 4 box in the middle and another part of the same height 6" to its right */
  const pair = (h = 4) => {
    const a = box(4, 4, 4)
    const b = pull(rect(a, null, 8, 0, 4, 4), h, { op: 'new' }).mesh
    expect(parts(b)).toBe(2)
    return b
  }
  const right = (m: Mesh) => refFace(m, m.faces.filter((f) => !f.body).find((f) => vdot(newell(faceVerts(m, f)), RIGHT) > 0.999)!)
  const go = (m: Mesh, d: number, o = {}) => run(m, { kind: 'pull', faces: [right(m)], d, extent: { to: 'distance' }, op: 'auto', seam: false, connect: true, ...o })

  it('a face pulled to another part makes them one, with no wall or seam between', () => {
    const r = go(pair(), 4)
    expect(parts(r.mesh)).toBe(1)
    expect(r.joins).toEqual(['Part 2'])
    sound(r.mesh, 12 * 4 * 4)
    expect(r.mesh.faces.length).toBe(6)
    // and short of it, the two still have names of their own
    const two = go(pair(), 1).mesh
    expect(bodyIds(two).map((id) => bodyName(two, id)).sort()).toEqual(['Part 1', 'Part 2'])
  })
  it('pulled into it or right through it is one part too; short of it, both are left alone', () => {
    sound(go(pair(), 6).mesh, 192)
    const past = go(pair(6), 10).mesh
    expect(parts(past)).toBe(1)
    sound(past, 14 * 16 + 4 * 4 * 2)
    const short = go(pair(), 3).mesh
    expect(parts(short)).toBe(2)
    sound(short, 7 * 16 + 64)
  })
  it('stays joined to a part that meets it at another height, and to several at once', () => {
    const m = go(pair(7), 4).mesh
    expect(parts(m)).toBe(1)
    sound(m, 8 * 16 + 7 * 16)
    const three = pull(rect(pair(), null, 16, 0, 4, 4), 4, { op: 'new' }).mesh
    const all = go(three, 12)
    expect(parts(all.mesh)).toBe(1)
    expect(all.joins!.length).toBe(2)
    sound(all.mesh, 20 * 16)
  })
  it('can be told not to, and steps saved before this work as they did', () => {
    expect(parts(go(pair(), 4, { connect: false }).mesh)).toBe(2)
    expect(parts(go(pair(), 4, { connect: undefined }).mesh)).toBe(2)
  })
  it('stopped at the other part’s face, it follows when that part is somewhere else', () => {
    const m = pair()
    const facing = refFace(m, m.faces.filter((f) => f.body).find((f) => vdot(newell(faceVerts(m, f)), LEFT) > 0.999)!)
    const f = { extent: { to: 'face', face: facing } as const }
    sound(go(m, 0, f).mesh, 192)
    const far = run(m, { kind: 'move', body: m.faces.find((x) => x.body)!.body!, d: [3, 0, 0], turn: null, scale: 1 }).mesh
    const r = go(far, 0, f).mesh
    expect(parts(r)).toBe(1)
    sound(r, 15 * 16)
  })
  it('growing beside a part it already lay against leaves that one apart', () => {
    const m = pull(rect(box(4, 4, 4), null, 4, 0, 4, 4), 8, { op: 'new' }).mesh
    const top = m.faces.filter((f) => !f.body).find((f) => vdot(newell(faceVerts(m, f)), UP) > 0.999)!
    const r = run(m, { kind: 'pull', faces: [refFace(m, top)], d: 2, extent: { to: 'distance' }, op: 'auto', seam: false, connect: true })
    expect(parts(r.mesh)).toBe(2)
  })
  it('an area drawn on a wall and pulled to another part bridges them', () => {
    const m = rect(pair(), RIGHT, 0, 0, 2, 2)
    // drawn on the far part’s wall when that is further right, so draw on the near one by hand
    const on = right(m)
    const n = run(pair(), { kind: 'sketch', on, sketch: { name: 'Rectangle', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 2, h: 2 } } }).mesh
    const r = run(n, { kind: 'pull', regions: [region(n)], d: 4, extent: { to: 'distance' }, op: 'auto', seam: false, connect: true })
    expect(parts(r.mesh)).toBe(1)
    sound(r.mesh, 64 * 2 + 2 * 2 * 4)
  })
  it('a part moved up against another says so, and joins when asked', () => {
    const m = pair()
    const body = m.faces.find((x) => x.body)!.body!
    const mv = { kind: 'move', body, d: [-4, 0, 0] as V3, turn: null, scale: 1 } as const
    expect(run(m, mv).touches).toEqual(['Part 1'])
    expect(parts(run(m, mv).mesh)).toBe(2)
    const r = run(m, { ...mv, connect: true })
    expect(parts(r.mesh)).toBe(1)
    sound(r.mesh, 128)
  })

  it('a part repeated is copied without what it sits with', () => {
    const m = cube(box(20, 4, 1), [-8, 1, 0])
    const part = m.faces.find((x) => x.body)!.body!
    const one = volume(m) - 80
    const row = run(m, { kind: 'repeat', of: null, part, how: 'row', axis: 0, count: 3, gap: 1, roll: false })
    expect(volume(row.mesh)).toBeCloseTo(80 + 3 * one, 3)
    expect(parts(row.mesh)).toBe(4)
    // rolling: the copies become part of the board they land on
    const roll = run(m, { kind: 'repeat', of: null, part, how: 'row', axis: 0, count: 3, gap: 1, roll: true })
    expect(volume(roll.mesh)).toBeCloseTo(80 + 3 * one, 3)
    expect(parts(roll.mesh)).toBeLessThan(4)
  })
  it('a part goes round, and across to the other side of, the part it’s with', () => {
    const m = pair()
    const part = m.faces.find((x) => x.body)!.body!
    const round = run(m, { kind: 'repeat', of: null, part, how: 'round', axis: 1, count: 4, gap: 0, roll: false }).mesh
    expect(parts(round)).toBe(5)
    sound(round, 64 * 5)
    const mir = run(m, { kind: 'repeat', of: null, part, how: 'mirror', axis: 0, count: 2, gap: 0, roll: false }).mesh
    expect(parts(mir)).toBe(3)
    expect(meshBounds(mir).min[0]).toBeCloseTo(-10, 5)
  })
  it('copies that don’t touch are parts of their own; a repeat rolls on to the next part only when asked', () => {
    // a bump on the first box, repeated along to the second
    const base = pair()
    const n = run(base, { kind: 'sketch', on: refFace(base, base.faces.filter((f) => !f.body).find((f) => vdot(newell(faceVerts(base, f)), FRONT) > 0.999)!), sketch: { name: 'Rectangle', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 2, h: 2 } } }).mesh
    const bump = run(n, { kind: 'pull', regions: [region(n)], d: -1, extent: { to: 'distance' }, op: 'auto', seam: false })
    const src = () => ({ mesh: n, feature: bump.feature })
    const rep = (roll: boolean) => run(bump.mesh, { kind: 'repeat', of: bump.feature.key, how: 'row', axis: 0, count: 2, gap: 8, roll }, src)
    expect(volume(rep(true).mesh)).toBeCloseTo(128 - 8, 3)
    expect(() => rep(false)).toThrow(/reach/)
    const out = run(n, { kind: 'pull', regions: [region(n)], d: 1, extent: { to: 'distance' }, op: 'auto', seam: false })
    const srcOut = () => ({ mesh: n, feature: out.feature })
    const outRep = (roll: boolean) => run(out.mesh, { kind: 'repeat', of: out.feature.key, how: 'row', axis: 0, count: 2, gap: 8, roll }, srcOut).mesh
    expect(parts(outRep(true))).toBe(2)
    expect(parts(outRep(false))).toBe(3)
  })
})

describe('pulling an edge', () => {
  const edgeAt = (m: Mesh, a: V3, b: V3) => ({ a, b, m })
  const go = (m: Mesh, e: { a: V3; b: V3 }[], d: number, way: 'out' | 'up' | 'level' = 'out', o = {}) => run(m, { kind: 'edge', edges: e.map(({ a, b }) => ({ a, b })), d, way, connect: true, ...o })
  it('up makes a sloping top, level leans the front, straight out does both, and all stay flat', () => {
    const m = box(6, 4, 8)
    const e = [edgeAt(m, [-3, 8, 2], [3, 8, 2])]
    const up = go(m, e, 2, 'up')
    sound(up.mesh, 192 + (2 * 4 * 6) / 2)
    expect(up.mesh.faces.length).toBe(6)
    expect(meshBounds(up.mesh).max).toEqual([3, 10, 2])
    sound(go(m, e, 2, 'level').mesh, 192 + (2 * 8 * 6) / 2)
    const out = go(m, e, Math.SQRT2)
    expect(out.mesh.faces.length).toBe(6)
    expect(meshBounds(out.mesh).max.map((x) => Math.round(x * 1e6) / 1e6)).toEqual([3, 9, 3])
    sound(out.mesh)
    // and it is found again where it went
    sound(go(out.mesh, out.edges!, -1).mesh)
  })
  it('pushed right down it is a wedge, and further is refused', () => {
    const m = box(6, 4, 8)
    const e = [edgeAt(m, [-3, 8, 2], [3, 8, 2])]
    const w = go(m, e, -8, 'up').mesh
    sound(w, 96)
    expect(w.faces.length).toBe(5)
    expect(() => go(m, e, -9, 'up')).toThrow(/too far/)
  })
  it('an upright corner, all four top edges at once, and a tapered shape', () => {
    const m = box(6, 4, 8)
    sound(go(m, [edgeAt(m, [3, 0, 2], [3, 8, 2])], 1).mesh)
    const y = 8, c: V3[] = [[-3, y, 2], [3, y, 2], [3, y, -2], [-3, y, -2]]
    const rim = go(m, c.map((a, i) => ({ a, b: c[(i + 1) % 4] })), 1, 'level').mesh
    sound(rim)
    expect(rim.faces.length).toBe(6)
    expect(meshBounds(rim).max).toEqual([4, 8, 3])
    // a lampshade, closed and as it comes, open top and bottom
    const open = primitive('frustum'), f = closeRims(open)!
    for (const way of ['out', 'up', 'level'] as const) {
      for (const k of edges(f).keys()) sound(go(f, [refEdge(f, k)], 0.25, way).mesh)
      for (const k of edges(open).keys()) {
        const r = go(open, [refEdge(open, k)], 0.25, way).mesh
        expect(flat(r)).toBe(true)
        expect(checkMesh(r).filter((i) => ['crossing', 'doubled', 'flipped', 'nonmanifold'].includes(i.kind))).toEqual([])
        expect(meshBounds(r)).not.toEqual(meshBounds({ verts: [], faces: [] }))
      }
    }
  })
  it('pulled into another part, they become one', () => {
    const a = pull(rect(box(4, 4, 4), null, 6, 0, 4, 4), 4, { op: 'new' }).mesh
    const r = go(a, [edgeAt(a, [2, 4, 2], [2, 4, -2])], 3, 'level')
    expect(new Set(r.mesh.faces.map((f) => f.body ?? '')).size).toBe(1)
    expect(r.joins).toEqual(['Part 2'])
    expect(isClosed(r.mesh)).toBe(true)
    expect(flat(r.mesh)).toBe(true)
  })
})

const weldAll = (m: Mesh) => weld(m)
const tidyUp = (m: Mesh) => stitch(weld(m))
describe('a part with something wrong in it', () => {
  const parts = (m: Mesh) => new Set(m.faces.map((f) => f.body ?? '')).size
  /** a window drawn on the front and pushed in, and the top pulled up */
  const works = (m: Mesh, vol: number) => {
    const top = pullFace(m, UP, 1)
    expect(flat(top.mesh)).toBe(true)
    const n = rect(m, FRONT, 0, 0, 1, 1)
    const out = pull(n, 1), into = pull(n, -0.5)
    for (const [r, v] of [[out, vol + 1], [into, vol - 0.5]] as const) {
      // what is wrong with it is still there, and still in the check, but the rest is right
      const body = r.mesh.faces.filter((f) => !f.id.startsWith('bad'))
      expect(volume({ ...r.mesh, faces: body })).toBeCloseTo(v, 3)
    }
    return out.mesh
  }
  const add = (m: Mesh, vs: V3[], id = 'bad') => ({ ...m, verts: [...m.verts, ...vs], faces: [...m.faces, { id, loop: vs.map((_, i) => m.verts.length + i) }] })

  it('shapes that meet only along an edge or at a corner stay two parts', () => {
    const m = box(4, 4, 4)
    for (const at of [[4, 0, 4], [4, 4, 0], [4, 4, 4]] as V3[]) {
      const r = run(m, { kind: 'shape', name: 'Cube', mesh: box(4, 4, 4), at, op: 'auto' })
      expect(r.op).toBe('new')
      expect(parts(r.mesh)).toBe(2)
    }
  })
  it('two blocks already joined along an edge can still be pulled and drawn on', () => {
    const a = box(4, 4, 4)
    const m = weldAll({ verts: [...a.verts, ...a.verts.map((p): V3 => [p[0] + 4, p[1], p[2] - 4])], faces: [...a.faces, ...a.faces.map((f, i) => ({ id: `z${i}`, loop: f.loop.map((v) => v + a.verts.length) }))] })
    expect([...edges(m).values()].some((e) => e.faces.length === 4)).toBe(true)
    const f = m.faces.find((x) => !x.id.startsWith('z') && vdot(newell(faceVerts(m, x)), FRONT) > 0.999)!
    const r = run(m, { kind: 'pull', faces: [refFace(m, f)], d: 1, extent: { to: 'distance' }, op: 'auto', seam: false })
    expect(volume(r.mesh)).toBeCloseTo(128 + 16, 3)
  })
  it('an inner wall, a loose piece, or a fin doesn’t stop the rest being worked on, and isn’t lost', () => {
    const m = box(4, 4, 4)
    const wall = tidyUp(add(m, [[0, 0, -2], [0, 0, 2], [0, 4, 2], [0, 4, -2]]))
    const loose = add(m, [[8, 0, 0], [9, 0, 0], [9, 1, 0]])
    const fin = tidyUp(add(m, [[2, 0, 2], [5, 0, 5], [5, 4, 5], [2, 4, 2]]))
    for (const x of [wall, loose, fin]) expect(works(x, 64).faces.some((f) => f.id.startsWith('bad'))).toBe(true)
  })
  it('two layers of glass shut inside a part go when it is next worked on', () => {
    const a = box(4, 4, 4)
    const m = weldAll({ verts: [...a.verts, ...a.verts.map((p): V3 => [p[0] + 4, p[1], p[2]])], faces: [...a.faces, ...a.faces.map((f, i) => ({ id: `z${i}`, loop: f.loop.map((v) => v + a.verts.length) }))] })
    const r = pullFace(m, FRONT, 1).mesh
    expect(volume(r)).toBeCloseTo(128 + 16, 3)
    expect(checkMesh(r).filter((i) => i.kind === 'nonmanifold')).toEqual([])
  })
  it('a shape drawn across the rim of a small face still makes a solid', () => {
    const b = run(box(4, 4, 4), { kind: 'shape', name: 'Ball', mesh: primitive('ball'), at: [0, 4, 0], op: 'auto' }).mesh
    for (const f of b.faces.slice(0, 12)) {
      const n = run(b, { kind: 'sketch', on: refFace(b, f), sketch: { name: 'R', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 } } }).mesh
      expect(isClosed(pull(n, 0.5).mesh)).toBe(true)
    }
  })
})
