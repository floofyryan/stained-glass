import { describe, expect, it } from 'vitest'
import { defaultChecks } from '../../model/defaults'
import type { LeadLine } from '../../model/types'
import { checkStructure } from '../checks'
import { detectPieces } from '../regions'
import { L } from './helpers'

const run = (W: number, H: number, lines: LeadLine[], hingeLength = 12) =>
  checkStructure(W, H, lines, detectPieces(W, H, lines).graph, { ...defaultChecks(), hingeLength })
const count = (r: ReturnType<typeof run>, k: string) => r.filter((i) => i.kind === k).length

describe('hinge checks', () => {
  it('flags a straight line right across a large panel, even when drawn in pieces', () => {
    const r = run(16, 20, [L(0, 10, 5, 10), L(5, 10, 11, 10), L(11, 10, 16, 10), L(5, 0, 5, 10)])
    expect(count(r, 'hinge-line')).toBe(1)
    expect(r[0].at.y).toBeCloseTo(10, 6)
  })

  it('ignores runs shorter than the limit, and lines that stop short of an edge', () => {
    expect(count(run(9, 7, [L(0, 4, 9, 4)]), 'hinge-line')).toBe(0)
    expect(count(run(16, 20, [L(0, 10, 15, 10)]), 'hinge-line')).toBe(0)
  })

  it('a jog in the line breaks the hinge', () => {
    const r = run(16, 20, [L(0, 10, 8, 10), L(8, 10, 8, 11), L(8, 11, 16, 11)])
    expect(count(r, 'hinge-line')).toBe(0)
  })

  it('flags diagonal hinge lines too', () => {
    expect(count(run(16, 16, [L(0, 0, 16, 16)]), 'hinge-line')).toBe(1)
  })

  it('flags four-way crossings but not T-joints', () => {
    expect(count(run(10, 10, [L(5, 0, 5, 10), L(0, 5, 10, 5)], 100), 'hinge-point')).toBe(1)
    // offset T-joints instead of a crossing
    expect(count(run(10, 10, [L(5, 0, 5, 10), L(0, 5, 5, 5), L(5, 6, 10, 6)], 100), 'hinge-point')).toBe(0)
    // three lines meeting at a point is not a crossing
    expect(count(run(10, 10, [L(5, 5, 5, 0), L(5, 5, 0, 10), L(5, 5, 10, 10)], 100), 'hinge-point')).toBe(0)
  })
})
