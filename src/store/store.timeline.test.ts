import { beforeEach, describe, expect, it, vi } from 'vitest'
import { newProject } from '../model/defaults'
import type { LeadLine, Mesh } from '../model/types'
import { defaultParams } from '../geometry/object3d'
import { insetFaces, noSel } from '../mesh/ops'
import { adjustLast, currentMesh, runOp } from './model'
import { useStore } from './store'
import { applyBorder, applyObject } from './features'

const L = (id: string, x: number): LeadLine => ({ id, p0: { x, y: 0 }, p1: { x, y: 16 } })
const S = () => useStore.getState()

describe('store timeline', () => {
  beforeEach(() => {
    S().loadProject(newProject('t', 12, 16))
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false } })
  })

  it('records steps and moves the marker with undo/redo', () => {
    S().addLines([L('a', 3)])
    S().addLines([L('b', 6)])
    expect(S().steps.map((s) => s.label)).toEqual(['Drew 1 line', 'Drew 1 line'])
    S().undo()
    expect(S().project.lines.map((l) => l.id)).toEqual(['a'])
    S().redo()
    expect(S().project.lines.length).toBe(2)
    S().rollTo(0)
    expect(S().project.lines.length).toBe(0)
  })

  it('drawing back over a line adds nothing', () => {
    S().addLines([L('a', 3)])
    S().addLines([{ id: 'b', p0: { x: 3, y: 12 }, p1: { x: 3, y: 4 } }])
    expect(S().project.lines.map((l) => l.id)).toEqual(['a'])
    expect(S().steps.length).toBe(1)
    // but a line that only starts along it is kept
    S().addLines([{ id: 'c', p0: { x: 3, y: 4 }, p1: { x: 9, y: 4 } }])
    expect(S().project.lines.map((l) => l.id)).toEqual(['a', 'c'])
  })

  it('a gesture of many updates becomes one step; a gesture that changed nothing none', () => {
    S().addLines([L('a', 3)])
    S().checkpoint({ label: 'Moved a line end', kind: 'move' })
    for (let i = 1; i <= 5; i++) S().update((p) => ({ ...p, lines: [{ ...p.lines[0], p1: { x: 3 + i, y: 16 } }] }), false)
    S().commitPending()
    expect(S().steps.length).toBe(2)
    expect(S().steps[1].label).toBe('Moved a line end')
    S().checkpoint()
    S().commitPending()
    expect(S().steps.length).toBe(2)
  })

  it('a change made while rolled back goes in at the marker and later steps replay', () => {
    S().addLines([L('a', 3)])
    S().addLines([L('b', 6)])
    S().rollTo(1)
    S().addLines([L('c', 9)])
    expect(S().cursor).toBe(2)
    expect(S().project.lines.map((l) => l.id)).toEqual(['a', 'c'])
    S().rollTo(S().steps.length)
    expect(S().project.lines.map((l) => l.id).sort()).toEqual(['a', 'b', 'c'])
  })

  it('editing a shape step replays the lines drawn after it', () => {
    S().addLines([L('a', 6)])
    S().update((p) => ({ ...p, shape: { kind: 'arch' } }), { label: 'Shape: Round arch', kind: 'shape', edit: { kind: 'shape', shape: { kind: 'arch' } } })
    S().addLines([{ id: 'h', p0: { x: 0, y: 12 }, p1: { x: 12, y: 12 } }])
    const shapeStep = S().steps[1]
    expect(S().editStep(shapeStep.id, { kind: 'shape', shape: { kind: 'polygon', sides: 8 } })).toBeNull()
    expect(S().project.shape?.kind).toBe('polygon')
    expect(S().project.lines.some((l) => l.id === 'h')).toBe(true)
    expect(S().steps[1].label).toBe('Shape: Polygon')
    // deleting the shape step takes the panel back to a rectangle, keeping the later line
    S().deleteStep(S().steps[1].id)
    expect(S().project.shape).toBeUndefined()
    expect(S().project.lines.some((l) => l.id === 'h')).toBe(true)
  })

  it('editing a border step rebuilds the border with the new width', () => {
    S().addLines([L('a', 6)])
    const st = S()
    const r = applyBorder(st.project, { width: 1, corners: 'square', design: 'fit', pieces: null })
    if ('error' in r) throw new Error(r.error)
    S().update(() => r, { label: 'Border', kind: 'border', edit: { kind: 'border', width: 1, corners: 'square', design: 'fit', pieces: null } })
    const xs = () => S().project.lines.flatMap((l) => [l.p0.x, l.p1.x])
    expect(xs()).toContain(1)
    expect(S().editStep(S().steps[1].id, { kind: 'border', width: 2, corners: 'square', design: 'fit', pieces: null })).toBeNull()
    expect(xs()).toContain(2)
    expect(xs()).not.toContain(1)
  })
})

