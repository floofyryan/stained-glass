import { describe, expect, it } from 'vitest'
import type { SeamSettings } from '../../model/types'
import { offsetPolygon } from '../offset'
import { area, bbox, distToPolyBoundary, perimeter, polyPolyDistance, polygonsOverlap, signedArea } from '../polygon'
import { detectPieces } from '../regions'
import { cuttingPieces, polygonArea, seamGap } from '../seams'
import { circle, L, rng } from './helpers'

const foil: SeamSettings = { method: 'foil', foilGap: 1 / 32, cameHeart: 1 / 16, borderInset: 1 / 16 }
const came: SeamSettings = { method: 'came', foilGap: 1 / 32, cameHeart: 1 / 16, borderInset: 3 / 32 }

describe('offsetPolygon', () => {
  it('shrinks a square uniformly', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
    ]
    const o = offsetPolygon(sq, 0.5)!
    expect(area(o)).toBeCloseTo(9, 9)
    const bb = bbox(o)
    expect(bb.minX).toBeCloseTo(0.5, 9)
    expect(bb.maxY).toBeCloseTo(3.5, 9)
  })

  it('honours per-edge distances', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
    ]
    const o = offsetPolygon(sq, [0.1, 0.2, 0.3, 0.4])!
    const bb = bbox(o)
    expect(bb.minY).toBeCloseTo(0.1, 9)
    expect(bb.maxX).toBeCloseTo(3.8, 9)
    expect(bb.maxY).toBeCloseTo(3.7, 9)
    expect(bb.minX).toBeCloseTo(0.4, 9)
  })

  it('removes edges that invert on tight curves and returns null when the shape vanishes', () => {
    const tri = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0.5, y: 0.2 },
    ]
    expect(offsetPolygon(tri, 0.5)).toBeNull()
    // a notch narrower than the offset disappears cleanly
    const notched = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 1.02, y: 2 },
      { x: 1.02, y: 1 },
      { x: 0.98, y: 1 },
      { x: 0.98, y: 2 },
      { x: 0, y: 2 },
    ]
    const o = offsetPolygon(notched, 0.1)!
    expect(o).not.toBeNull()
    expect(signedArea(o)).toBeGreaterThan(0)
  })
})

