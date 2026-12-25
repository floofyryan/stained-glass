import { describe, expect, it } from 'vitest'
import type { LeadLine, PanelShape } from '../../model/types'
import { addShapedBorder, outlineLines, panelOf } from '../outline'
import { area } from '../polygon'
import { detectPieces } from '../regions'
import { clipLinesToPanel, dedupeLines, symmetricCopies } from '../shapes'

let n = 0
const id = () => `t${n++}`
const SHAPES: [PanelShape, number, number, number][] = [
  // shape, W, H, expected area
  [{ kind: 'oval' }, 12, 12, Math.PI * 36],
  [{ kind: 'oval' }, 10, 16, Math.PI * 5 * 8],
  [{ kind: 'rounded', radius: 2 }, 12, 16, 12 * 16 - (4 - Math.PI) * 4],
  [{ kind: 'arch', rise: 6 }, 12, 20, 12 * 14 + (Math.PI * 36) / 2],
  [{ kind: 'polygon', sides: 4 }, 10, 10, 50],
  [{ kind: 'polygon', sides: 8 }, 12, 12, 2 * 144 * (Math.SQRT2 - 1)],
  [{ kind: 'gothic', rise: 9 }, 10, 18, 0],
]

describe('panel outlines', () => {
  it('are closed loops', () => {
    for (const [s, W, H] of SHAPES) {
      const ls = outlineLines(W, H, s)
      ls.forEach((l, i) => expect(l.p1).toEqual(ls[(i + 1) % ls.length].p0))
    }
  })

  it('enclose the right area as one piece', () => {
    for (const [s, W, H, A] of SHAPES) {
      const p = panelOf(W, H, s)
      const r = detectPieces(W, H, [], { outline: p.lines })
      expect(r.pieces.length).toBe(1)
      if (A) expect(r.pieces[0].area).toBeCloseTo(A, 1)
      expect(r.pieces[0].edgeKinds.every((k) => k === 'border')).toBe(true)
    }
  })

  it('makes a regular octagon in a square box', () => {
    const p = panelOf(12, 12, { kind: 'polygon', sides: 8 })
    // side of a regular octagon 12 across the flats
    const side = 12 * (Math.SQRT2 - 1)
    p.lines.forEach((l) => expect(Math.hypot(l.p1.x - l.p0.x, l.p1.y - l.p0.y)).toBeCloseTo(side, 6))
  })

  it('makes a pointed arch whose apex is at the top centre', () => {
    const p = panelOf(10, 20, { kind: 'gothic' })
    const apex = p.lines.find((l) => Math.abs(l.p1.x - 5) < 1e-9 && Math.abs(l.p1.y) < 1e-9)
    expect(apex).toBeTruthy()
    const r = detectPieces(10, 20, [], { outline: p.lines })
    expect(r.pieces.length).toBe(1)
  })

  it('cuts lines at a circle and keeps the inside', () => {
    const p = panelOf(12, 12, { kind: 'oval' })
    const across: LeadLine = { id: 'x', p0: { x: -2, y: 6 }, p1: { x: 14, y: 6 } }
    const inside = clipLinesToPanel([across], p, 'inside', id)
    expect(inside.length).toBe(1)
    expect(inside[0].p0.x).toBeCloseTo(0, 4)
    expect(inside[0].p1.x).toBeCloseTo(12, 4)
    const outside = clipLinesToPanel([across], p, 'outside', id)
    expect(outside.length).toBe(2)
  })

  it('lines across a circle make clean pieces; lines outside it are ignored', () => {
    const p = panelOf(12, 12, { kind: 'oval' })
    const lines: LeadLine[] = [
      { id: 'a', p0: { x: 0, y: 6 }, p1: { x: 12, y: 6 } },
      { id: 'b', p0: { x: 6, y: 0 }, p1: { x: 6, y: 12 } },
    ]
    const r = detectPieces(12, 12, lines, { outline: p.lines })
    expect(r.pieces.length).toBe(4)
    expect(r.gaps.length + r.looseEnds.length).toBe(0)
    r.pieces.forEach((pc) => expect(pc.area).toBeCloseTo(9 * Math.PI, 1))
  })

  it('radial symmetry in a circle sends spokes to the edge', () => {
    const p = panelOf(12, 12, { kind: 'oval' })
    const spoke: LeadLine = { id: 's', p0: { x: 6, y: 6 }, p1: { x: 6, y: 0 } }
    const copies = symmetricCopies([spoke], { mode: 'radial', count: 6, mirror: false }, 12, 12, [], id, p)
    expect(copies.length).toBe(5)
    for (const c of copies) expect(Math.hypot(c.p1.x - 6, c.p1.y - 6)).toBeCloseTo(6, 2)
    const r = detectPieces(12, 12, [spoke, ...copies], { outline: p.lines })
    expect(r.pieces.length).toBe(6)
    expect(r.looseEnds.length + r.gaps.length).toBe(0)
  })

  it('symmetry copies stop at an arch', () => {
    const p = panelOf(12, 16, { kind: 'arch' })
    // a line to the bottom edge, mirrored top/bottom, would poke out above the arch
    const l: LeadLine = { id: 'v', p0: { x: 2, y: 10 }, p1: { x: 2, y: 16 } }
    const copies = symmetricCopies([l], { mode: 'mirror-y', count: 2, mirror: false }, 12, 16, [], id, p)
    for (const c of copies) for (const q of [c.p0, c.p1]) expect(q.y).toBeGreaterThan(1.5)
  })

  it('borders on every shape divide into cuttable pieces with no loose ends', () => {
    for (const [s, W, H] of SHAPES) {
      const p = panelOf(W, H, s)
      const design: LeadLine[] = [{ id: 'd', p0: { x: W / 2, y: 0 }, p1: { x: W / 2, y: H } }]
      const r = addShapedBorder(p, clipLinesToPanel(design, p, 'inside', id), 1, 'fit', undefined, id, (ls, inner) => clipLinesToPanel(ls, inner, 'inside', id), dedupeLines)
      if ('error' in r) throw new Error(r.error)
      const det = detectPieces(W, H, r.lines, { outline: p.lines })
      expect(det.gaps.length + det.looseEnds.length + det.dangling.length).toBe(0)
      // no ring piece: every piece's outline has no holes, and the band has several pieces
      expect(det.pieces.every((pc) => pc.holes.length === 0)).toBe(true)
      expect(det.pieces.length).toBeGreaterThanOrEqual(4)
      const total = det.pieces.reduce((a, pc) => a + pc.area, 0)
      expect(total).toBeCloseTo(area(p.poly), 1)
    }
  })

  it('refuses a border under an arch that reaches the bottom', () => {
    const p = panelOf(12, 6, { kind: 'arch', rise: 6 })
    const r = addShapedBorder(p, [], 1, 'keep', undefined, id, (l) => l, dedupeLines)
    expect('error' in r).toBe(true)
  })
})

describe('custom outlines', () => {
  it('orders a scrambled loop, reversing lines as needed', async () => {
    const { loopFromLines } = await import('../outline')
    const sq = [
      { p0: { x: 0, y: 0 }, p1: { x: 4, y: 0 } },
      { p0: { x: 4, y: 4 }, p1: { x: 4, y: 0 } },
      { p0: { x: 0, y: 4 }, p1: { x: 0, y: 0 } },
      { p0: { x: 4, y: 4 }, p1: { x: 0, y: 4 }, c1: { x: 3, y: 6 }, c2: { x: 1, y: 6 } },
    ]
    const loop = loopFromLines(sq)!
    expect(loop.length).toBe(4)
    loop.forEach((l, i) => expect(l.p1).toEqual(loop[(i + 1) % 4].p0))
    expect(loopFromLines(sq.slice(0, 3))).toBeNull()
    const p = panelOf(4, 5.5, { kind: 'custom', path: loop })
    const r = detectPieces(4, 5.5, [{ id: 'm', p0: { x: 0, y: 2 }, p1: { x: 4, y: 2 } }], { outline: p.lines })
    expect(r.pieces.length).toBe(2)
  })
})
