import { beforeEach, describe, expect, it } from 'vitest'
import { isCurve } from '../geometry/bezier'
import { newProject } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { deleteMatching, splitMatching, toggleCurveMatching } from './joints'
import { useStore } from './store'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const ids = () => S().project.lines.map((l) => l.id)
const get = (id: string) => S().project.lines.find((l) => l.id === id)!

describe('changes made to matching lines', () => {
  beforeEach(() => {
    // b is a's mirror image, drawn the other way; x is its own; z has no match
    S().loadProject({ ...newProject('t', 10, 10), lines: [L('a', 0, 3, 3, 4), L('b', 7, 4, 10, 3), L('x', 3, 4, 7, 4), L('z', 1, 8, 2, 9)] })
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
  })

  it('delete takes the match, in one step', () => {
    deleteMatching(['a'])
    expect(ids()).toEqual(['x', 'z'])
    expect(S().steps).toHaveLength(1)
    S().undo()
    expect(ids()).toEqual(['a', 'b', 'x', 'z'])
    deleteMatching(['z', 'x'])
    expect(ids()).toEqual(['a', 'b'])
  })

  it('split halves both, and a line that is its own match only once', () => {
    splitMatching('a')
    expect(S().project.lines).toHaveLength(6)
    expect(S().selection).toHaveLength(2)
    expect(get(S().selection[0]).p1.x).toBeCloseTo(1.5)
    splitMatching('x')
    expect(S().project.lines).toHaveLength(7)
    expect(new Set(ids()).size).toBe(7)
  })

  it('curves bulge as mirror images, and go straight together', () => {
    toggleCurveMatching('a')
    const [a, b] = [get('a'), get('b')]
    expect(10 - a.c1!.x).toBeCloseTo(b.c2!.x)
    expect(a.c1!.y).toBeCloseTo(b.c2!.y)
    toggleCurveMatching('b')
    expect(S().project.lines.some(isCurve)).toBe(false)
  })

  it('with symmetry off, only the line chosen', () => {
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false } })
    deleteMatching(['a'])
    splitMatching('b')
    expect(S().project.lines).toHaveLength(4)
    expect(ids()).toContain('x')
  })
})