describe('cutting pieces', () => {
  it('two halves keep the finished size: piece + gap + piece + borders = panel', () => {
    for (const s of [foil, came]) {
      const r = detectPieces(10, 8, [L(4, 0, 4, 8)])
      const cut = cuttingPieces(r.pieces, s)
      const left = cut.find((c) => bbox(c.outline).minX < 2)!
      const right = cut.find((c) => bbox(c.outline).minX > 2)!
      const bl = bbox(left.outline)
      const br = bbox(right.outline)
      const g = seamGap(s)
      const b = s.borderInset
      expect(bl.minX).toBeCloseTo(b, 9)
      expect(bl.maxX).toBeCloseTo(4 - g / 2, 9)
      expect(br.minX).toBeCloseTo(4 + g / 2, 9)
      expect(br.maxX).toBeCloseTo(10 - b, 9)
      expect(bl.minY).toBeCloseTo(b, 9)
      expect(bl.maxY).toBeCloseTo(8 - b, 9)
      const width = bl.maxX - bl.minX + g + (br.maxX - br.minX) + 2 * b
      expect(width).toBeCloseTo(10, 9)
      expect(polyPolyDistance(left.outline, right.outline)).toBeCloseTo(g, 9)
    }
  })

  it('every pair of neighbouring pieces is exactly one seam gap apart (straight grid)', () => {
    const r = detectPieces(9, 9, [L(3, 0, 3, 9), L(6, 0, 6, 9), L(0, 3, 9, 3), L(0, 6, 9, 6), L(0, 0, 9, 9)])
    const cut = cuttingPieces(r.pieces, foil)
    for (let i = 0; i < cut.length; i++)
      for (let j = i + 1; j < cut.length; j++) {
        expect(polygonsOverlap(cut[i].outline, cut[j].outline)).toBe(false)
        expect(polyPolyDistance(cut[i].outline, cut[j].outline)).toBeGreaterThanOrEqual(foil.foilGap - 1e-9)
      }
    // pieces sharing an edge sit exactly one gap apart
    const sharesEdge = (a: number, b: number) =>
      r.pieces[a].outer.some((p, k, o) => {
        const q = o[(k + 1) % o.length]
        return distToPolyBoundary({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, r.pieces[b].outer) < 1e-9
      })
    let checked = 0
    for (let i = 0; i < cut.length; i++)
      for (let j = i + 1; j < cut.length; j++)
        if (sharesEdge(i, j)) {
          checked++
          expect(polyPolyDistance(cut[i].outline, cut[j].outline)).toBeCloseTo(foil.foilGap, 9)
        }
    expect(checked).toBeGreaterThan(10)
  })

  it('island: disc and surround are one gap apart', () => {
    const r = detectPieces(10, 10, circle(5, 5, 2))
    const cut = cuttingPieces(r.pieces, came)
    const disc = cut.find((c) => c.holes.length === 0)!
    const ring = cut.find((c) => c.holes.length === 1)!
    expect(polyPolyDistance(disc.outline, ring.holes[0])).toBeCloseTo(came.cameHeart, 3)
    // shrunk disc: A - P·d + π·d² (offset of a convex polygon)
    const finished = r.pieces.find((p) => p.holes.length === 0)!
    const d = came.cameHeart / 2
    const expected = finished.area - perimeter(finished.outer) * d + Math.PI * d * d
    expect(polygonArea(disc)).toBeCloseTo(expected, 3)
  })

  it('curved designs: no overlaps, all gaps at least the seam width, border inset kept', () => {
    const rand = rng(3)
    for (let trial = 0; trial < 15; trial++) {
      const lines = []
      for (let i = 0; i < 4; i++)
        lines.push({
          id: 'c' + i,
          p0: { x: 0, y: 1 + rand() * 8 },
          c1: { x: 3, y: rand() * 10 },
          c2: { x: 7, y: rand() * 10 },
          p1: { x: 10, y: 1 + rand() * 8 },
        })
      lines.push(L(5, 0, 5, 10))
      const r = detectPieces(10, 10, lines)
      const cut = cuttingPieces(r.pieces, foil).filter((c) => !c.collapsed)
      for (const c of cut) {
        const bb = bbox(c.outline)
        expect(bb.minX).toBeGreaterThanOrEqual(foil.borderInset - 1e-6)
        expect(bb.minY).toBeGreaterThanOrEqual(foil.borderInset - 1e-6)
        expect(bb.maxX).toBeLessThanOrEqual(10 - foil.borderInset + 1e-6)
        expect(bb.maxY).toBeLessThanOrEqual(10 - foil.borderInset + 1e-6)
      }
      for (let i = 0; i < cut.length; i++)
        for (let j = i + 1; j < cut.length; j++) {
          const d = polyPolyDistance(cut[i].outline, cut[j].outline)
          // flattened curves on both sides: allow a tiny tolerance
          expect(d).toBeGreaterThan(foil.foilGap - 2e-3)
        }
    }
  })

  it('shrinking removes roughly perimeter × offset of area', () => {
    const r = detectPieces(12, 12, [...circle(6, 6, 3), L(0, 6, 3, 6)])
    const cut = cuttingPieces(r.pieces, foil)
    for (let i = 0; i < r.pieces.length; i++) expect(polygonArea(cut[i])).toBeLessThan(r.pieces[i].area)
    const total = cut.reduce((s, c) => s + polygonArea(c), 0)
    expect(total).toBeLessThan(144)
    expect(total).toBeGreaterThan(144 - 4 * 12 * foil.borderInset - 2 * Math.PI * 3 * foil.foilGap - 3 * foil.foilGap - 0.01)
  })
})
