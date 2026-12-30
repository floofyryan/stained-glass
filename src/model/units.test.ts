import { describe, expect, it } from 'vitest'
import { formatFraction, parseInches } from './units'

describe('sizes in inches', () => {
  it('reads fractions, decimals and marks', () => {
    for (const [text, v] of [['12', 12], ['0.75', 0.75], ['.5', 0.5], ['3/16', 3 / 16], ['1 1/2', 1.5], ['1-1/2', 1.5], ['1 1/2"', 1.5], ['1 1/2”', 1.5], ['4 in', 4], ['4 inches', 4], ['0', 0]] as const) expect(parseInches(text), text).toBeCloseTo(v)
  })
  it('gives the sign to the whole size', () => {
    expect(parseInches('-1 1/2')).toBe(-1.5)
    expect(parseInches('-3/16')).toBeCloseTo(-3 / 16)
    expect(parseInches('−2')).toBe(-2)
    for (const v of [-1.5, -0.25, 3.0625]) expect(parseInches(formatFraction(v))).toBe(v)
  })
  it('refuses anything that is not a size', () => {
    for (const t of ['', 'abc', '1/0', '1 2', '1 2 3', '--2', '1 -1/2', '"']) expect(parseInches(t), t).toBeNull()
  })
})
