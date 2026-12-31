import { describe, expect, it } from 'vitest'
import { panelOf } from '../geometry/outline'
import { detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { findSections } from '../geometry/sections'
import { newProject, starterLibrary } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { defaultPageSpec, patternDrawing, tiledPages, type PrintSource } from './layout'
import { markStructure, inTurn, sectionPrint, sectionSource } from './sections'

const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const lines = [L('k', 0, 12, 24, 12), L('u', 9, 0, 9, 30)]
const { pieces } = detectPieces(24, 30, lines)
const { sections, cuts } = findSections(panelOf(24, 30), lines, pieces, [{ id: 'b', lines: ['k'] }], [{ id: 'n', seed: { x: 1, y: 1 }, name: 'Sky' }])
const whole: PrintSource = {
  width: 24,
  height: 30,
  lines,
  pieces,
  cutting: cuttingPieces(pieces, newProject().seams),
  assigned: new Map(pieces.map((p) => [p.id, { id: p.id, seed: p.label, glassId: 'g_ruby' }])),
  library: starterLibrary(),
  leadWidth: 0.11,
}
const bars = [{ id: 'r', a: { x: 4, y: 0 }, b: { x: 4, y: 30 } }]
const o = { tint: false, glassNames: true, grain: false }

describe('printing by section', () => {
  it('puts each hanger on the section it holds up', () => {
    const [sky, low] = sections.map((s) => sectionSource({ ...whole, hangers: [{ x: 2, y: 0 }, { x: 22, y: 0 }] }, s, bars).src.hangers)
    expect(sky).toEqual([{ x: 2, y: 0 }, { x: 22, y: 0 }])
    expect(low).toEqual([])
  })

  it('makes each section a full-size panel of its own with its own numbers', () => {
    const [sky, low] = sections.map((s) => sectionSource(whole, s, bars))
    expect([sky.src.width, sky.src.height, low.src.width, low.src.height]).toEqual([24, 12, 24, 18])
    expect(low.src.pieces.map((p) => p.number)).toEqual([3, 4])
    expect(low.src.lines.map((l) => [l.p0.y, l.p1.y])).toEqual([[0, 18]])
    // the bar is cut to the section
    expect(sky.bars[0].b.y - sky.bars[0].a.y).toBeCloseTo(12, 9)
    expect(low.bars[0].b.y - low.bars[0].a.y).toBeCloseTo(18, 9)
    for (const s of [sky, low]) for (const p of patternDrawing(s.src, o).prims) if (p.kind === 'poly') for (const q of p.pts) expect(q.x >= -1e-9 && q.y >= -1e-9 && q.x <= s.src.width + 1e-9 && q.y <= s.src.height + 1e-9).toBe(true)
  })
  it('gives each section a build sheet, pattern and templates that say which section they are', () => {
    const spec = defaultPageSpec()
    const pages = inTurn(sections.map((s) => sectionPrint(sectionSource(whole, s, bars), o, spec, 'Lake', 'foil', { pattern: true, templates: true })))
    const titles = pages.map((p) => p.title)
    expect(titles[0]).toBe('Sky – build sheet')
    expect(titles.filter((t) => t.startsWith('Lake – Sky – pattern'))).toHaveLength(tiledPages(patternDrawing(sectionSource(whole, sections[0], bars).src, o), spec, '').length)
    expect(titles.some((t) => t.startsWith('Section B: '))).toBe(true)
    const text = (i: number) => pages[i].prims.flatMap((p) => (p.kind === 'text' ? [p.text] : []))
    expect(text(0)).toContain('Ruby Red · 2 pieces')
    expect(text(0)).toContain('1, 2')
    const low = pages.findIndex((p) => p.title === 'Section B – build sheet')
    expect(text(low)).toContain('3, 4')
  })
  it('draws bars and breaks on the whole pattern, and leaves a plain one alone', () => {
    const d = patternDrawing(whole, o)
    expect(markStructure(d, [])).toBe(d)
    const m = markStructure(d, bars, cuts)
    expect(m.prims.filter((p) => p.kind === 'poly' && p.dash)).toHaveLength(cuts.length + 1)
    expect(m.prims.some((p) => p.kind === 'text' && p.text === 'Bar 30"')).toBe(true)
  })
})
