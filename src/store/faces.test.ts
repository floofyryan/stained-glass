import { beforeEach, describe, expect, it } from 'vitest'
import { newProject } from '../model/defaults'
import { STARTERS } from '../model/starters'
import type { LeadLine, Pt } from '../model/types'
import { detect } from './analysis'
import { deleteChosen, deletePiece } from './faces'
import { useStore } from './store'
import { nudgeSelection } from './arrange'
import { pieceAt } from '../geometry/regions'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const grid = [L('v1', 3, 0, 3, 9), L('v2', 6, 0, 6, 9), L('h1', 0, 3, 9, 3), L('h2', 0, 6, 9, 6)]
const box = (id: string, x: number, y: number, s: number) => [L(id + 0, x, y, x + s, y), L(id + 1, x + s, y, x + s, y + s), L(id + 2, x + s, y + s, x, y + s), L(id + 3, x, y + s, x, y)]
const found = () => detect(9, 9, S().project.lines)
const at = (x: number, y: number) => pieceAt(found().pieces, { x, y })!
const start = (lines: LeadLine[], extra = {}) => S().loadProject({ ...newProject(), width: 9, height: 9, lines, ...extra })
const closed = () => expect([found().looseEnds, found().dangling, found().gaps]).toEqual([[], [], []])
const glass = (id: string, seed: Pt) => ({ id, glassId: id, seed, grain: 0 })

beforeEach(() => S().set({ mode: 'draw', tool: 'select', symmetry: { mode: 'off', count: 8, mirror: false } }))

describe('deleting a piece', () => {
  it('a shape by itself goes, leaving what is round and inside it', () => {
    start([...box('a', 1, 1, 5), ...box('b', 2, 2, 1)])
    expect(deletePiece(at(1.5, 1.5))).toBe(true)
    expect(S().project.lines.map((l) => l.id)).toEqual(['b0', 'b1', 'b2', 'b3'])
  })
  it('one in a grid joins a neighbour, with no lead left open and the neighbour keeping its glass', () => {
    start(grid, { assignments: [glass('mid', { x: 4.5, y: 4.5 }), ...[[1.5, 4.5], [7.5, 4.5], [4.5, 1.5], [4.5, 7.5]].map(([x, y], i) => glass(`n${i}`, { x, y }))] })
    deletePiece(at(4.5, 4.5))
    expect(found().pieces).toHaveLength(8)
    closed()
    expect(at(4.5, 4.5).area).toBeCloseTo(18)
    expect(S().project.assignments.map((a) => a.glassId)).toEqual(['n0', 'n1', 'n2', 'n3'])
    S().undo()
    expect(S().project.lines).toEqual(grid)
  })
  it('a point of the star goes, and the other four stay whole', () => {
    const star = STARTERS.find((s) => s.id === 'star')!
    start(star.lines.map((l) => ({ ...l, p0: { x: l.p0.x + 4.5, y: l.p0.y + 4.5 }, p1: { x: l.p1.x + 4.5, y: l.p1.y + 4.5 } })))
    expect(found().pieces).toHaveLength(6)
    deletePiece(at(4.5, 3.5))
    expect(found().pieces).toHaveLength(5)
    closed()
  })
  it('matching pieces go too', () => {
    start([...box('a', 1, 1, 2), ...box('b', 6, 1, 2)])
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    deletePiece(at(2, 2))
    expect(S().project.lines).toEqual([])
    start(grid)
    deletePiece(at(1, 1))
    expect(found().pieces).toHaveLength(7)
    closed()
  })
  it('keeps off locked lines', () => {
    start(box('a', 1, 1, 2), { locked: ['a0'] })
    expect(deletePiece(at(2, 2))).toBe(false)
    start(grid, { locked: ['v1', 'v2', 'h1'] })
    expect(deletePiece(at(4.5, 4.5))).toBe(true)
    expect(at(4.5, 4.5)).toBe(at(4.5, 7.5))
  })
  it('the Delete key takes the picked piece wherever it has been nudged to, or else the lines', () => {
    start([...box('a', 1, 1, 1), ...box('b', 4, 4, 1)])
    const sel = ['a0', 'a1', 'a2', 'a3']
    S().set({ selection: sel, face: { at: { x: 1.1, y: 1.1 }, sel } })
    nudgeSelection({ x: 2, y: 0 })
    deleteChosen()
    expect(S().project.lines.map((l) => l.id)).toEqual(['b0', 'b1', 'b2', 'b3'])
    S().set({ selection: ['b0'] })
    deleteChosen()
    expect(S().project.lines).toHaveLength(3)
  })
})
