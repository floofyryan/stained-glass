import { beforeEach, describe, expect, it } from 'vitest'
import { boxOf, linesInBox } from '../geometry/arrange'
import { assignmentsByPiece } from '../geometry/regions'
import { applyAffine, invert, multiply } from '../geometry/shapes'
import { newProject } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { detect } from './analysis'
import { clipSelection, clipText, copySelection, cutSelection, duplicateSelection, flipSelection, nudgeSelection, pasteLines, readClipText, selectAll, sizeSelection, turnSelection } from './arrange'
import { useStore } from './store'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const get = (id: string) => S().project.lines.find((l) => l.id === id)!
const at = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 5)
  expect(p.y).toBeCloseTo(y, 5)
}
const result = () => detect(S().project.width, S().project.height, S().project.lines, S().project.shape)
/** glass of the piece at a point */
const glassAt = (x: number, y: number) => {
  const { pieces } = result()
  const by = assignmentsByPiece(pieces, S().project.assignments)
  const inside = pieces.filter((p) => {
    const b = p.outer
    return Math.min(...b.map((q) => q.x)) < x && Math.max(...b.map((q) => q.x)) > x && Math.min(...b.map((q) => q.y)) < y && Math.max(...b.map((q) => q.y)) > y
  })
  return by.get(inside.sort((a, b) => a.area - b.area)[0].id)?.glassId
}
// a square on its own, 2..4, joined to nothing
const square = [L('a', 2, 2, 4, 2), L('b', 4, 2, 4, 4), L('c', 4, 4, 2, 4), L('d', 2, 4, 2, 2)]
const all = ['a', 'b', 'c', 'd']

describe('arranging selected lines', () => {
  beforeEach(() => {
    S().loadProject({ ...newProject('t', 20, 20), lines: square, assignments: [{ id: 'g1', seed: { x: 3, y: 3 }, glassId: 'red' }, { id: 'g2', seed: { x: 7, y: 7 }, glassId: 'blue' }] })
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false }, selection: all, clip: null, loose: [] })
  })

  it('a box to the right takes what is inside it, one to the left what it touches', () => {
    expect(linesInBox(square, { x: 1, y: 1 }, { x: 3, y: 5 })).toEqual(['d'])
    expect(linesInBox(square, { x: 3, y: 5 }, { x: 1, y: 1 }).sort()).toEqual(['a', 'c', 'd'])
    // passing right through with no end inside
    expect(linesInBox(square, { x: 3.2, y: 2.5 }, { x: 2.8, y: 1.5 })).toEqual(['a'])
    selectAll()
    expect(S().selection).toEqual(all)
  })

  it('pasted lines bring their glass and leave what they land on its own', () => {
    copySelection()
    pasteLines({ x: 7, y: 7 })
    expect(S().project.lines).toHaveLength(8)
    expect(S().selection).toHaveLength(4)
    expect(glassAt(7.5, 7.5)).toBe('red')
    expect(glassAt(3, 3)).toBe('red')
    expect(glassAt(15, 15)).toBe('blue')
    S().undo()
    expect(S().project.lines).toHaveLength(4)
  })

  it('cut, then paste twice, steps along', () => {
    cutSelection()
    expect(S().project.lines).toHaveLength(0)
    pasteLines()
    const b = boxOf(S().project.lines)
    pasteLines()
    expect(boxOf(S().project.lines.slice(4)).minX).toBeCloseTo(b.minX + 0.5)
  })

  it('the clipboard text reads back, and other text does not', () => {
    const clip = clipSelection()!
    expect(readClipText(clipText(clip))).toEqual(clip)
    expect(readClipText('hello')).toBeNull()
    expect(readClipText('glass-studio-lines:{"lines":[{"p0":1}]}')).toBeNull()
  })

  it('turns, flips and resizes about the middle, glass included', () => {
    turnSelection(45)
    at(get('a').p0, 3, 3 - Math.SQRT2)
    expect(glassAt(3, 3)).toBe('red')
    turnSelection(-45)
    at(get('a').p0, 2, 2)
    flipSelection('x')
    at(get('a').p0, 4, 2)
    sizeSelection(4, 1)
    const b = boxOf(S().project.lines)
    expect([b.minX, b.maxX, b.minY, b.maxY].map((v) => +v.toFixed(4))).toEqual([1, 5, 2.5, 3.5])
  })

  it('curves turn with their bend', () => {
    S().loadProject({ ...newProject('t', 20, 20), lines: [{ ...L('k', 2, 5, 6, 5), c1: { x: 3, y: 3 }, c2: { x: 5, y: 3 } }] })
    S().set({ selection: ['k'] })
    const bulge = boxOf([get('k')])
    turnSelection(180)
    const b = boxOf([get('k')])
    expect(b.maxY - b.minY).toBeCloseTo(bulge.maxY - bulge.minY, 4)
    // it bulged up, and now it bulges down
    expect(get('k').c1!.y).toBeGreaterThan(get('k').p0.y)
  })

  it('lines joined to the selection follow it', () => {
    S().loadProject({ ...newProject('t', 20, 20), lines: [...square, L('stem', 4, 2, 20, 2)] })
    S().set({ selection: all })
    nudgeSelection({ x: 0, y: 1 })
    at(get('stem').p0, 4, 3)
    expect(result().gaps).toHaveLength(0)
  })

  it('a run of nudges is one step', () => {
    nudgeSelection({ x: 0.0625, y: 0 })
    nudgeSelection({ x: 0.0625, y: 0 })
    S().commitPending()
    expect(S().steps.map((s) => s.label)).toEqual(['Nudged lines'])
    S().undo()
    at(get('a').p0, 2, 2)
  })

  it('copies move off the lines they were copied from without pulling them', () => {
    duplicateSelection()
    S().set({ project: { ...S().project } })
    const [first] = S().selection
    // bring it exactly over the original, then on past it
    nudgeSelection({ x: -0.5, y: -0.5 })
    nudgeSelection({ x: 5, y: 0 })
    at(get('a').p0, 2, 2)
    at(get(first).p0, 7, 2)
    expect(glassAt(8, 3)).toBe('red')
  })

  it('with symmetry on, the match is turned the other way', () => {
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    copySelection()
    S().loadProject(newProject('t', 20, 20))
    pasteLines({ x: 3, y: 3 })
    expect(S().project.lines).toHaveLength(8)
    turnSelection(30)
    const { pieces } = result()
    expect(pieces).toHaveLength(3)
    const mirrored = S().project.lines.slice(4).flatMap((l) => [l.p0, l.p1])
    for (const l of S().project.lines.slice(0, 4)) expect(mirrored.some((q) => Math.hypot(q.x - (20 - l.p0.x), q.y - l.p0.y) < 1e-6)).toBe(true)
  })

  it('invert undoes a map', () => {
    const m: [number, number, number, number, number, number] = [2, 1, -1, 3, 4, 5]
    at(applyAffine(multiply(invert(m), m), { x: 7, y: -2 }), 7, -2)
  })
})
