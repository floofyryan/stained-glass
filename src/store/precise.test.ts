import { beforeEach, describe, expect, it } from 'vitest'
import { flattenLine, nearestOnLine } from '../geometry/bezier'
import { angleOf, atAngle, runsOf } from '../geometry/parallel'
import { signedArea } from '../geometry/polygon'
import { newProject } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { detect } from './analysis'
import { addParallel, parallelSides, setLine, slopeOf } from './precise'
import { useStore } from './store'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number, ...c: number[]): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 }, ...(c.length ? { c1: { x: c[0], y: c[1] }, c2: { x: c[2], y: c[3] } } : {}) })
const load = (lines: LeadLine[]) => S().loadProject({ ...newProject('t', 12, 12), lines })
const get = (id: string) => S().project.lines.find((l) => l.id === id)!
const side = (ids: string[], d: number, label: string) => parallelSides(ids, d).find((s) => s.label === label)!.lines()
const looseEnds = () => {
  const r = detect(12, 12, S().project.lines)
  return r.gaps.length + r.looseEnds.length
}
beforeEach(() => S().set({ symmetry: { mode: 'off', count: 8, mirror: false } }))

describe('typed length and angle', () => {
  it('angles read as people say them', () => {
    expect(angleOf({ x: 1, y: 0 })).toBe(0)
    expect(angleOf({ x: 0, y: -1 })).toBe(90)
    expect(angleOf(atAngle(210))).toBeCloseTo(210)
    expect(String(angleOf(atAngle(18.4)))).toBe('18.4')
    expect(angleOf({ x: 1, y: 1e-9 })).toBe(0)
  })

  it('moves the freer end, and what is joined follows', () => {
    load([L('a', 0, 5, 4, 5), L('b', 4, 5, 6, 8)])
    // b's far end is free, its near end is held by a
    setLine(get('b'), 5, 0)
    expect(get('b').p0).toEqual({ x: 4, y: 5 })
    expect(get('b').p1.x).toBeCloseTo(9)
    expect(slopeOf(get('b'))).toBe(0)
    // a sits on the edge at one end, so the joint with b is what moves
    setLine(get('a'), 3, 0)
    expect(get('b').p0.x).toBeCloseTo(3)
  })

  it('keeps pointing the way it did, whichever of the two angles is typed', () => {
    load([L('a', 6, 6, 3, 6)])
    setLine(get('a'), 2, 0)
    expect(get('a').p1.x).toBeCloseTo(4)
    setLine(get('a'), 2, 90)
    expect(Math.abs(get('a').p1.y - 6)).toBeCloseTo(2)
  })

  it('does the match too', () => {
    load([L('a', 2, 2, 4, 2), L('b', 10, 2, 8, 2)])
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    setLine(get('a'), 1, 0)
    expect(get('b').p1.x).toBeCloseTo(9)
  })
})

describe('parallel copies', () => {
  it('from edge to edge, still reaching it', () => {
    load([L('a', 0, 4, 12, 7)])
    addParallel(side(['a'], 1, 'Below'))
    expect(S().project.lines).toHaveLength(2)
    expect(looseEnds()).toBe(0)
    const c = S().project.lines[1]
    expect(nearestOnLine(get('a'), { x: (c.p0.x + c.p1.x) / 2, y: (c.p0.y + c.p1.y) / 2 }).d).toBeCloseTo(1)
    expect(c.p0.y).toBeGreaterThan(4.9)
  })

  it('a closed shape, inside and outside, with sharp corners', () => {
    const box = [L('a', 3, 3, 9, 3), L('b', 9, 9, 9, 3), L('c', 9, 9, 3, 9), L('d', 3, 3, 3, 9)]
    load(box)
    const area = (ls: LeadLine[]) => Math.abs(signedArea(runsOf(ls)[0].lines.map((l) => l.p0)))
    const ids = ['a', 'b', 'c', 'd']
    expect(area(side(ids, 0.5, 'Inside'))).toBeCloseTo(25)
    expect(area(side(ids, 0.5, 'Outside'))).toBeCloseTo(49)
    expect(side(ids, 0.5, 'Both')).toHaveLength(8)
  })

  it('curves stay an even distance away', () => {
    load([L('a', 0, 6, 12, 6, 4, 0, 8, 12)])
    const c = side(['a'], 0.6, 'Above')
    const pts = c.flatMap((l) => flattenLine(l)).filter((p) => p.x > 1 && p.x < 11)
    expect(pts.length).toBeGreaterThan(10)
    for (const p of pts) expect(Math.abs(nearestOnLine(get('a'), p).d - 0.6)).toBeLessThan(0.02)
    addParallel(c)
    expect(looseEnds()).toBe(0)
  })

  it('a run of curves and lines with corners stays joined up', () => {
    load([L('a', 0, 8, 4, 4, 1, 5, 2, 4), L('b', 4, 4, 7, 9), L('c', 12, 6, 7, 9, 10, 5, 8, 6)])
    for (const which of ['Above', 'Below']) {
      load(S().project.lines.slice(0, 3))
      addParallel(side(['a', 'b', 'c'], 0.4, which))
      expect(looseEnds()).toBe(0)
      expect(detect(12, 12, S().project.lines).pieces).toHaveLength(3)
    }
  })

  it('ends on whatever the original ended on', () => {
    load([L('w', 8, 0, 8, 12), L('a', 0, 5, 8, 5)])
    addParallel(side(['a'], 0.5, 'Both'))
    expect(S().project.lines).toHaveLength(4)
    expect(looseEnds()).toBe(0)
  })
})
