import { beforeEach, describe, expect, it } from 'vitest'
import { FILL_SIZES } from '../geometry/fills'
import { newProject } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { detect } from './analysis'
import { cornerCount, fillPiece, roundSelection } from './fill'
import { useStore } from './store'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const now = () => detect(S().project.width, S().project.height, S().project.lines, S().project.shape)
const sound = () => {
  const r = now()
  expect(r.gaps).toHaveLength(0)
  expect(r.looseEnds).toHaveLength(0)
  expect(r.dangling).toHaveLength(0)
  expect(r.pieces.reduce((t, p) => t + p.area, 0)).toBeCloseTo(S().project.width * S().project.height, 1)
  return r.pieces
}
const load = (lines: LeadLine[], over = {}) => S().loadProject({ ...newProject('t', 12, 12), lines, ...over })
const circle = (cx: number, cy: number, r: number): LeadLine[] => {
  const k = r * 0.5522847498
  const at = [[0, -1], [1, 0], [0, 1], [-1, 0]]
  return at.map(([x, y], i) => {
    const [u, v] = at[(i + 1) % 4]
    return { id: `o${i}`, p0: { x: cx + x * r, y: cy + y * r }, p1: { x: cx + u * r, y: cy + v * r }, c1: { x: cx + x * r + u * k, y: cy + y * r + v * k }, c2: { x: cx + u * r + x * k, y: cy + v * r + y * k } }
  })
}

beforeEach(() => S().set({ symmetry: { mode: 'off', count: 8, mirror: false }, fill: { kind: 'diamond', ...FILL_SIZES.diamond, count: 8, from: 'click' } }))

describe('rounding corners', () => {
  const box = [L('a', 2, 2, 8, 2), L('b', 8, 2, 8, 8), L('c', 8, 8, 2, 8), L('d', 2, 8, 2, 2)]

  it('one corner, as a true arc', () => {
    load(box, { assignments: [{ id: 'g', seed: { x: 7.9, y: 2.1 }, glassId: 'red' }] })
    S().set({ selection: ['a', 'b'] })
    expect(cornerCount(S().project, S().selection)).toBe(1)
    roundSelection(1)
    const arc = S().project.lines[4]
    for (const t of [0.25, 0.5, 0.75]) {
      const u = 1 - t
      const at = (k: 'x' | 'y') => u ** 3 * arc.p0[k] + 3 * u * u * t * arc.c1![k] + 3 * u * t * t * arc.c2![k] + t ** 3 * arc.p1[k]
      expect(Math.hypot(at('x') - 7, at('y') - 3)).toBeCloseTo(1, 2)
    }
    const inner = sound().find((p) => p.area > 30 && p.area < 36)!
    expect(inner.area).toBeCloseTo(36 - (1 - Math.PI / 4), 1)
    // the glass had been held in the corner that went
    const seed = S().project.assignments[0].seed
    expect(Math.hypot(seed.x - 7, seed.y - 3)).toBeLessThan(6)
    expect(seed).not.toEqual({ x: 7.9, y: 2.1 })
  })

  it('a whole shape, with a radius that would not fit', () => {
    load(box)
    S().set({ selection: ['a', 'b', 'c', 'd'] })
    roundSelection(20)
    expect(S().project.lines).toHaveLength(8)
    sound()
  })

  it('takes other lead at the corner along, and what rested on the part cut off', () => {
    load([...box, L('e', 8, 2, 12, 0), L('f', 8, 2.3, 12, 2.3)])
    S().set({ selection: ['a', 'b'] })
    roundSelection(1)
    expect(sound()).toHaveLength(3)
  })

  it('leaves corners on the edge or on other lead, and smooth joins', () => {
    load([L('a', 2, 5, 5, 0), L('b', 5, 0, 8, 5), L('c', 2, 5, 8, 5)])
    expect(cornerCount(S().project, ['a', 'b'])).toBe(0)
    load(circle(6, 6, 2))
    expect(cornerCount(S().project, ['o0', 'o1', 'o2', 'o3'])).toBe(0)
  })

  it('rounds the matching corner too', () => {
    load([L('a', 1, 1, 3, 1), L('b', 3, 1, 3, 4), L('c', 3, 4, 1, 1), L('A', 11, 1, 9, 1), L('B', 9, 1, 9, 4), L('C', 9, 4, 11, 1)])
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false }, selection: ['a', 'b'] })
    roundSelection(0.5)
    const [p, q] = S().project.lines.slice(6)
    expect(p.p0.x + q.p0.x).toBeCloseTo(12)
    sound()
  })
})

describe('background fills', () => {
  const kinds = ['diamond', 'square', 'brick', 'ray'] as const
  for (const kind of kinds)
    it(`${kind}s fill round a circle with every line closed`, () => {
      load(circle(6, 6, 2.5), { assignments: [{ id: 'g', seed: { x: 1, y: 1 }, glassId: 'blue' }, { id: 'h', seed: { x: 6, y: 6 }, glassId: 'red' }] })
      S().set({ fill: { kind, ...FILL_SIZES[kind], count: 9, from: 'middle' } })
      expect(fillPiece({ x: 1, y: 1 })).toBe(true)
      const pieces = sound()
      expect(pieces.length).toBeGreaterThan(9)
      expect(S().project.assignments.filter((a) => a.glassId === 'blue')).toHaveLength(pieces.length - 1)
      expect(S().project.assignments.filter((a) => a.glassId === 'red')).toHaveLength(1)
      expect(S().steps).toHaveLength(1)
    })

  it('fills shaped panels', () => {
    for (const shape of [{ kind: 'oval' }, { kind: 'arch' }, { kind: 'gothic' }] as const) {
      S().loadProject({ ...newProject('t', 12, 16), shape })
      expect(fillPiece({ x: 6, y: 8 })).toBe(true)
      const r = now()
      expect(r.gaps.length + r.looseEnds.length + r.dangling.length).toBe(0)
      expect(r.pieces.length).toBeGreaterThan(40)
    }
  })

  it('does the matching pieces with symmetry on, and starts rays on the mirror line', () => {
    load([L('m', 4, 0, 4, 12), L('n', 8, 0, 8, 12)])
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false }, fill: { kind: 'ray', width: 1, height: 1, count: 5, from: 'click' } })
    fillPiece({ x: 1, y: 5 })
    expect(sound()).toHaveLength(11)
    S().undo()
    fillPiece({ x: 5, y: 5 })
    expect(S().project.lines[2].p0).toEqual({ x: 6, y: 5 })
  })

  it('does nothing when the pattern is bigger than the piece or absurdly fine', () => {
    load([])
    S().set({ fill: { kind: 'square', width: 0.001, height: 0.001, count: 8, from: 'click' } })
    expect(fillPiece({ x: 5, y: 5 })).toBe(false)
  })
})
