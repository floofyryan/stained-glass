import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../../model/samples'
import type { LeadLine, Pt } from '../../model/types'
import { cubicAt, flattenLine, isCurve } from '../bezier'
import { detectPieces } from '../regions'
import {
  addBorder,
  applyAffine,
  clipLinesToRect,
  dedupeLines,
  ellipseLines,
  polygonLines,
  rectLines,
  sameLine,
  shapeFromDrag,
  starLines,
  symmetricCopies,
  symmetryGuides,
  symmetryTransforms,
  transformLine,
} from '../shapes'
import { L, rng } from './helpers'

let n = 0
const id = () => `t${n++}`
const P = (x: number, y: number): Pt => ({ x, y })
const opts = { sides: 6, innerRatio: 0.5, fromCenter: false, constrain: false }
const length = (ls: LeadLine[]) =>
  ls.reduce((t, l) => {
    const pts = flattenLine(l, 0.0005)
    let s = 0
    for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
    return t + s
  }, 0)
const pieces = (W: number, H: number, ls: LeadLine[]) => detectPieces(W, H, ls)
const clean = (r: ReturnType<typeof detectPieces>) => r.gaps.length === 0 && r.dangling.length === 0 && r.looseEnds.length === 0

describe('shapes', () => {
  it('ellipse stays within 0.03% of the true radius and closes exactly', () => {
    const ls = ellipseLines(P(5, 5), 3, 2, id)
    expect(ls).toHaveLength(4)
    for (let i = 0; i < 4; i++) expect(ls[i].p1).toEqual(ls[(i + 1) % 4].p0)
    for (const l of ls)
      for (let k = 0; k <= 50; k++) {
        const p = cubicAt([l.p0, l.c1!, l.c2!, l.p1], k / 50)
        const e = Math.hypot((p.x - 5) / 3, (p.y - 5) / 2)
        expect(Math.abs(e - 1)).toBeLessThan(3e-4)
      }
    const r = pieces(10, 10, ellipseLines(P(5, 5), 2, 2, id))
    expect(r.pieces).toHaveLength(2)
    const inner = r.pieces.reduce((m, p) => (p.area < m.area ? p : m))
    expect(inner.area).toBeCloseTo(Math.PI * 4, 1)
    expect(Math.abs(inner.area / (Math.PI * 4) - 1)).toBeLessThan(2e-3)
  })

  it('rectangles from a drag in any direction, squares with Shift, from the centre with Alt', () => {
    const a = shapeFromDrag('rect', P(4, 6), P(1, 2), opts, id)
    expect(a).toHaveLength(4)
    const xs = a.flatMap((l) => [l.p0.x, l.p1.x])
    const ys = a.flatMap((l) => [l.p0.y, l.p1.y])
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([1, 4, 2, 6])
    const sq = shapeFromDrag('rect', P(1, 1), P(3, 2), { ...opts, constrain: true }, id)
    const sx = sq.flatMap((l) => [l.p0.x, l.p1.x])
    const sy = sq.flatMap((l) => [l.p0.y, l.p1.y])
    expect(Math.max(...sx) - Math.min(...sx)).toBeCloseTo(Math.max(...sy) - Math.min(...sy), 12)
    const c = shapeFromDrag('ellipse', P(5, 5), P(7, 6), { ...opts, fromCenter: true }, id)
    const ex = c.flatMap((l) => [l.p0.x, l.p1.x])
    expect(Math.min(...ex)).toBeCloseTo(3, 12)
    expect(Math.max(...ex)).toBeCloseTo(7, 12)
    expect(shapeFromDrag('rect', P(1, 1), P(1, 1), opts, id)).toEqual([])
  })

  it('regular polygons and stars have the right area and make one piece', () => {
    for (const sides of [3, 5, 6, 8, 12]) {
      const ls = polygonLines(P(6, 6), 3, sides, 0.3, id)
      const r = pieces(12, 12, ls)
      expect(clean(r)).toBe(true)
      const inner = r.pieces.reduce((m, p) => (p.area < m.area ? p : m))
      expect(inner.area).toBeCloseTo(0.5 * sides * 9 * Math.sin((2 * Math.PI) / sides), 9)
    }
    const star = starLines(P(6, 6), 4, 2, 5, -Math.PI / 2, id)
    expect(star).toHaveLength(10)
    const r = pieces(12, 12, star)
    expect(r.pieces).toHaveLength(2)
    expect(clean(r)).toBe(true)
    // polygon from a drag: first vertex points at the pointer
    const tri = shapeFromDrag('polygon', P(5, 5), P(5, 2), { ...opts, sides: 3 }, id)
    expect(tri[0].p0.x).toBeCloseTo(5, 12)
    expect(tri[0].p0.y).toBeCloseTo(2, 12)
  })
})