describe('3D object sizes on the timeline', () => {
  it('a face design is stretched onto the resized object, and edits to the start replay', async () => {
    const { buildObject, defaultParams } = await import('../geometry/object3d')
    const params = defaultParams('lantern')
    const b = buildObject(params)
    S().loadProject({ ...newProject('lantern', b.width, b.height), shape: b.shape })
    const side = b.shape.object!.faces.find((f) => f.name === 'Side 1')!.net
    const m = (a: { x: number; y: number }, c: { x: number; y: number }) => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 })
    S().addLines([{ id: 'd', p0: m(side[0], side[1]), p1: m(side[2], side[3]) }])
    expect(S().editStart({ kind: 'object', params: { ...params, height: 10 } })).toBeNull()
    const o = S().project.shape!.object!
    expect(o.params.height).toBe(10)
    const nside = o.faces.find((f) => f.name === 'Side 1')!.net
    const h = (q: { x: number; y: number }[]) => Math.max(...q.map((p) => Math.hypot(p.x - q[0].x, p.y - q[0].y)))
    expect(h(nside)).toBeGreaterThan(h(side))
    // the line drawn on side 1 is still there, now as long as the taller side
    const ln = S().project.lines[0]
    expect(S().project.lines.length).toBe(1)
    expect(Math.hypot(ln.p1.x - ln.p0.x, ln.p1.y - ln.p0.y)).toBeCloseTo(10, 1)
  })
})

describe('adjusting the last model step', () => {
  beforeEach(() => {
    // messages are sent to the window
    vi.stubGlobal('window', new EventTarget())
    return () => vi.unstubAllGlobals()
  })
  const start = () => {
    const p = applyObject(newProject(), defaultParams('mesh'))
    if ('error' in p) throw new Error(p.error)
    S().loadProject(p)
    const id = currentMesh()!.faces[0].id
    const run = (m: Mesh, v: Record<string, number>) => {
      if (v.t > 1) throw new Error('too far')
      if (v.t < 0) return { mesh: { ...m, faces: m.faces.map((f) => ({ ...f, open: true })) }, sel: noSel() }
      return insetFaces(m, [id], v.t)
    }
    runOp('Inset', (m) => run(m, { t: 0.5 }), { params: { t: 0.5 }, fields: [{ key: 't', label: 'By', step: 0.1 }], run })
  }

  it('redoes the step with the new number', () => {
    start()
    expect(S().steps.length).toBe(1)
    const before = currentMesh()
    adjustLast({ t: 0.25 })
    expect(S().steps.length).toBe(1)
    expect(currentMesh()).not.toEqual(before)
  })

  it('keeps the step when the number can’t be used', () => {
    start()
    const before = { project: S().project, steps: S().steps }
    // the first can't be worked out, the second gives something that can't be made
    for (const t of [5, -1]) {
      adjustLast({ t })
      expect(S().project).toBe(before.project)
      expect(S().steps).toBe(before.steps)
      expect(S().cursor).toBe(1)
    }
  })
})
