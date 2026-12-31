import { loadSolid } from '../solid/engine'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildObject, defaultParams, faceAt, faceTo3D } from '../geometry/object3d'
import { checkMesh, meshFromObject } from '../mesh/mesh'
import { knifeCut, loopCut, moveVerts, noSel, type OpResult } from '../mesh/ops'
import { cube, primitive } from '../mesh/shapes'
import { newProject } from '../model/defaults'
import { readProject } from '../model/fileFormat'
import type { LeadLine, Mesh, ObjectParams, Pt } from '../model/types'
import { parseInches } from '../model/units'
import { addShape } from './addShape'
import { commitMesh, currentMesh, useModel } from './model'
import { useStore } from './store'

const S = () => useStore.getState()
const open = (params: ObjectParams) => {
  const b = buildObject(params)
  S().loadProject({ ...newProject('m', b.width, b.height), shape: b.shape })
  useModel.setState({ sel: noSel(), lastOp: null, cursor3d: [0, 0, 0] })
}
const openMesh = (mesh: Mesh) => open({ ...defaultParams('mesh'), mesh })
const do_ = (r: OpResult, label = 'x') => commitMesh(r.mesh, label)
const obj = () => S().project.shape!.object!
const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
/** where a line sits on the object */
const in3D = (l: LeadLine) => {
  const o = obj()
  const f = faceAt(o, mid(l.p0, l.p1))
  expect(f).toBeGreaterThanOrEqual(0)
  const to = faceTo3D(o.faces[f])
  return [to(l.p0), to(l.p1)]
}
const near = (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i])) < 1e-3
const samePlace = (a: number[][], b: number[][]) => (near(a[0], b[0]) && near(a[1], b[1])) || (near(a[0], b[1]) && near(a[1], b[0]))
const frontEdge = (m: Mesh, up: boolean) => {
  const f = m.faces.find((x) => x.name === 'Front')!
  for (let i = 0; i < 4; i++) {
    const [a, b] = [f.loop[i], f.loop[(i + 1) % 4]]
    const vertical = Math.abs(m.verts[a][1] - m.verts[b][1]) > 1
    if (vertical === up) return a < b ? `${a}-${b}` : `${b}-${a}`
  }
  throw new Error('no edge')
}
/** a line across a face, side to side at mid height */
const across = (name: string, id = 'd'): LeadLine => {
  const n = obj().faces.find((f) => f.name === name)!.net
  return { id, p0: mid(n[0], n[1]), p1: mid(n[2], n[3]) }
}

beforeAll(async () => void (await loadSolid()))

