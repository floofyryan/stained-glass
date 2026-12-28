import { describe, expect, it } from 'vitest'
import type { Pt } from '../../model/types'
import { cutUp, faultOf, GOOD, POOR } from '../cutUp'
import { area } from '../polygon'

const P = (x: number, y: number): Pt => ({ x, y })
const round = (r: number, n = 48) => Array.from({ length: n }, (_, i) => P(20 + r * Math.cos((2 * Math.PI * i) / n), 20 + r * Math.sin((2 * Math.PI * i) / n)))
const down = { along: () => P(0, 1), size: 24 }
const total = (ps: Pt[][]) => ps.reduce((t, p) => t + area(p), 0)

describe('cutting a shape into pieces', () => {
  it('leaves a good piece alone', () => {
    const { pieces, cuts } = cutUp([P(0, 0), P(5, 0), P(5, 5), P(0, 5)], [], down, [])
    expect([pieces.length, cuts.length]).toEqual([1, 0])
  })
  it('divides a big one evenly, whichever way round it was drawn', () => {
    for (const p of [[P(0, 0), P(30, 0), P(30, 5), P(0, 5)], [P(0, 5), P(30, 5), P(30, 0), P(0, 0)]]) {
      const { pieces } = cutUp(p, [], down, [])
      expect(total(pieces)).toBeCloseTo(150, 6)
      expect(pieces.length).toBeGreaterThanOrEqual(5)
      expect(pieces.length).toBeLessThanOrEqual(8)
      for (const q of pieces) expect(faultOf(q)).toBeLessThan(POOR)
    }
  })
  it('brings a line to every inside corner', () => {
    const { pieces } = cutUp([P(0, 0), P(10, 0), P(10, 5), P(5, 5), P(5, 10), P(0, 10)], [], down, [])
    expect(pieces.length).toBeGreaterThan(1)
    expect(total(pieces)).toBeCloseTo(75, 6)
    for (const q of pieces) {
      expect(area(q)).toBeGreaterThan(GOOD.minArea)
      expect(faultOf(q)).toBeLessThan(POOR)
    }
  })
  it('opens up a ring', () => {
    const { pieces } = cutUp(round(9), [round(4)], { along: (p) => { const d = Math.hypot(p.x - 20, p.y - 20); return P((p.x - 20) / d, (p.y - 20) / d) }, size: 24 }, [])
    expect(total(pieces)).toBeCloseTo(area(round(9)) - area(round(4)), 6)
    expect(pieces.length).toBeGreaterThan(4)
    for (const q of pieces) expect(faultOf(q)).toBeLessThan(POOR)
  })
  it('knows a poor piece when it sees one', () => {
    expect(faultOf([P(0, 0), P(2, 0), P(2, 1), P(0, 1)])).toBeGreaterThan(POOR)
    expect(faultOf([P(0, 0), P(12, 0), P(12, 0.6), P(0, 0.6)])).toBeGreaterThan(POOR)
    expect(faultOf([P(0, 0), P(10, 0), P(10, 2)])).toBeGreaterThan(POOR)
    // two good halves with a narrow, curved waist
    const curve = Array.from({ length: 21 }, (_, i) => P(i * 0.6, 0.25 + ((i * 0.6 - 6) / 6) ** 2 * 3))
    expect(faultOf([...curve.map((p) => P(p.x, -p.y)), ...curve.toReversed()])).toBeGreaterThan(POOR)
  })
})
