import { describe, expect, it } from 'vitest'
import { planLayout, type NestPiece } from '../geometry/nesting'
import { libraryAfterCut } from './cut'
import type { GlassSheet } from './types'

const sq = (x: number, y: number, s: number) => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
]
const opts = { cuttingRoom: 1 / 8, edgeTrim: 1 / 16, minScrap: 1.5, allowRotation: true }
const ruby: GlassSheet = { id: 'r', name: 'Ruby', color: '#b11', type: 'cathedral', width: 4, height: 6, quantity: 2, grain: 'none' }

describe('recording a cut', () => {
  it('uses up sheets and saves scraps that point at their parent glass', () => {
    const pieces: NestPiece[] = [{ pieceId: 'a', number: 1, outline: sq(0, 0, 3) }]
    const plans = planLayout(new Map([['r', pieces]]), [ruby], opts)
    const r = libraryAfterCut([ruby], plans, opts.minScrap)
    expect(r.usedSheets).toBe(1)
    expect(r.library.find((g) => g.id === 'r')!.quantity).toBe(1)
    const scraps = r.library.filter((g) => g.isScrap)
    expect(scraps.length).toBeGreaterThan(0)
    for (const s of scraps) {
      expect(s.parentId).toBe('r')
      expect(s.color).toBe(ruby.color)
      expect(Math.min(s.width, s.height)).toBeGreaterThanOrEqual(1.5)
    }
    // the biggest scrap is the strip under the 3 in square: ~4 × (6 - 3 - room)
    const big = scraps.reduce((m, s) => (s.width * s.height > m.width * m.height ? s : m))
    expect(big.width).toBeCloseTo(4, 1)
    expect(big.height).toBeGreaterThan(2.7)
    expect(big.height).toBeLessThan(3)
  })

  it('fills the saved scrap first next time and removes it when used', () => {
    const first = planLayout(new Map([['r', [{ pieceId: 'a', number: 1, outline: sq(0, 0, 3) }]]]), [ruby], opts)
    const lib = libraryAfterCut([ruby], first, opts.minScrap).library
    const second = planLayout(new Map([['r', [{ pieceId: 'b', number: 1, outline: sq(0, 0, 1) }]]]), lib, opts)
    const used = second[0].result.sheets
    expect(used).toHaveLength(1)
    expect(used[0].sheet.isScrap).toBe(true)
    const after = libraryAfterCut(lib, second, opts.minScrap).library
    expect(after.find((g) => g.id === used[0].sheet.glassId)).toBeUndefined() // the used scrap is gone
    expect(after.find((g) => g.id === 'r')!.quantity).toBe(1) // full sheets untouched
  })
})
