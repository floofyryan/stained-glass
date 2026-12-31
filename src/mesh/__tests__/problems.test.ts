import { describe, expect, it } from 'vitest'
import { buildObject, defaultParams } from '../../geometry/object3d'
import type { Mesh, V3 } from '../../model/types'
import { DEFAULT_CHECK, faceBox, faceVerts } from '../mesh'
import { halveFace, meshProblems, newEdges } from '../problems'
import { primitive } from '../shapes'

const cube = () => primitive('cube')
const at = (m: Mesh, i: number, by: V3): Mesh => ({ ...m, verts: m.verts.map((p, k) => (k === i ? ([p[0] + by[0], p[1] + by[1], p[2] + by[2]] as V3) : p)) })
const roomy = { ...DEFAULT_CHECK, sheet: [48, 48] as [number, number] }
const lies = (m: Mesh) => !buildObject({ ...defaultParams('mesh'), kind: 'mesh', mesh: m }).overlaps

describe('the glass check, one problem at a time', () => {
  it('has nothing to say about a plain cube', () => {
    expect(meshProblems(cube(), cube(), roomy)).toEqual([])
  })

  it('gives each bent face its own problem, and splitting them one by one clears the lot', () => {
    let m = at(cube(), 0, [0.7, 0.5, 0.3])
    const first = meshProblems(m, m, roomy).filter((p) => p.kind === 'bent')
    expect(first.length).toBeGreaterThan(1)
    expect(new Set(first.map((p) => p.key)).size).toBe(first.length)
    for (let i = 0; i < 6; i++) {
      const [p] = meshProblems(m, m, roomy).filter((x) => x.kind === 'bent')
      if (!p) break
      expect(p.faces).toHaveLength(1)
      const faces = m.faces.length
      m = p.fixes().find((f) => f.name === 'Split it')!.apply(m)
      expect(m.faces.length).toBe(faces + 1)
      expect(lies(m)).toBe(true)
    }
    expect(meshProblems(m, m, roomy).some((p) => p.kind === 'bent')).toBe(false)
  })

  it('cuts a big face square across its long side', () => {
    const c = cube()
    const long: Mesh = { ...c, verts: c.verts.map((p) => [p[0] * 3, p[1], p[2]] as V3) }
    const box = (m: Mesh, id: string) => faceBox(faceVerts(m, m.faces.find((f) => f.id === id)!))
    const id = [...long.faces].sort((x, y) => box(long, y.id)[0] - box(long, x.id)[0])[0].id
    const [L, W] = box(long, id)
    const cut = halveFace(long, id)
    expect(cut.faces.length).toBe(long.faces.length + 1)
    const halves = [id, cut.faces.find((f) => !long.faces.some((x) => x.id === f.id))!.id].map((x) => box(cut, x))
    for (const h of halves) {
      expect(Math.max(L / 2, W)).toBeCloseTo(h[0])
      expect(Math.min(L / 2, W)).toBeCloseTo(h[1])
    }
    expect(newEdges(long, cut).length).toBeGreaterThan(0)
    // a second cut next door meets the first, corner to corner
    expect(lies(cut)).toBe(true)
  })

  it('leaves the fix to the part that is copied', () => {
    const m = at(cube(), 0, [0.7, 0.5, 0.3])
    const other: Mesh = { ...m, faces: m.faces.map((f) => ({ ...f, id: 'copy-' + f.id })) }
    const ps = meshProblems(cube(), other, roomy).filter((p) => p.kind === 'bent')
    expect(ps.length).toBeGreaterThan(0)
    expect(ps[0].fixes()).toEqual([])
    expect(ps[0].text).toContain('live copy')
  })
})
