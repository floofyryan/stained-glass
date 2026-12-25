import { describe, expect, it } from 'vitest'
import type { LeadLine } from '../../model/types'
import { assignmentsByPiece, detectPieces } from '../regions'
import { dist, segmentDistance, segmentIntersection } from '../vec'
import { circle, L, rng } from './helpers'

const sumArea = (r: ReturnType<typeof detectPieces>) => r.pieces.reduce((s, p) => s + p.area, 0)

describe('detectPieces', () => {
  it('empty panel is one piece', () => {
    const r = detectPieces(10, 8, [])
    expect(r.pieces).toHaveLength(1)
    expect(r.pieces[0].area).toBeCloseTo(80, 9)
    expect(r.pieces[0].edgeKinds.every((k) => k === 'border')).toBe(true)
    expect(r.dangling).toHaveLength(0)
  })

  it('a single chord splits the panel in two', () => {
    const r = detectPieces(10, 8, [L(4, 0, 4, 8)])
    expect(r.pieces).toHaveLength(2)
    const areas = r.pieces.map((p) => p.area).sort((a, b) => a - b)
    expect(areas[0]).toBeCloseTo(32, 9)
    expect(areas[1]).toBeCloseTo(48, 9)
    // each piece has exactly one interior edge
    for (const p of r.pieces) expect(p.edgeKinds.filter((k) => k === 'interior')).toHaveLength(1)
  })

  it('a grid of lines gives rows × columns pieces', () => {
    const lines = [L(2, 0, 2, 6), L(4, 0, 4, 6), L(0, 2, 6, 2), L(0, 4, 6, 4)]
    const r = detectPieces(6, 6, lines)
    expect(r.pieces).toHaveLength(9)
    for (const p of r.pieces) expect(p.area).toBeCloseTo(4, 9)
    // numbering is reading order
    expect(r.pieces.map((p) => [Math.round(p.label.x), Math.round(p.label.y)])).toEqual([
      [1, 1], [3, 1], [5, 1], [1, 3], [3, 3], [5, 3], [1, 5], [3, 5], [5, 5],
    ])
  })

  it('crossing diagonals make four triangles', () => {
    const r = detectPieces(4, 4, [L(0, 0, 4, 4), L(4, 0, 0, 4)])
    expect(r.pieces).toHaveLength(4)
    for (const p of r.pieces) expect(p.area).toBeCloseTo(4, 9)
  })

  it('reports a dangling line without creating a piece', () => {
    const r = detectPieces(10, 10, [L(2, 2, 6, 6)])
    expect(r.pieces).toHaveLength(1)
    expect(r.dangling.length).toBeGreaterThan(0)
    expect(r.looseEnds).toHaveLength(2)
    expect(r.gaps).toHaveLength(0)
  })

  it('detects a gap where a line stops just short of the border', () => {
    const r = detectPieces(10, 10, [L(5, 0, 5, 9.9)])
    expect(r.pieces).toHaveLength(1)
    expect(r.gaps).toHaveLength(1)
    expect(r.gaps[0].distance).toBeCloseTo(0.1, 6)
    expect(r.gaps[0].to.y).toBeCloseTo(10, 6)
  })

  it('treats an overshoot as a stub, not a gap, and still closes the piece', () => {
    const r = detectPieces(10, 10, [L(5, 0, 5, 10), L(0, 5, 5.1, 5)])
    expect(r.pieces).toHaveLength(3)
    expect(r.gaps).toHaveLength(0)
    expect(r.looseEnds).toHaveLength(1)
  })

  it('joins ends that are within tolerance (near-miss T junction)', () => {
    const r = detectPieces(10, 10, [L(5, 0, 5, 10), L(0, 5, 4.995, 5.003)])
    expect(r.pieces).toHaveLength(3)
    expect(sumArea(r)).toBeCloseTo(100, 3)
  })

  it('ignores exact duplicate and overlapping collinear lines', () => {
    const r = detectPieces(10, 10, [L(5, 0, 5, 10), L(5, 0, 5, 10), L(5, 2, 5, 7), L(5, 10, 5, 0)])
    expect(r.pieces).toHaveLength(2)
    expect(r.dangling).toHaveLength(0)
  })

  it('a line lying along the border changes nothing', () => {
    const r = detectPieces(10, 10, [L(2, 0, 8, 0)])
    expect(r.pieces).toHaveLength(1)
    expect(r.dangling).toHaveLength(0)
  })

  it('a free-floating circle becomes a piece and an island (hole) in its surround', () => {
    const r = detectPieces(10, 10, circle(5, 5, 2))
    expect(r.pieces).toHaveLength(2)
    const disc = r.pieces.find((p) => p.holes.length === 0)!
    const ring = r.pieces.find((p) => p.holes.length === 1)!
    expect(disc.area).toBeCloseTo(Math.PI * 4, 1)
    expect(ring.area).toBeCloseTo(100 - Math.PI * 4, 1)
    expect(sumArea(r)).toBeCloseTo(100, 6)
  })

  it('a circle tied to the border by a line is a C-shaped piece without a hole', () => {
    const r = detectPieces(10, 10, [...circle(5, 5, 2), L(7, 5, 10, 5)])
    expect(r.pieces).toHaveLength(2)
    expect(r.pieces.every((p) => p.holes.length === 0)).toBe(true)
    expect(sumArea(r)).toBeCloseTo(100, 6)
  })

  it('a circle crossed by a chord splits into four pieces', () => {
    const r = detectPieces(10, 10, [...circle(5, 5, 2), L(0, 5, 10, 5)])
    expect(r.pieces).toHaveLength(4)
    expect(sumArea(r)).toBeCloseTo(100, 6)
  })

  it('nested islands attach to the smallest containing piece', () => {
    const r = detectPieces(20, 20, [...circle(10, 10, 6), ...circle(10, 10, 2)])
    expect(r.pieces).toHaveLength(3)
    const withHoles = r.pieces.filter((p) => p.holes.length === 1)
    expect(withHoles).toHaveLength(2)
    expect(sumArea(r)).toBeCloseTo(400, 6)
  })

  it('ignores loops drawn completely outside the panel', () => {
    const r = detectPieces(10, 10, [...circle(20, 20, 2), L(9, 5, 14, 5), L(14, 5, 14, 2), L(14, 2, 9, 2), L(9, 2, 9, 5)])
    // the rectangle 9..14 × 2..5 crosses the border: only the inside part counts
    expect(sumArea(r)).toBeCloseTo(100, 6)
    expect(r.pieces).toHaveLength(2)
  })

  it('property: random border-to-border chords obey Euler (pieces = 1 + chords + crossings)', () => {
    const rand = rng(42)
    for (let trial = 0; trial < 200; trial++) {
      const W = 6 + rand() * 10
      const H = 6 + rand() * 10
      const n = 1 + Math.floor(rand() * 7)
      const onBorder = () => {
        const side = Math.floor(rand() * 4)
        const t = 0.05 + rand() * 0.9
        return side === 0 ? { x: t * W, y: 0 } : side === 1 ? { x: W, y: t * H } : side === 2 ? { x: t * W, y: H } : { x: 0, y: t * H }
      }
      const chords: LeadLine[] = []
      while (chords.length < n) {
        const a = onBorder()
        const b = onBorder()
        // skip chords along a single side and near-degenerate ones
        if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5) continue
        if ((a.x === b.x && (a.x === 0 || a.x === W)) || (a.y === b.y && (a.y === 0 || a.y === H))) continue
        chords.push(L(a.x, a.y, b.x, b.y))
      }
      let crossings = 0
      const xs: { x: number; y: number }[] = []
      for (let i = 0; i < chords.length; i++)
        for (let j = i + 1; j < chords.length; j++) {
          const h = segmentIntersection(chords[i].p0, chords[i].p1, chords[j].p0, chords[j].p1)
          if (h && h.t > 1e-6 && h.t < 1 - 1e-6) {
            crossings++
            xs.push(h.p)
          }
        }
      // keep configurations well clear of the 0.01 in join tolerance
      const clear = 0.05
      const tooClose =
        chords.some((c, i) => chords.some((o, j) => i !== j && [c.p0, c.p1].some((p) => segmentDistance(p, o.p0, o.p1) < clear))) ||
        xs.some((p, i) => xs.some((q, j) => i !== j && dist(p, q) < clear)) ||
        xs.some((p) => Math.min(p.x, p.y, W - p.x, H - p.y) < clear)
      if (tooClose) {
        trial--
        continue
      }
      const r = detectPieces(W, H, chords)
      expect(sumArea(r)).toBeCloseTo(W * H, 6)
      expect(r.pieces.length).toBe(1 + chords.length + crossings)
      expect(r.dangling).toHaveLength(0)
    }
  })

  it('property: random curves keep total area equal to the panel', () => {
    const rand = rng(7)
    for (let trial = 0; trial < 30; trial++) {
      const lines = []
      for (let i = 0; i < 5; i++) {
        const y0 = 1 + rand() * 8
        const y1 = 1 + rand() * 8
        lines.push({
          id: 'c' + i,
          p0: { x: 0, y: y0 },
          c1: { x: 3, y: rand() * 10 },
          c2: { x: 7, y: rand() * 10 },
          p1: { x: 10, y: y1 },
        })
      }
      const r = detectPieces(10, 10, lines)
      expect(sumArea(r)).toBeCloseTo(100, 4)
      for (const p of r.pieces) expect(p.area).toBeGreaterThan(0)
    }
  })

  it('assignment seeds follow the piece that contains them', () => {
    const r = detectPieces(10, 10, [L(5, 0, 5, 10)])
    const m = assignmentsByPiece(r.pieces, [{ id: 'a', seed: { x: 7, y: 3 }, glassId: 'g' }])
    const right = r.pieces.find((p) => p.label.x > 5)!
    expect(m.get(right.id)?.glassId).toBe('g')
    expect(m.size).toBe(1)
  })
})
