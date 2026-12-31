import { describe, expect, it } from 'vitest'
import { newProject, starterLibrary } from './defaults'
import { exportProject, parseImport } from './fileFormat'
import type { ObjectFace, ObjectParams, Project } from './types'

const sq = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }]
const face: ObjectFace = { name: 'Front', net: sq, xyz: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]] }
const base: ObjectParams = { kind: 'box', width: 4, depth: 4, height: 4, sides: 4, topWidth: 0, roofHeight: 0, top: true, bottom: true }
const withObject = (params: ObjectParams): Project => ({ ...newProject('3D', 4, 4), shape: { kind: 'custom', path: sq.map((p, i) => ({ p0: p, p1: sq[(i + 1) % 4] })), object: { params, faces: [face] } } })
const back = (p: Project) => {
  const r = parseImport(JSON.stringify(exportProject(p, starterLibrary())))
  if (r.kind !== 'project') throw new Error()
  return r.project.shape?.object?.params
}

describe('3D objects are saved whole', () => {
  it('keeps a modelled shape, its seams and its live changes', () => {
    const params: ObjectParams = {
      ...base,
      kind: 'mesh',
      mesh: { verts: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], faces: [{ id: 'f1', loop: [0, 1, 2, 3], name: 'Front' }, { id: 'f2', loop: [3, 2, 1, 0] }], seams: ['0-1'] },
      modifiers: [{ id: 'm1', kind: 'mirror', on: true, axis: 2, clip: false }, { id: 'm2', kind: 'radial', on: false, count: 6 }, { id: 'm3', kind: 'linear', on: true, count: 3, gap: 0.5 }],
    }
    expect(back(withObject(params))).toEqual(params)
  })

  it('keeps turned rows and shades with many sides', () => {
    const params: ObjectParams = { ...base, kind: 'custom', sides: 48, footprint: sq, tiers: [{ height: 2, scale: 1, twist: 22.5 }, { height: 4, scale: 0.5 }] }
    expect(back(withObject(params))).toEqual(params)
  })

  it('drops a broken model rather than loading it', () => {
    const bad = { ...base, kind: 'mesh' as const, mesh: { verts: [[0, 0, 0]] as [number, number, number][], faces: [{ id: 'f', loop: [0, 1, 9] }] } }
    expect(back(withObject(bad))).toBeUndefined()
  })
})
