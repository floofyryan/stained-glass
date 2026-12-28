import { describe, expect, it } from 'vitest'
import { detectPieces } from '../geometry/regions'
import { glassShowing, seamWidth, TAPES } from '../geometry/seams'
import { newProject } from './defaults'
import { exportProject, parseImport } from './fileFormat'
import { beadColors, SOLDER_FINISHES } from './solder'

const back = (solder: unknown) => {
  const r = parseImport(JSON.stringify(exportProject({ ...newProject(), solder: solder as string }, [])))
  if (r.kind !== 'project') throw new Error()
  return r.project
}
const light = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5), 16)

describe('solder colour', () => {
  it('is saved with the project, and only a real colour is read back', () => {
    expect(back('#a8613a').solder).toBe('#a8613a')
    expect('solder' in back(undefined)).toBe(false)
    expect('solder' in back('url(http://evil)')).toBe(false)
  })

  it('shades every finish from a dark edge to a light top, darker with light behind it', () => {
    for (const { color } of SOLDER_FINISHES) {
      const b = beadColors(color)
      expect(light(b.edge)).toBeLessThan(light(b.body))
      expect(light(b.body)).toBeLessThan(light(b.sheen))
      expect(light(beadColors(color, true).body)).toBeLessThan(light(b.body))
    }
  })
})

describe('copper tape', () => {
  const seams = newProject().seams
  it('sets the solder line: what folds onto both pieces, and the gap', () => {
    expect(seamWidth({ ...seams, tape: 7 / 32 })).toBeCloseTo(1 / 8)
    expect(seamWidth({ ...seams, tape: 1 / 4 })).toBeCloseTo(5 / 32)
    expect(seamWidth({ ...seams, tape: 1 / 4, foilGap: 1 / 16 })).toBeCloseTo(3 / 16)
    expect(seamWidth(seams)).toBe(seamWidth({ ...seams, tape: 7 / 32 }))
    expect(seamWidth({ ...seams, method: 'came', tape: 5 / 16 })).toBe(seamWidth({ ...seams, method: 'came' }))
  })

  it('hides more of a small piece the wider it is', () => {
    const line = { id: 'l', p0: { x: 1, y: 0 }, p1: { x: 1, y: 1 } }
    const [piece] = detectPieces(2, 1, [line]).pieces
    const shows = TAPES.map((tape) => glassShowing(piece, { ...seams, tape }))
    // 7/32: a 1 in square loses 1/16 to the seam and 1/8 at each of three outside edges
    expect(shows[1]).toBeCloseTo((1 - 3 / 16) * (1 - 1 / 4), 3)
    for (let i = 1; i < shows.length; i++) expect(shows[i]).toBeLessThan(shows[i - 1])
  })

  it('is saved with the project, and only a workable width is read back', () => {
    const read = (tape: unknown) => {
      const p = newProject()
      const r = parseImport(JSON.stringify(exportProject({ ...p, seams: { ...p.seams, tape: tape as number } }, [])))
      return r.kind === 'project' ? r.project.seams.tape : null
    }
    expect(read(1 / 4)).toBe(1 / 4)
    for (const bad of [undefined, 0, -1, 9, '1/4']) expect(read(bad)).toBeUndefined()
  })
})
