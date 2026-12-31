import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setField } from '../features/describe'
import { faceFrame, FLOOR } from '../features/frame'
import { refFace } from '../features/refs'
import { refRegion, regionsOn } from '../features/regions'
import type { FeatureBody } from '../features/types'
import { newProject } from '../model/defaults'
import { readProject } from '../model/fileFormat'
import type { Mesh, Project, V3 } from '../model/types'
import { faceVerts, meshBounds } from '../mesh/mesh'
import { moveVerts } from '../mesh/ops'
import { newell, vdot } from '../mesh/v3'
import { isClosed, volume } from '../solid/boolean'
import { loadSolid } from '../solid/engine'
import { applyObject, meshParams } from './features'
import { commitFeature, commitMesh, currentMesh, newKey } from './model'
import { rebase } from './timeline'
import { useStore } from './store'

beforeAll(async () => void (await loadSolid()))

const empty = (): Project => {
  const p = newProject()
  const r = applyObject(p, meshParams(p, { verts: [], faces: [] }))
  if ('error' in r) throw new Error(r.error)
  return r
}
const st = () => useStore.getState()
const mesh = () => currentMesh()!
const go = (f: FeatureBody) => {
  const r = commitFeature({ ...f, key: newKey() })
  if (!r) throw new Error('refused')
  return r
}
const face = (m: Mesh, n: V3) => m.faces.filter((x) => vdot(newell(faceVerts(m, x)), n) > 0.999).sort((a, b) => vdot(m.verts[b.loop[0]], n) - vdot(m.verts[a.loop[0]], n))[0]
const rect = (on: V3 | null, w: number, h: number) => go({ kind: 'sketch', on: on && refFace(mesh(), face(mesh(), on)), sketch: { name: 'Rectangle', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w, h } } }).id
const pull = (d: number) => {
  const m = mesh(), s = m.sketches!.at(-1)!
  const r = regionsOn(m, s.frame).filter((x) => x.curves.includes(s.id)).sort((a, b) => a.area - b.area)[0]
  return go({ kind: 'pull', regions: [refRegion(r, m.sketches!)], d, extent: { to: 'distance' }, op: 'auto', seam: false }).id
}
const resize = (id: string, w: number) => {
  const e = st().steps.find((s) => s.id === id)!.edit!
  if (e.kind !== 'feature' || e.feature.kind !== 'sketch') throw new Error('not a drawing')
  return st().editStep(id, { kind: 'feature', feature: { ...e.feature, sketch: { ...e.feature.sketch, curve: { kind: 'rect', x: 0, y: 0, w, h: 4 } } } })
}
const UP: V3 = [0, 1, 0], FRONT: V3 = [0, 0, 1]

beforeEach(() => st().loadProject(empty()))

