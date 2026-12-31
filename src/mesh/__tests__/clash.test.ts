import { describe, expect, it } from 'vitest'
import type { Mesh, V3 } from '../../model/types'
import { faceClashes } from '../clash'
import { DEFAULT_CHECK } from '../mesh'
import { meshProblems } from '../problems'

const box = (w = 6, h = 3, d = 4, [x, y, z]: V3 = [0, 0, 0]): Mesh => ({
  verts: ([[0, 0, d], [0, 0, 0], [w, 0, 0], [w, 0, d], [w, h, d], [0, h, d], [w, h, 0], [0, h, 0]] as V3[]).map((p) => [p[0] + x, p[1] + y, p[2] + z]),
  faces: [[0, 1, 2, 3], [0, 3, 4, 5], [3, 2, 6, 4], [2, 1, 7, 6], [1, 0, 5, 7], [5, 4, 6, 7]].map((loop, i) => ({ id: `f${i}`, loop })),
})
const both = (a: Mesh, b: Mesh): Mesh => ({
  verts: [...a.verts, ...b.verts],
  faces: [...a.faces, ...b.faces.map((f) => ({ id: `b${f.id}`, loop: f.loop.map((v) => v + a.verts.length) }))],
})
const lift = (m: Mesh, i: number, by: number): Mesh => ({ ...m, verts: m.verts.map((p, k) => (k === i ? [p[0], p[1] + by, p[2]] : p)) })

describe('faces that get in each other’s way', () => {
  it('finds shapes pushed into each other, even when their faces are a little bent', () => {
    const m = both(box(), box(2, 6, 2, [2, -1, 1]))
    expect(faceClashes(m).crossing).toContain('f5')
    expect(faceClashes(lift(m, 5, 0.03)).crossing).toContain('f5')
  })

  it('finds faces lying on each other', () => {
    expect(faceClashes(both(box(), box(3, 2, 2, [1, 3, 1]))).doubled).toEqual(['f5', 'bf0'])
  })

  it('says nothing about a box, bent or not', () => {
    for (const by of [0, 0.01, 0.1, 0.6, -0.6]) expect(faceClashes(lift(box(), 5, by)), String(by)).toEqual({ crossing: [], doubled: [] })
  })

  it('fixing a bent box one problem at a time never makes its faces cross', () => {
    const rules = { ...DEFAULT_CHECK, sheet: [6, 4] as [number, number] }
    let m = lift(box(), 5, 0.6)
    for (let i = 0; i < 12; i++) {
      const [p] = meshProblems(m, m, rules).filter((x) => x.fixes().length)
      if (!p) break
      m = p.fixes()[0].apply(m)
      expect(faceClashes(m), p.kind).toEqual({ crossing: [], doubled: [] })
    }
    expect(meshProblems(m, m, rules).filter((p) => p.severity === 'error')).toEqual([])
  })
})
