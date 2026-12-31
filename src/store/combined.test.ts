/** Flat-panel features on 3D objects, and 3D ones on flat panels. */
import { beforeEach, describe, expect, it } from 'vitest'
import { faceAt } from '../geometry/object3d'
import { newProject } from '../model/defaults'
import { readProject } from '../model/fileFormat'
import type { Project, Pt } from '../model/types'
import { hangerSpots } from '../hardware/panel'
import { snapPoint } from '../ui/snap'
import { applyObject } from './features'
import { useStore } from './store'
import { defaultParams } from '../geometry/object3d'

const st = () => useStore.getState()
const mid = (net: Pt[]) => ({ x: net.reduce((t, p) => t + p.x, 0) / net.length, y: net.reduce((t, p) => t + p.y, 0) / net.length })
const box = () => applyObject(newProject(), defaultParams('box')) as Project

beforeEach(() => st().loadProject(box()))

describe('both kinds of design in one app', () => {
  it('keeps painted details on their face when the object changes size, now or from the timeline', () => {
    const o = st().project.shape!.object!
    const at = mid(o.faces[2].net)
    st().update((p) => applyObject(p, { ...o.params }) as Project, { edit: { kind: 'object', params: o.params } })
    st().update((p) => ({ ...p, paint: [{ id: 'k', width: 0.1, pts: [at, { x: at.x + 0.2, y: at.y }] }] }))
    const step = st().steps[0]
    const bigger = { ...o.params, width: o.params.width + 5, height: o.params.height + 2 }
    if (step?.edit) expect(st().editStep(step.id, { kind: 'object', params: bigger })).toBeNull()
    else expect(st().editStart({ kind: 'object', params: bigger })).toBeNull()
    const now = st().project
    expect(now.shape!.object!.params.width).toBe(bigger.width)
    expect(now.paint).toHaveLength(1)
    expect(faceAt(now.shape!.object!, now.paint![0].pts[0])).toBe(2)
    const again = applyObject(now, { ...bigger, depth: bigger.depth + 1 }) as Project
    expect(faceAt(again.shape!.object!, again.paint![0].pts[0])).toBe(2)
  })

  it('keeps what was done on the bench while the shape is changed', () => {
    const o = st().project.shape!.object!
    st().update((p) => ({ ...p, progress: [{ id: 'g', seed: mid(o.faces[0].net), outline: '', done: 'cut' }] as unknown as Project['progress'] }))
    st().editStart({ kind: 'object', params: { ...o.params, height: o.params.height + 1 } })
    expect(st().project.progress).toHaveLength(1)
  })

  it('saves hangers beside tape, solder and paint', () => {
    const p: Project = { ...newProject(), hangers: { kind: 'chain', count: 2, inset: 1, size: 0.5 }, solder: '#b87333', paint: [{ id: 'a', width: 0.1, pts: [{ x: 1, y: 1 }] }] }
    const back = readProject(JSON.parse(JSON.stringify(p)))
    expect(back.hangers).toEqual(p.hangers)
    expect(back.solder).toBe('#b87333')
    expect(back.paint).toEqual(p.paint)
    expect(hangerSpots(back)).toHaveLength(2)
  })

  it('does not catch on the middle of an object laid flat', () => {
    const at = { x: 6.05, y: 6 }
    const o = { lines: [], width: 12, height: 12, radius: 0.2 }
    expect(snapPoint(at, { ...o, fine: { align: [] } }).kind).toBe('centre')
    expect(snapPoint(at, { ...o, fine: { align: [], middle: false } }).kind).toBe('none')
  })
})
