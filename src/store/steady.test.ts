/** Faults found by running long random chains of steps, kept from coming back. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FLOOR } from '../features/frame'
import { bodyIds, findEdge, refEdge, refFace, takeBody } from '../features/refs'
import { runFeature } from '../features/run'
import type { Feature, FeatureBody } from '../features/types'
import { newProject } from '../model/defaults'
import type { Mesh, V3 } from '../model/types'
import { checkMesh, edges, faceLabel, faceVerts } from '../mesh/mesh'
import { primitive } from '../mesh/shapes'
import { newell, vdot } from '../mesh/v3'
import { isClosed } from '../solid/boolean'
import { loadSolid } from '../solid/engine'
import { applyObject, meshParams } from './features'
import { commitFeature, currentMesh, newKey } from './model'
import { useStore } from './store'

beforeAll(async () => void (await loadSolid()))
const st = () => useStore.getState()
const mesh = () => currentMesh()!
const go = (f: FeatureBody) => {
  const r = commitFeature({ ...f, key: newKey() })
  if (!r) throw new Error('refused')
  return r.id
}
const facing = (m: Mesh, n: V3) => m.faces.find((f) => vdot(newell(faceVerts(m, f)), n) > 0.999)!
/** an edge of the top, along the front */
const topEdge = (m: Mesh) => [...edges(m).values()].sort((a, b) => { const s = (e: { a: number; b: number }) => m.verts[e.a][1] + m.verts[e.b][1] + (m.verts[e.a][2] + m.verts[e.b][2]) / 10; return s(b) - s(a) })[0]
const kinds = (m: Mesh) => checkMesh(m).map((c) => c.kind)
const problems = () => st().steps.map((s) => s.problem).filter(Boolean)

beforeEach(() => {
  const p = newProject()
  const r = applyObject(p, meshParams(p, { verts: [], faces: [] }))
  if ('error' in r) throw new Error(r.error)
  st().loadProject(r)
})

describe('changing an earlier step', () => {
  const box = () => go({ kind: 'shape', name: 'Box', mesh: primitive('cube'), at: [0, 0, 0], op: 'auto' })
  const build = () => {
    const id = box()
    const pull = go({ kind: 'pull', faces: [refFace(mesh(), facing(mesh(), [0, 1, 0]))], d: 2, extent: { to: 'distance' }, op: 'auto', seam: false })
    const e = topEdge(mesh())
    go({ kind: 'edge', edges: [refEdge(mesh(), `${e.a}-${e.b}`)], d: 0.5, way: 'out' })
    const e2 = [...edges(mesh()).values()].find((x) => Math.abs(mesh().verts[x.a][1] - mesh().verts[x.b][1]) > 1)!
    go({ kind: 'bevel', edges: [refEdge(mesh(), `${e2.a}-${e2.b}`)], w: 0.25 })
    return { id, pull }
  }
  const change = (id: string, d: number) => {
    const e = st().steps.find((s) => s.id === id)!.edit!
    if (e.kind !== 'feature' || e.feature.kind !== 'pull') throw new Error('not a pull')
    return st().editStep(id, { kind: 'feature', feature: { ...e.feature, d } })
  }
  it('keeps edges pulled and bevelled after it, wherever they are now', () => {
    const { pull } = build()
    const was = JSON.stringify(mesh())
    expect(change(pull, 5)).toBeNull()
    expect(problems()).toEqual([])
    expect(isClosed(mesh())).toBe(true)
    expect(Math.max(...mesh().verts.map((v) => v[1]))).toBeGreaterThan(8)
    expect(change(pull, 2)).toBeNull()
    expect(JSON.stringify(mesh())).toBe(was)
  })
  it('does so for designs saved before edges remembered their faces', () => {
    const { pull } = build()
    useStore.setState({ steps: st().steps.map((s) => (s.edit?.kind === 'feature' && (s.edit.feature.kind === 'edge' || s.edit.feature.kind === 'bevel') ? { ...s, edit: { ...s.edit, feature: { ...s.edit.feature, edges: s.edit.feature.edges.map(({ a, b }) => ({ a, b })) } } } : s)) })
    expect(change(pull, 5)).toBeNull()
    expect(problems()).toEqual([])
  })
  it('does not nudge a drawing whose corner is only near the rim', () => {
    const id = box()
    go({ kind: 'sketch', on: refFace(mesh(), facing(mesh(), [0, 1, 0])), sketch: { name: 'x', frame: FLOOR, curve: { kind: 'rect', x: -0.996, y: 0, w: 2, h: 1 } } })
    const was = JSON.stringify(mesh().sketches)
    st().editStep(id, st().steps[0].edit!)
    expect(JSON.stringify(mesh().sketches)).toBe(was)
  })
})

describe('steps that leave good glass', () => {
  const run = (m: Mesh, f: FeatureBody, key = 'k') => {
    const r = runFeature(m, { ...f, key } as Feature, {})
    if ('error' in r) throw new Error(r.error)
    return r.mesh
  }
  const pyramid = () => run({ verts: [], faces: [] }, { kind: 'shape', name: 'P', mesh: primitive('pyramid'), at: [0, 0, 0], op: 'auto' }, 'p')
  it('cutting in through a corner is not reported as glass facing inward', () => {
    const two = run(pyramid(), { kind: 'repeat', of: null, how: 'mirror', axis: 1, count: 2, gap: 0, roll: true }, 'm')
    for (const f of two.faces) {
      const r = runFeature(two, { key: 'c', kind: 'pull', faces: [refFace(two, f)], d: -1.5, extent: { to: 'distance' }, op: 'auto', seam: false } as Feature, {})
      if ('error' in r) continue
      expect(kinds(r.mesh)).not.toContain('flipped')
      for (const id of bodyIds(r.mesh)) expect(isClosed(takeBody(r.mesh, id))).toBe(true)
    }
  })
  it('an edge is never pulled through the rest of its own part', () => {
    const m = run({ verts: [], faces: [] }, { kind: 'shape', name: 'F', mesh: primitive('frustum'), at: [0, 0, 0], op: 'auto' }, 'f')
    let no = 0
    for (const k of edges(m).keys()) for (const way of ['out', 'up', 'level'] as const) for (const d of [-3, 1.5, 6]) {
      const r = runFeature(m, { key: 'e', kind: 'edge', edges: [refEdge(m, k)], d, way } as Feature, {})
      if ('error' in r) { no++; continue }
      expect(kinds(r.mesh).filter((x) => x === 'crossing' || x === 'doubled')).toEqual([])
      expect(isClosed(r.mesh)).toBe(isClosed(m))
    }
    expect(no).toBeGreaterThan(0)
  })
  it('an edge is the one between its two faces, even where another now lies in its old place', () => {
    const m = pyramid(), k = [...edges(m).keys()][0]
    const moved = { ...m, verts: m.verts.map((v): V3 => [v[0] + 40, v[1], v[2]]) }
    expect(findEdge(moved, refEdge(m, k))).toBe(k)
  })
})

it('faces divided by an edge pull have names a person can read', () => {
  const name = (id: string) => faceLabel({ id, loop: [] })
  expect([name('f3'), name('x5.s1'), name('k3.k0.r5.1'), name('x3k9.r3~2'), name('k7.x0b')]).toEqual(['Face 3', 'Side 2', 'Panel 6 (1)', 'Panel 4 (2)', 'Face'])
})
