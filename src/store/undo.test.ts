import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FLOOR } from '../features/frame'
import { refFace } from '../features/refs'
import { newProject } from '../model/defaults'
import type { Mesh } from '../model/types'
import { noSel, selFrom } from '../mesh/ops'
import { primitive } from '../mesh/shapes'
import { loadSolid } from '../solid/engine'
import { makeFormTool } from '../ui/model/formTool'
import { addShape } from './addShape'
import { applyObject, meshParams } from './features'
import { currentMesh, useModel } from './model'
import { begin, change } from './session'
import { setHalfDone, useStore } from './store'
import { sameDesign } from './timeline'

beforeAll(async () => void (await loadSolid()))

const st = () => useStore.getState()
const md = () => useModel.getState()
const mesh = () => currentMesh()!
const labels = () => st().steps.map((s) => s.label)
const line = (id: string) => ({ id, p0: { x: 0, y: 2 }, p1: { x: 4, y: 2 } })
const addBox = () => expect(addShape(primitive('cube'), 'Box', 'add')).toBe(true)

/** Undoing a step made in Model takes it out of every stage, whatever comes next. */
describe('undo in Model', () => {
  let tool: ReturnType<typeof makeFormTool>
  beforeEach(() => {
    setHalfDone(null)
    md().set({ session: null, preview: null, sel: noSel(), selectMode: 'face', tool: 'select', shelfTool: 'select', body: null })
    const p = newProject()
    const r = applyObject(p, meshParams(p, primitive('cube')))
    if ('error' in r) throw new Error(r.error)
    st().loadProject(r)
    tool = makeFormTool({})
    setHalfDone(tool.takeBack)
  })

  it('stays undone once something is done in another stage', () => {
    const was = mesh().faces.length
    addBox()
    expect(mesh().faces.length).toBe(was * 2)
    st().undo()
    expect(mesh().faces.length).toBe(was)
    // still there to bring back, until the next change
    st().redo()
    expect(mesh().faces.length).toBe(was * 2)
    st().undo()
    st().addLines([line('a')])
    expect(labels()).toEqual(['Drew 1 line'])
    st().redo()
    st().rollTo(st().steps.length)
    expect(mesh().faces.length).toBe(was)
  })

  it('a dragged change after an undo drops what was undone too, and a change that changes nothing does not', () => {
    st().addLines([line('a')])
    addBox()
    st().undo()
    st().update((p) => p, {})
    expect(st().steps.length).toBe(2)
    st().checkpoint()
    st().update((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, p1: { x: 4, y: 3 } })) }), false)
    st().commitPending()
    expect(st().steps.length).toBe(2)
    expect(labels()).not.toContain('Add box')
  })

  it('with a push/pull still being made takes that back first, by any way of undoing', () => {
    addBox()
    const n = mesh().faces.length
    const m = mesh()
    begin({ kind: 'pull', faces: [refFace(m, m.faces[0])], d: 0, extent: { to: 'distance' }, op: 'auto', seam: false })
    change({ d: 1 })
    expect(md().preview).not.toBeNull()
    st().undo()
    expect(md().session).toBeNull()
    expect(md().preview).toBeNull()
    expect([st().cursor, mesh().faces.length]).toEqual([1, n])
    st().undo()
    expect(st().cursor).toBe(0)
  })

  it('choosing a step on the timeline, or opening a project, drops what is half done', () => {
    addBox()
    for (const go of [() => st().rollTo(0), () => st().redo(), () => st().deleteStep(st().steps[0].id), () => st().loadProject(newProject())]) {
      begin({ kind: 'sketch', on: null, sketch: { name: 'Drawing', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 2, h: 2 } } })
      expect(md().session?.live).toBe(true)
      go()
      expect([md().session, md().preview]).toEqual([null, null])
    }
  })

  it('never leaves something selected that the shape has lost', () => {
    addBox()
    for (const mode of ['vert', 'edge', 'face'] as const) {
      const m = mesh(), all: Mesh['faces'][number] = m.faces[m.faces.length - 1]
      md().set({ selectMode: mode, sel: selFrom(m, mode, { verts: all.loop, edges: [[...all.loop.slice(0, 2)].sort((a, b) => a - b).join('-')], faces: [all.id] }) })
      expect(md().sel.verts.length).toBeGreaterThan(0)
      st().undo()
      const now = mesh()
      expect(md().sel.verts.every((v) => !!now.verts[v])).toBe(true)
      expect(md().sel.faces.every((f) => now.faces.some((x) => x.id === f))).toBe(true)
      st().redo()
    }
  })

  it('a saved project with the step and one without it are not the same design', () => {
    const before = st().project
    addBox()
    expect(sameDesign(before, st().project)).toBe(false)
    expect(sameDesign(st().project, JSON.parse(JSON.stringify(st().project)))).toBe(true)
  })
})