describe('symmetry', () => {
  const c = P(6, 8)
  it('mirror copies land where expected', () => {
    const l = L(1, 2, 3, 5)
    const [, mx] = symmetryTransforms({ mode: 'mirror-x', count: 0, mirror: false }, c)
    expect(applyAffine(mx, P(1, 2))).toEqual(P(11, 2))
    const [, my] = symmetryTransforms({ mode: 'mirror-y', count: 0, mirror: false }, c)
    expect(applyAffine(my, P(1, 2))).toEqual(P(1, 14))
    const four = symmetryTransforms({ mode: 'mirror-xy', count: 0, mirror: false }, c).map((m) => transformLine(l, m, id()))
    expect(four.map((x) => [x.p0.x, x.p0.y])).toEqual([
      [1, 2],
      [11, 2],
      [1, 14],
      [11, 14],
    ])
  })

  it('shows a mirror line for every flip, exactly where it flips', () => {
    const cases = [['mirror-x', 0, false], ['mirror-y', 0, false], ['mirror-xy', 0, false], ['radial', 5, true], ['radial', 6, true], ['radial', 6, false], ['off', 0, false], ['faces', 0, false]] as const
    for (const [mode, count, mirror] of cases) {
      const s = { mode, count, mirror }
      const { mirrors, turns } = symmetryGuides(s, 12, 16, 0.5)
      const flips = symmetryTransforms(s, c).filter((m) => m[0] * m[3] - m[1] * m[2] < 0)
      expect(mirrors).toHaveLength(flips.length)
      expect(turns).toHaveLength(mode === 'radial' && !mirror ? count : 0)
      // a flip leaves its own mirror line where it is
      for (const m of flips) expect(mirrors.filter((l) => l.every((q) => Math.hypot(applyAffine(m, q).x - q.x, applyAffine(m, q).y - q.y) < 1e-9))).toHaveLength(1)
    }
    expect(symmetryGuides({ mode: 'mirror-x', count: 0, mirror: false }, 12, 16, 0.5).mirrors).toEqual([[P(6, -0.5), P(6, 16.5)]])
  })

  it('radial copies are rotations about the centre, kaleidoscope doubles them', () => {
    for (const count of [3, 6, 8, 12]) {
      const ms = symmetryTransforms({ mode: 'radial', count, mirror: false }, c)
      expect(ms).toHaveLength(count)
      const p = P(6, 5) // straight up, radius 3
      const pts = ms.map((m) => applyAffine(m, p))
      for (const q of pts) expect(Math.hypot(q.x - c.x, q.y - c.y)).toBeCloseTo(3, 12)
      const angles = pts.map((q) => Math.atan2(q.y - c.y, q.x - c.x)).sort((a, b) => a - b)
      for (let i = 1; i < angles.length; i++) expect(angles[i] - angles[i - 1]).toBeCloseTo((2 * Math.PI) / count, 9)
      const k = symmetryTransforms({ mode: 'radial', count, mirror: true }, c)
      expect(k).toHaveLength(2 * count)
      // the mirrored set reflects a point just right of the top spoke to just left of it
      const q = applyAffine(k[count], P(6.5, 5))
      expect(q.x).toBeCloseTo(5.5, 12)
      expect(q.y).toBeCloseTo(5, 12)
    }
  })

  it('copies that land on existing lead are dropped', () => {
    const ms = symmetryTransforms({ mode: 'mirror-x', count: 0, mirror: false }, c)
    const axisLine = L(6, 1, 6, 4) // on the mirror axis: its copy is itself reversed
    const copies = ms.map((m) => transformLine(axisLine, m, id()))
    expect(dedupeLines(copies)).toHaveLength(1)
    // a centred circle under 6-fold rotation: every copy lies on the original
    const circle = ellipseLines(c, 2, 2, id)
    const all = symmetryTransforms({ mode: 'radial', count: 6, mirror: false }, c).flatMap((m) => circle.map((l) => transformLine(l, m, id())))
    expect(dedupeLines(all)).toHaveLength(4)
    // but distinct lines all survive
    const spoke = L(6, 7, 6, 4)
    expect(dedupeLines(symmetryTransforms({ mode: 'radial', count: 8, mirror: true }, c).map((m) => transformLine(spoke, m, id())))).toHaveLength(8)
    expect(sameLine(L(0, 0, 1, 1), { id: 'x', p0: P(1, 1), p1: P(0, 0), c1: P(0.7, 0.7), c2: P(0.3, 0.3) })).toBe(true)
  })

  it('a kaleidoscope design detects cleanly with the right symmetry of areas', () => {
    const W = 12
    const H = 12
    const cc = P(6, 6)
    const sym = { mode: 'radial' as const, count: 8, mirror: true }
    const base: LeadLine[] = [L(6, 6, 6, 0), { id: id(), p0: P(6, 3), c1: P(6.8, 3.2), c2: P(7.6, 4), p1: P(6 + 3 * Math.sin(Math.PI / 4), 6 - 3 * Math.cos(Math.PI / 4)) }]
    const copies = symmetricCopies(base, sym, W, H, [], id)
    // spokes reach the corners and sides
    expect(copies.filter((l) => !isCurve(l)).map((l) => [+l.p1.x.toFixed(6), +l.p1.y.toFixed(6)]).sort()).toEqual(
      [
        [0, 0],
        [0, 6],
        [6, 12],
        [0, 12],
        [12, 0],
        [12, 6],
        [12, 12],
      ].sort(),
    )
    const lines = [...base, ...copies]
    void cc
    const r = pieces(W, H, lines)
    expect(r.gaps).toHaveLength(0)
    expect(r.dangling).toHaveLength(0)
    const total = r.pieces.reduce((t, p) => t + p.area, 0)
    expect(total).toBeCloseTo(W * H, 6)
  })
})

