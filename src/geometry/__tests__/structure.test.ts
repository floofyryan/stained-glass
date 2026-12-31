import { describe, expect, it } from 'vitest'
import { defaultChecks } from '../../model/defaults'
import type { Bar, LeadLine, SectionBreak } from '../../model/types'
import { checkStructure } from '../checks'
import { panelOf } from '../outline'
import { detectPieces } from '../regions'
import { findSections } from '../sections'
import { barFixed, estimateWeight, sizeAdvice, type Edge } from '../structure'
import { L } from './helpers'

const bar = (x0: number, y0: number, x1: number, y1: number): Bar => ({ id: `b${x0},${y0},${x1},${y1}`, a: { x: x0, y: y0 }, b: { x: x1, y: y1 } })
const setup = (W: number, H: number, lines: LeadLine[], breaks: SectionBreak[] = []) => {
  const { pieces, graph } = detectPieces(W, H, lines)
  const s = findSections(panelOf(W, H), lines, pieces, breaks, [])
  const lead = graph.edges.map(([u, v]): Edge => [graph.verts[u], graph.verts[v]])
  return { ...s, pieces, graph, lead }
}
const kinds = (W: number, H: number, lines: LeadLine[], bars: Bar[] = [], breaks: SectionBreak[] = []) => {
  const s = setup(W, H, lines, breaks)
  return checkStructure(W, H, lines, s.graph, defaultChecks(), undefined, { bars, cuts: s.cuts, lead: s.lead }).map((i) => i.kind)
}

describe('bars and hinge lines', () => {
  // a line right across a 24 × 30 panel, with short uprights above and below it
  const hinge = [L(0, 15, 24, 15), L(8, 0, 8, 15), L(16, 15, 16, 30), L(0, 8, 8, 8), L(16, 22, 24, 22)]

  it('is flagged without a bar', () => {
    expect(kinds(24, 30, hinge)).toEqual(['hinge-line'])
  })
  it('a bar crossing it, fixed on both sides, braces it', () => {
    expect(kinds(24, 30, hinge, [bar(12, 0, 12, 30)])).toEqual([])
    expect(kinds(24, 30, hinge, [bar(2, 8, 2, 30)])).toEqual([])
  })
  it('a bar along it braces it, in one length or several, but not along half of it', () => {
    expect(kinds(24, 30, hinge, [bar(0, 15, 24, 15)])).toEqual([])
    expect(kinds(24, 30, hinge, [bar(24, 15.1, 11, 15.1), bar(0, 15, 12, 15)])).toEqual([])
    expect(kinds(24, 30, hinge, [bar(0, 15, 12, 15)])).toEqual(['hinge-line'])
  })
  it('a bar elsewhere makes no difference', () => {
    expect(kinds(24, 30, hinge, [bar(0, 8, 24, 8), bar(12, 16, 12, 30), bar(0, 0, 24, 0)])).toEqual(['hinge-line'])
  })
  it('a bar that crosses it but isn’t fixed on both sides makes no difference', () => {
    // ends in the middle of the glass just past the line
    expect(kinds(24, 30, hinge, [bar(12, 0, 12, 15.5)])).toEqual(['hinge-line'])
    expect(kinds(24, 30, hinge, [bar(12, 12, 12, 20)])).toEqual(['hinge-line'])
  })
  it('a bar through a four-way joint braces it', () => {
    const cross = [L(5, 0, 5, 10), L(0, 5, 10, 5)]
    expect(kinds(10, 10, cross)).toEqual(['hinge-point'])
    expect(kinds(10, 10, cross, [bar(0, 5, 10, 5)])).toEqual([])
    expect(kinds(10, 10, cross, [bar(0, 7, 10, 7)])).toEqual(['hinge-point'])
  })
  it('knows when a bar has nothing to be fixed to', () => {
    const { lead } = setup(24, 30, hinge)
    expect(barFixed(bar(12, 0, 12, 30), lead)).toBe(true)
    expect(barFixed(bar(10, 2, 14, 2), lead)).toBe(false)
  })
})

describe('section breaks and hinge lines', () => {
  it('a line that is the break is no hinge, and crossings on it are not weak points', () => {
    const l = L(0, 15, 24, 15)
    const lines = [l, L(6, 0, 6, 30)]
    expect(kinds(24, 30, lines).sort()).toEqual(['hinge-line', 'hinge-line', 'hinge-point'])
    // the upright now only runs 15 in within each section, still long enough to fold
    expect(kinds(24, 30, lines, [], [{ id: 'k', lines: [l.id] }])).toEqual(['hinge-line', 'hinge-line'])
  })
  it('checks each section as a panel of its own', () => {
    const cut = L(0, 10, 24, 10)
    const breaks = [{ id: 'k', lines: [cut.id] }]
    // too short to matter in the top section, a hinge in the 20 in bottom one
    expect(kinds(24, 30, [cut, L(6, 0, 6, 10)], [], breaks)).toEqual([])
    expect(kinds(24, 30, [cut, L(6, 10, 6, 30)], [], breaks)).toEqual(['hinge-line'])
    // a bar that only braces the other section doesn't help
    expect(kinds(24, 30, [cut, L(6, 10, 6, 30)], [bar(0, 5, 24, 5)], breaks)).toEqual(['hinge-line'])
    expect(kinds(24, 30, [cut, L(6, 10, 6, 30)], [bar(0, 20, 24, 20)], breaks)).toEqual([])
  })
})

describe('weight and size', () => {
  it('adds glass, shared seams once, the edge and the bars inside', () => {
    const { sections } = setup(24, 24, [L(0, 12, 24, 12)])
    const w = estimateWeight(sections[0], sections[0].pieces, [bar(-6, 6, 24, 6)], 'foil')
    expect(w.seamLength).toBeCloseTo(24, 6)
    expect(w.edgeLength).toBeCloseTo(96, 6)
    expect(w.barLength).toBeCloseTo(24, 6)
    expect(w.glass).toBeCloseTo(6.4, 6)
    expect(w.total).toBeCloseTo(6.4 + 2 * 0.07 + 8 * 0.15 + 2 * 0.16, 6)
    expect(estimateWeight(sections[0], sections[0].pieces, [], 'came').total).toBeGreaterThan(w.total - 0.32)
  })
  it('warns by the limits given, and a bar softens it but never says it is strong enough', () => {
    const sq = (w: number, h: number, weight = 5) => ({ outer: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], holes: [], width: w, height: h, weight })
    const limits = { maxSide: 36, maxWeight: 25 }
    expect(sizeAdvice(sq(20, 20), [], limits, 'panel').tone).toBe('ok')
    expect(sizeAdvice(sq(40, 20), [], limits, 'panel').tone).toBe('warn')
    expect(sizeAdvice(sq(40, 20), [bar(1, 1, 3, 1)], limits, 'panel').tone).toBe('warn')
    const braced = sizeAdvice(sq(40, 20), [bar(20, 0, 20, 20)], limits, 'panel')
    expect(braced.tone).toBe('note')
    expect(braced.text).toMatch(/Ask an experienced/)
    expect(sizeAdvice(sq(20, 20, 30), [bar(10, 0, 10, 20)], limits, 'panel').tone).toBe('warn')
  })
})
