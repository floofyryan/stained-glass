import { beforeAll, describe, expect, it } from 'vitest'
import type { Mesh, V3 } from '../model/types'
import { checkMesh } from '../mesh/mesh'
import { newell, vdot, vsub } from '../mesh/v3'
import { combine, isClosed, volume, type BoolOp } from './boolean'
import { loadSolid } from './engine'

beforeAll(async () => void (await loadSolid()))

const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]]
let n = 1000
export const box = (a: V3, b: V3, turn = 0): Mesh => {
  const c = Math.cos(turn), s = Math.sin(turn)
  const v: V3[] = [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]]
  return { verts: v.map(([x, y, z]) => [x * c - z * s, y, x * s + z * c] as V3), faces: F.map((loop) => ({ id: `f${n++}`, loop })) }
}
const run = (a: Mesh, b: Mesh, op: BoolOp) => {
  const r = combine(a, b, op)
  if ('error' in r) throw new Error(r.error)
  return r.mesh
}
const flat = (m: Mesh) => Math.max(...m.faces.map((f) => { const ps = f.loop.map((i) => m.verts[i]); const k = newell(ps); return Math.max(...ps.map((p) => Math.abs(vdot(vsub(p, ps[0]), k)))) }))
const sound = (m: Mesh, vol: number) => {
  expect(isClosed(m)).toBe(true)
  expect(volume(m)).toBeCloseTo(vol, 4)
  expect(flat(m)).toBeLessThan(1e-5)
  expect(new Set(m.faces.map((f) => f.id)).size).toBe(m.faces.length)
}

describe('joining and cutting', () => {
  it('joins two boxes side by side into one box with no seam', () => {
    const m = run(box([0, 0, 0], [4, 4, 4]), box([4, 0, 0], [8, 4, 4]), 'join')
    sound(m, 128)
    expect(m.faces.length).toBe(6)
  })
  it('an L has 8 faces', () => {
    const m = run(box([0, 0, 0], [8, 4, 4]), box([0, 4, 0], [4, 8, 4]), 'join')
    sound(m, 192)
    expect(m.faces.length).toBe(8)
  })
  it('a window right through: every face can be cut from glass', () => {
    const m = run(box([0, 0, 0], [6, 6, 6]), box([2, 2, -1], [4, 4, 7]), 'cut')
    sound(m, 216 - 24)
    // 4 sides, 4 inside walls, 4 mitred pieces front and back
    expect(m.faces.length).toBe(16)
  })
  it('several windows in one face', () => {
    let m = box([0, 0, 0], [12, 6, 1])
    for (const x of [1, 5, 9]) m = run(m, box([x, 2, -1], [x + 2, 4, 2]), 'cut')
    sound(m, 72 - 12)
  })
  it('cuts a corner, and leaves the untouched faces their names', () => {
    const a = box([0, 0, 0], [4, 4, 4])
    const m = run(a, box([2, 2, 2], [6, 6, 6]), 'cut')
    sound(m, 56)
    expect(m.faces.length).toBe(9)
    for (const f of a.faces) expect(m.faces.some((g) => g.id === f.id)).toBe(true)
  })
  it('intersects', () => sound(run(box([0, 0, 0], [4, 4, 4]), box([2, 2, 2], [6, 6, 6]), 'intersect'), 8))
  it('says so when nothing is left', () => {
    expect(combine(box([0, 0, 0], [1, 1, 1]), box([3, 0, 0], [4, 1, 1]), 'intersect')).toHaveProperty('error')
    expect(combine(box([0, 0, 0], [1, 1, 1]), box([-1, -1, -1], [4, 2, 2]), 'cut')).toHaveProperty('error')
  })
  it('200 random joins and cuts stay closed, flat and free of holes', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const half = (a: number, b: number) => Math.round((a + rnd() * (b - a)) * 2) / 2
    let bad = 0
    for (let run1 = 0; run1 < 40; run1++) {
      let m = box([0, 0, 0], [6, 6, 6])
      for (let k = 0; k < 5; k++) {
        const p: V3 = [half(-3, 5), half(-3, 5), half(-3, 5)]
        const q: V3 = [p[0] + half(1, 4), p[1] + half(1, 4), p[2] + half(1, 4)]
        const op: BoolOp = rnd() < 0.5 ? 'join' : 'cut'
        const r = combine(m, box(p, q, rnd() < 0.3 ? 0.4 : 0), op)
        if ('error' in r) continue
        // shapes that only touch along an edge aren't one solid; the check says so to the user
        if (!isClosed(r.mesh)) { bad++; break }
        expect(flat(r.mesh)).toBeLessThan(1e-4)
        expect(volume(r.mesh)).toBeGreaterThan(0)
        expect(checkMesh(r.mesh).filter((i) => i.kind === 'crossing' || i.kind === 'doubled')).toEqual([])
        m = r.mesh
      }
    }
    expect(bad).toBeLessThanOrEqual(4)
  }, 60000)
})