describe('no lost work in the Model step', () => {
  beforeEach(() => S().set({ symmetry: { mode: 'off', count: 8, mirror: false } }))

  it('B1: adding a shape to a sized object keeps the object', () => {
    open(defaultParams('box'))
    const before = currentMesh()!.faces.length
    addShape(primitive('cube'), 'Box', 'add')
    expect(currentMesh()!.faces.length).toBe(before + primitive('cube').faces.length)
  })

  it('B2: a knife cut on the next face leaves the design where it was', () => {
    openMesh(cube(4, 4, 4))
    S().addLines([across('Front', 'a')])
    const was = in3D(S().project.lines[0])
    const m = currentMesh()!
    // a corner is added on Front's edge by cutting the face beside it
    const right = m.faces.find((f) => f.name === 'Right')!
    const E = (i: number) => {
      const [a, b] = [right.loop[i], right.loop[(i + 1) % 4]]
      return a < b ? `${a}-${b}` : `${b}-${a}`
    }
    do_(knifeCut(m, right.id, { edge: E(1), t: 0.3 }, { edge: E(3), t: 0.3 }))
    expect(obj().faces.find((f) => f.name === 'Front')!.net.length).toBe(5)
    expect(S().project.lines.length).toBe(1)
    expect(samePlace(in3D(S().project.lines[0]), was)).toBe(true)
  })

  it('B2: a cut through a designed face keeps both parts of the design in place', () => {
    openMesh(cube(4, 4, 4))
    const l = across('Front', 'a')
    S().addLines([l])
    const was = in3D(S().project.lines[0])
    const m = currentMesh()!
    const vertical = Math.abs(was[0][1] - was[1][1]) > 1
    do_(loopCut(m, frontEdge(m, vertical), 1, 0.5))
    // the line is cut in two where the new seam crosses it, and covers the same ground
    const parts = S().project.lines.map(in3D)
    expect(parts.length).toBe(2)
    const len = (p: number[][]) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1], p[0][2] - p[1][2])
    expect(parts.reduce((a, p) => a + len(p), 0)).toBeCloseTo(4, 3)
    for (const p of parts.flat()) expect(p[2]).toBeCloseTo(was[0][2], 4)
  })

  it('B3: a new change after undo drops the undone steps', () => {
    openMesh(cube(4, 4, 4))
    do_({ mesh: moveVerts(currentMesh()!, [0], (p) => [p[0] - 1, p[1], p[2]]), sel: noSel() }, 'one')
    S().undo()
    do_({ mesh: primitive('prism'), sel: noSel() }, 'two')
    expect(S().steps.map((s) => s.label)).toEqual(['two'])
    S().redo()
    expect(currentMesh()!.faces.length).toBe(primitive('prism').faces.length)
  })

  it('B5: typed lengths take fractions, sums of parts and millimetres', () => {
    expect(parseInches('3/8')).toBeCloseTo(0.375)
    expect(parseInches('1 1/2')).toBeCloseTo(1.5)
    expect(parseInches('6/2')).toBeCloseTo(3)
    expect(parseInches('10mm')).toBeCloseTo(10 / 25.4)
    expect(parseInches('2.54 cm')).toBeCloseTo(1)
    expect(parseInches('-3/8')).toBeCloseTo(-0.375)
    expect(parseInches('-1 1/2')).toBeCloseTo(-1.5)
    expect(parseInches('1/')).toBeNull()
  })

  it('B6: crossing and doubled faces are found', () => {
    const two = (dx: number, dy = 0): Mesh => {
      const a = cube(4, 4, 4), b = cube(4, 4, 4)
      return { verts: [...a.verts, ...b.verts.map((p) => [p[0] + dx, p[1] + dy, p[2]] as [number, number, number])], faces: [...a.faces, ...b.faces.map((f, i) => ({ ...f, id: `g${i}`, loop: f.loop.map((v) => v + a.verts.length) }))] }
    }
    const kinds = (m: Mesh) => checkMesh(m).filter((i) => i.severity === 'error').map((i) => i.kind)
    expect(kinds(two(2, 1))).toContain('crossing')
    expect(kinds(two(4))).toContain('doubled')
    expect(kinds(two(5))).toEqual([])
    for (const k of ['cube', 'prism', 'pyramid', 'frustum', 'ball', 'geodome', 'vase'] as const) expect(kinds(primitive(k))).toEqual([])
    expect(kinds(meshFromObject(buildObject(defaultParams('lampshade')).shape.object!))).toEqual([])
  })

  it('B7: a model survives saving and opening again', () => {
    const mods = [{ id: 'mod1', kind: 'radial' as const, on: true, count: 5 }]
    open({ ...defaultParams('mesh'), mesh: { ...cube(4, 4, 4), seams: ['0-1'] }, modifiers: undefined })
    const p = S().project
    const o = readProject(JSON.parse(JSON.stringify(p))).shape?.object
    expect(o?.params).toEqual(p.shape!.object!.params)
    expect(o?.faces).toEqual(p.shape!.object!.faces)
    const withMods = JSON.parse(JSON.stringify(p))
    withMods.shape.object.params.modifiers = mods
    expect(readProject(withMods).shape?.object?.params.modifiers).toEqual(mods)
    // a damaged mesh isn't trusted
    withMods.shape.object.params.mesh.faces[0].loop = [0, 1, 99]
    expect(readProject(withMods).shape?.object).toBeUndefined()
  })

  it('B7: twisted tiers survive too', () => {
    const params = { ...defaultParams('custom'), tiers: [{ height: 4, scale: 1, twist: 20 }] }
    open(params)
    expect(readProject(JSON.parse(JSON.stringify(S().project))).shape?.object?.params.tiers).toEqual(params.tiers)
  })
})
