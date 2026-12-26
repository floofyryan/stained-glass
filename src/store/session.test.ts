import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FLOOR } from '../features/frame'
import { refFace } from '../features/refs'
import { refRegion, regionsOn } from '../features/regions'
import { newProject } from '../model/defaults'
import { faceVerts } from '../mesh/mesh'
import { newell } from '../mesh/v3'
import { volume } from '../solid/boolean'
import { loadSolid } from '../solid/engine'
import { applyObject, meshParams } from './features'
import { currentMesh, useModel } from './model'
import { begin, cancel, change, closeCard, confirm, make, openStep, typeKey } from './session'
import { useStore } from './store'

beforeAll(async () => void (await loadSolid()))

const mesh = () => currentMesh()!
const steps = () => useStore.getState().steps
const press = (...codes: string[]) => codes.map((code) => typeKey({ code, key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }))
const drawBox = () => {
  make({ kind: 'sketch', on: null, sketch: { name: 'Drawing', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 6, h: 4 } } })
  const m = mesh()
  return { kind: 'pull' as const, regions: [refRegion(regionsOn(m, FLOOR)[0], m.sketches!)], d: 0, extent: { to: 'distance' as const }, op: 'auto' as const, seam: false }
}

describe('a step being made', () => {
  beforeEach(() => {
    const p = newProject()
    const r = applyObject(p, meshParams(p, { verts: [], faces: [] }))
    if ('error' in r) throw new Error(r.error)
    useStore.getState().loadProject(r)
    useModel.getState().set({ session: null, preview: null })
  })

  it('shows the result at once and saves nothing until it is confirmed', () => {
    begin(drawBox())
    change({ d: 3 })
    expect(volume(useModel.getState().preview!)).toBeCloseTo(72, 5)
    expect(steps().length).toBe(1)
    cancel()
    expect(steps().length).toBe(1)
    expect(useModel.getState().preview).toBeNull()
  })

  it('takes typed sizes, fractions included', () => {
    begin(drawBox())
    press('Digit2', 'Space', 'Digit1', 'Slash', 'Digit2', 'Enter')
    expect(steps().map((s) => s.label)).toEqual(['Rectangle 6 × 4', 'Pull 2 1/2"'])
    expect(volume(mesh())).toBeCloseTo(60, 5)
  })

  it('a typed size goes the way it is being dragged', () => {
    begin(drawBox())
    change({ d: 4 })
    confirm()
    const top = mesh().faces.find((f) => newell(faceVerts(mesh(), f))[1] > 0.99)!
    begin({ kind: 'pull', faces: [refFace(mesh(), top)], d: 0, extent: { to: 'distance' }, op: 'auto', seam: false })
    change({ d: -0.5 })
    press('Digit1', 'Enter')
    expect(volume(mesh())).toBeCloseTo(72, 5)
  })

  it('Tab goes from width to height while drawing', () => {
    begin({ kind: 'sketch', on: null, sketch: { name: 'Drawing', frame: FLOOR, curve: { kind: 'rect', x: 0, y: 0, w: 1, h: 1 } } })
    press('Digit7', 'Tab', 'Digit3', 'Enter')
    expect(steps()[0].label).toBe('Rectangle 7 × 3')
  })

  it('a pull of nothing leaves no step', () => {
    begin(drawBox())
    expect(confirm()).toBe(false)
    expect(steps().length).toBe(1)
  })

  it('the card changes a saved step in place', () => {
    begin(drawBox())
    change({ d: 4 })
    confirm()
    openStep(steps()[1].id)
    change({ d: 5 })
    closeCard()
    expect(steps().length).toBe(2)
    expect(volume(mesh())).toBeCloseTo(120, 5)
  })
})
