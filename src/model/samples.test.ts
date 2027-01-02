import { describe, expect, it } from 'vitest'
import { checkPieces, checkStructure } from '../geometry/checks'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { defaultChecks, starterLibrary } from './defaults'
import { grainAngleOf } from './glass'
import { SAMPLES } from './samples'

describe('sample designs', () => {
  for (const s of SAMPLES) {
    it(`${s.level}: closed, no gaps, every piece has glass, nothing to fix`, () => {
      const p = s.make()
      const lib = starterLibrary()
      const r = detectPieces(p.width, p.height, p.lines)
      expect(r.gaps).toHaveLength(0)
      expect(r.dangling).toHaveLength(0)
      expect(r.pieces.reduce((t, x) => t + x.area, 0)).toBeCloseTo(p.width * p.height, 3)
      const ids = new Set(lib.map((g) => g.id))
      for (const a of p.assignments) expect(ids.has(a.glassId!)).toBe(true)
      const assigned = assignmentsByPiece(r.pieces, p.assignments)
      expect(r.pieces.filter((x) => !assigned.has(x.id)).map((x) => x.number)).toEqual([])
      const issues = checkPieces({
        pieces: r.pieces,
        cutting: cuttingPieces(r.pieces, p.seams),
        assigned,
        library: lib,
        settings: defaultChecks(),
        layout: p.layout,
        grainOf: (id) => {
          const a = assigned.get(id)
          return grainAngleOf(a, lib.find((g) => g.id === a?.glassId))
        },
      })
      const structural = checkStructure(p.width, p.height, p.lines, r.graph, defaultChecks())
      expect([...issues, ...structural].map((i) => `${i.number}:${i.kind}`)).toEqual([])
    })
  }
})