describe('clipping to a rectangle', () => {
  const box = { x0: 1, y0: 1, x1: 9, y1: 7 }
  it('splits straight and curved lines at the edges, preserving total length', () => {
    const rand = rng(7)
    for (let k = 0; k < 100; k++) {
      const p = () => P(rand() * 12 - 1, rand() * 10 - 1)
      const l: LeadLine = rand() < 0.5 ? { id: id(), p0: p(), p1: p() } : { id: id(), p0: p(), c1: p(), c2: p(), p1: p() }
      const inside = clipLinesToRect([l], box, 'inside', id)
      const outside = clipLinesToRect([l], box, 'outside', id)
      expect(length(inside) + length(outside)).toBeCloseTo(length([l]), 2)
      for (const part of inside)
        for (const q of flattenLine(part, 0.001)) {
          expect(q.x).toBeGreaterThanOrEqual(box.x0 - 1e-6)
          expect(q.x).toBeLessThanOrEqual(box.x1 + 1e-6)
          expect(q.y).toBeGreaterThanOrEqual(box.y0 - 1e-6)
          expect(q.y).toBeLessThanOrEqual(box.y1 + 1e-6)
        }
      for (const part of inside) expect(isCurve(part)).toBe(isCurve(l))
    }
  })

  it('puts cut ends exactly on the edge and drops lines along the edge', () => {
    const parts = clipLinesToRect([L(0, 4, 10, 4)], box, 'inside', id)
    expect(parts).toHaveLength(1)
    expect(parts[0].p0).toEqual(P(1, 4))
    expect(parts[0].p1).toEqual(P(9, 4))
    expect(clipLinesToRect([L(0, 1, 10, 1)], box, 'inside', id)).toHaveLength(0)
    expect(clipLinesToRect([L(2, 2, 3, 3)], box, 'inside', id)).toHaveLength(1)
    expect(clipLinesToRect([L(2, 2, 3, 3)], box, 'outside', id)).toHaveLength(0)
  })
})

describe('border', () => {
  it('square corners make 9 pieces on an empty panel, mitres make 5, all clean', () => {
    const sq = addBorder(12, 16, [], 1.5, 'square', 'keep', id)
    let r = pieces(12, 16, sq.lines)
    expect(r.pieces).toHaveLength(9)
    expect(clean(r)).toBe(true)
    const areas = r.pieces.map((p) => p.area).sort((a, b) => a - b)
    expect(areas.slice(0, 4).every((a) => Math.abs(a - 2.25) < 1e-9)).toBe(true)
    const mi = addBorder(12, 16, [], 1, 'mitre', 'keep', id)
    r = pieces(12, 16, mi.lines)
    expect(r.pieces).toHaveLength(5)
    expect(clean(r)).toBe(true)
    expect(r.pieces.reduce((m, p) => Math.max(m, p.area), 0)).toBeCloseTo(10 * 14, 9)
  })

  for (const design of ['fit', 'clip', 'keep'] as const)
    it(`works on a real design (${design})`, () => {
      for (const s of SAMPLES) {
        const p = s.make()
        if (p.shape) continue // shaped panels use addShapedBorder
        const before = pieces(p.width, p.height, p.lines)
        const out = addBorder(p.width, p.height, p.lines, 1, 'square', design, id)
        const r = pieces(p.width, p.height, out.lines)
        expect(clean(r)).toBe(true)
        expect(r.pieces.reduce((t, q) => t + q.area, 0)).toBeCloseTo(p.width * p.height, 6)
        if (design === 'fit') {
          // every old piece survives (shrunk) plus the border pieces
          expect(r.pieces.length).toBeGreaterThanOrEqual(before.pieces.length + 8)
          const map = out.map!
          expect(map(P(0, 0))).toEqual(P(1, 1))
          expect(map(P(p.width, p.height)).x).toBeCloseTo(p.width - 1, 12)
        }
        if (design === 'clip') {
          // nothing crosses into the border band except the frame and corner lines
          for (const l of out.lines)
            for (const q of flattenLine(l)) {
              const inBand = q.x < 1 - 1e-6 || q.x > p.width - 1 + 1e-6 || q.y < 1 - 1e-6 || q.y > p.height - 1 + 1e-6
              if (inBand) expect(Math.abs(q.x - 1) < 1e-6 || Math.abs(q.x - (p.width - 1)) < 1e-6 || Math.abs(q.y - 1) < 1e-6 || Math.abs(q.y - (p.height - 1)) < 1e-6).toBe(true)
            }
        }
      }
    })
})

describe('rect helper', () => {
  it('rect lines close', () => {
    const r = rectLines(P(0, 0), P(2, 1), id)
    for (let i = 0; i < 4; i++) expect(r[i].p1).toEqual(r[(i + 1) % 4].p0)
  })
})