describe('an editable history', () => {
  /** the plan's lantern: floor rectangle, pull, window, ridge */
  const lantern = () => {
    const base = rect(null, 6, 4)
    const body = pull(8)
    rect(FRONT, 3, 5)
    const window = pull(-0.5)
    const fr = faceFrame(mesh(), face(mesh(), UP))
    void fr
    go({ kind: 'sketch', on: refFace(mesh(), face(mesh(), UP)), sketch: { name: 'Line', frame: FLOOR, curve: { kind: 'path', closed: false, pts: [{ x: -4, y: 0 }, { x: 4, y: 0 }] } } })
    const roof = go({ kind: 'ridge', sketch: mesh().sketches!.at(-1)!.id, d: 2 }).id
    return { base, body, window, roof }
  }

  it('changing the first rectangle updates everything after it, and the lead', () => {
    const { base } = lantern()
    expect(volume(mesh())).toBeCloseTo(192 - 7.5 + 24, 4)
    // a lead line up the middle of the back, and glass
    const o = st().project.shape!.object!
    const back = o.faces.find((f) => vdot(newell(f.xyz), [0, 0, -1]) > 0.99)!
    const c = back.net.reduce((a, q) => ({ x: a.x + q.x / back.net.length, y: a.y + q.y / back.net.length }), { x: 0, y: 0 })
    st().update((p) => ({ ...p, lines: [{ id: 'mine', p0: { x: c.x - 1, y: c.y }, p1: { x: c.x + 1, y: c.y } }] }))
    st().update((p) => ({ ...p, assignments: [{ id: 'a1', seed: { x: c.x, y: c.y + 0.5 }, glassId: 'g' }] }))
    expect(resize(base, 7)).toBeNull()
    expect(st().steps.filter((s) => s.problem)).toEqual([])
    expect(volume(mesh())).toBeCloseTo(7 * 4 * 8 - 7.5 + 28, 4)
    expect(isClosed(mesh())).toBe(true)
    const b = meshBounds(mesh())
    expect(b.max[0] - b.min[0]).toBeCloseTo(7)
    expect(st().project.lines.map((l) => l.id)).toEqual(['mine'])
    expect(st().project.assignments.length).toBe(1)
    expect(st().steps[0].label).toBe('Rectangle 7 × 4')
  })

  it('a step whose face is gone is marked and skipped, and comes back when it can', () => {
    const { body, window } = lantern()
    const windowSketch = st().steps[2].id
    void window
    // without the pull there is no wall to draw on
    st().deleteStep(body)
    const bad = st().steps.filter((s) => s.problem)
    expect(bad.length).toBe(4)
    expect(bad[0].id).toBe(windowSketch)
    expect(bad[0].problem).toMatch(/is gone/)
    // pull it again there and the later steps fit again, by where the faces are
    st().rollTo(1)
    pull(8)
    st().rollTo(st().steps.length)
    expect(st().steps.filter((s) => s.problem)).toEqual([])
    expect(volume(mesh())).toBeCloseTo(192 - 7.5 + 24, 4)
  })

  it('takes a step out of the middle, and puts one in', () => {
    const { window } = lantern()
    st().deleteStep(window)
    expect(volume(mesh())).toBeCloseTo(192 + 24, 4)
    expect(st().steps.some((s) => s.problem)).toBe(false)
    // go back to the box and make it taller before the roof
    st().rollTo(2)
    go({ kind: 'pull', faces: [refFace(mesh(), face(mesh(), UP))], d: 1, extent: { to: 'distance' }, op: 'auto', seam: false })
    expect(st().steps.length).toBe(6)
    st().rollTo(6)
    expect(st().steps.filter((s) => s.problem)).toEqual([])
    expect(volume(mesh())).toBeCloseTo(6 * 4 * 9 + 24, 4)
  })

  it('a new change after an undo replaces what was undone', () => {
    lantern()
    st().undo()
    st().undo()
    pull0()
    expect(st().steps.length).toBe(5)
  })
  const pull0 = () => go({ kind: 'pull', faces: [refFace(mesh(), face(mesh(), UP))], d: 1, extent: { to: 'distance' }, op: 'auto', seam: false })

  it('a corner-by-corner change follows a resize, and is marked when it can’t', () => {
    const base = rect(null, 6, 4)
    const body = pull(8)
    const m = mesh()
    const top = m.verts.map((v, i) => (v[1] > 7.9 ? i : -1)).filter((i) => i >= 0)
    commitMesh(moveVerts(m, top, (p) => [p[0] * 0.5, p[1], p[2] * 0.5]), 'Scale')
    resize(base, 8)
    expect(st().steps.some((s) => s.problem)).toBe(false)
    const xs = mesh().verts.filter((v) => v[1] > 7.9).map((v) => v[0])
    expect(Math.max(...xs)).toBeCloseTo(4 - 1.5)
    st().deleteStep(body)
    expect(st().steps.at(-1)!.problem).toMatch(/corner by corner/)
  })

  it('survives a save and a reload', () => {
    const { base } = lantern()
    const { project, start, steps } = st()
    const saved = JSON.parse(JSON.stringify({ project, start, steps: steps.map(({ after: _a, ...r }) => r) }))
    const p = readProject(saved.project), s0 = readProject(saved.start)
    expect(p.shape?.object?.params.mesh?.sketches?.length).toBe(3)
    const back = rebase(saved.steps.map((s: object) => ({ ...s, after: s0 })), s0)
    useStore.setState({ project: p, start: s0, steps: back, cursor: back.length })
    expect(resize(base, 7)).toBeNull()
    expect(volume(mesh())).toBeCloseTo(7 * 4 * 8 - 7.5 + 28, 4)
  })

  it('lines and corners drawn on a face’s rim stay on it when the face changes size', () => {
    const base = rect(null, 6, 4)
    pull(8)
    const line = go({ kind: 'sketch', on: refFace(mesh(), face(mesh(), UP)), sketch: { name: 'Line', frame: FLOOR, curve: { kind: 'path', closed: false, pts: [{ x: -3, y: 0 }, { x: 3, y: 0 }] } } }).id
    go({ kind: 'ridge', sketch: mesh().sketches!.at(-1)!.id, d: 3 })
    expect(mesh().faces.length).toBe(7)
    expect(resize(base, 7)).toBeNull()
    expect(mesh().faces.length).toBe(7)
    expect(volume(mesh())).toBeCloseTo(7 * 4 * 8 + 7 * 4 * 3 / 2, 4)
    expect(st().steps.find((s) => s.id === line)!.label).toBe('Line 7')
    // a size typed for the line itself wins from then on
    const e = st().steps.find((s) => s.id === line)!.edit!
    if (e.kind !== 'feature') throw new Error('no settings')
    expect(st().editStep(line, { kind: 'feature', feature: setField(e.feature, 'px1', 2) })).toBeNull()
    expect(st().steps.find((s) => s.id === line)!.label).toBe('Line 5 1/2')
  })
})
