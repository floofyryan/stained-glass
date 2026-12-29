import { describe, expect, it } from 'vitest'
import { signedArea } from '../geometry/polygon'
import { detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { defaultSeams } from '../model/defaults'
import { defaultPageSpec, patternDrawing, templatePages, type PrintSource } from './layout'
import { reverseCutting, reverseDrawing, sayReversed } from './reversed'

const lines = [{ id: 'a', p0: { x: 2, y: 0 }, p1: { x: 3, y: 6 } }]
const pieces = detectPieces(8, 6, lines).pieces
const src: PrintSource = { width: 8, height: 6, lines, pieces, cutting: cuttingPieces(pieces, defaultSeams()), assigned: new Map([[pieces[0].id, { id: 'g', seed: pieces[0].label, grainAngle: 30 }]]), library: [], leadWidth: 0.2 }
const o = { tint: false, glassNames: true, grain: true }

describe('printing reversed', () => {
  it('the pattern is a mirror image with its numbers in the mirrored places', () => {
    const d = patternDrawing(src, o)
    const r = reverseDrawing(d)
    expect(r.prims[0]).toMatchObject({ pts: [{ x: 6, y: 0 }, { x: 5, y: 6 }] })
    const text = (x: typeof d) => x.prims.flatMap((p) => (p.kind === 'text' ? [[p.text, +p.x.toFixed(4)]] : []))
    expect(text(r)).toEqual(text(d).map(([t, x]) => [t, +(8 - (x as number)).toFixed(4)]))
    expect(reverseDrawing(r)).toEqual(d)
  })

  it('templates are turned over, same size, and say so', () => {
    const r = reverseCutting(src)
    r.cutting.forEach((c, i) => {
      expect(signedArea(c.outline)).toBeCloseTo(signedArea(src.cutting[i].outline))
      expect(Math.min(...c.outline.map((p) => p.x))).toBeCloseTo(8 - Math.max(...src.cutting[i].outline.map((p) => p.x)))
    })
    expect(r.assigned.get(pieces[0].id)!.grainAngle).toBe(150)
    const pages = sayReversed(templatePages(r, o, defaultPageSpec()))
    expect(pages[0].title).toContain('(reversed)')
    expect(pages[0].prims.some((p) => p.kind === 'text' && p.text.startsWith('REVERSED: Cutting templates'))).toBe(true)
  })
})
