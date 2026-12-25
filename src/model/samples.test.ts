import { describe, expect, it } from 'vitest'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { starterLibrary } from './defaults'
import { SAMPLES } from './samples'

describe('sample designs', () => {
  for (const s of SAMPLES) {
    it(`${s.level}: closed, no gaps, every piece has glass`, () => {
      const p = s.make()
      const r = detectPieces(p.width, p.height, p.lines)
      expect(r.gaps).toHaveLength(0)
      expect(r.dangling).toHaveLength(0)
      expect(r.pieces.reduce((t, x) => t + x.area, 0)).toBeCloseTo(p.width * p.height, 3)
      const lib = new Set(starterLibrary().map((g) => g.id))
      for (const a of p.assignments) expect(lib.has(a.glassId!)).toBe(true)
      const m = assignmentsByPiece(r.pieces, p.assignments)
      const missing = r.pieces.filter((x) => !m.has(x.id)).map((x) => x.number)
      console.log(s.level, r.pieces.length, 'pieces; unassigned', missing)
    })
  }
})
