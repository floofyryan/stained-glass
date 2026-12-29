import { describe, expect, it } from 'vitest'
import type { LeadLine, Pt } from '../../model/types'
import { adjust, bendLine, carryLines, facePairs, moveHandle, moveJoint, shapeMiddle, shapeOf } from '../adjust'
import { faceMarks, snapOnFace, snapSize } from '../faceSnap'
import { clipToFace, faceShape, rejoin, uprightAxes, type FaceShape } from '../facePatterns'
import { DEFAULT_MOTIF, motif, MOTIFS } from '../motifs'
import { buildObject, defaultParams, faceCopies } from '../object3d'
import { panelOf } from '../outline'
import { detectPieces } from '../regions'
import { pointAt } from '../shapes'

let n = 0
const id = () => `a${n++}`
const b = buildObject(defaultParams('box')), o = b.shape.object!, net = o.faces[0].net
const c: Pt = { x: net.reduce((a, p) => a + p.x / net.length, 0), y: net.reduce((a, p) => a + p.y / net.length, 0) }
const d = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y)
const draw = (kind: FaceShape['kind'], join = true, r = 1) => faceShape(o, 0, c, { x: c.x, y: c.y - r }, { kind, sides: 6, join, motif: DEFAULT_MOTIF }, false, [], id)
const detect = (lines: LeadLine[]) => {
  const p = panelOf(b.width, b.height, b.shape)
  return detectPieces(b.width, b.height, [...p.folds, ...lines], { outline: p.lines })
}

describe('shapes made of curves', () => {
  for (const { id: k } of MOTIFS)
    it(`draws a ${k} as closed pieces, inside its size`, () => {
      for (const petal of ['round', 'pointed', 'notched'] as const)
        for (const petals of k === 'flower' ? [3, 5, 6, 8, 12] : [6])
          for (const full of [0.2, 0.6, 1]) {
            const m = motif(k, { petals, petal, full, eye: 0.25 }, id)
            expect(m.lines.every((l) => Number.isFinite(l.p0.x) && (!l.c1 || Number.isFinite(l.c1.x)))).toBe(true)
            const big = m.lines.map((l) => ({ ...l, ...Object.fromEntries((['p0', 'p1', 'c1', 'c2'] as const).filter((f) => l[f]).map((f) => [f, { x: l[f]!.x * 4 + 6, y: l[f]!.y * 4 + 6 }])) }) as LeadLine)
            const r = detectPieces(12, 12, big)
            // a tulip's stem is the one line meant to run on
            expect(r.dangling.length > 0, `${petal} ${petals} ${full}`).toBe(k === 'tulip')
            // the petals, the middle and the ground: nothing crossing makes more
            const want = { flower: petals + 2, tulip: 4, leaf: 3, heart: 2, drop: 2, moon: 3, butterfly: 6 }[k]
            expect(r.pieces.length, `${petal} ${petals} ${full}`).toBe(want)
          }
    })
})

describe('changing lead already drawn', () => {
  it('bends every petal alike, and the lead stays joined', () => {
    const lines = draw('flower'), before = detect(lines)
    const side = lines.find((l) => l.part?.k === 1 && l.part.turn === 2)!
    const at = pointAt(side, 0.5), mid = shapeMiddle(shapeOf(lines, side))
    expect(d(mid, c)).toBeLessThan(1e-6)
    const to = { x: at.x + (at.x - mid.x) * 0.1, y: at.y + (at.y - mid.y) * 0.1 }
    const next = adjust(lines, new Map([[side.id, bendLine(side, 0.5, to)]]), { alike: true })
    const k1 = next.filter((l) => l.part?.k === 1 && !l.part.join)
    expect(k1).toHaveLength(6)
    const out = k1.map((l) => d(pointAt(l, 0.5), mid))
    out.forEach((x) => expect(x).toBeCloseTo(d(to, mid), 6))
    const after = detect(next)
    expect(after.dangling).toHaveLength(0)
    expect(after.pieces).toHaveLength(before.pieces.length)
    // or just the one
    const one = adjust(lines, new Map([[side.id, bendLine(side, 0.5, to)]]), { alike: false })
    expect(one.filter((l, i) => l !== lines[i])).toHaveLength(1)
  })
  it('changes both sides of a leaf together', () => {
    const lines = draw('leaf'), side = lines.find((l) => l.part?.mirror)!
    const next = adjust(lines, moveHandle(lines, side, 'c1', { x: side.c1!.x + 0.1, y: side.c1!.y }), { alike: true })
    const [a, z] = next.filter((l) => l.part?.mirror)
    expect(Math.abs(a.c1!.x - c.x)).toBeCloseTo(Math.abs(z.c1!.x - c.x), 6)
    expect(a.c1!.y).toBeCloseTo(z.c1!.y, 6)
    expect(a.c1!.x).not.toBeCloseTo(side.c1!.x, 3)
  })
  it('moves a petal tip with its joining lead, on every petal', () => {
    const lines = draw('flower'), tip = lines.find((l) => l.part?.k === 1 && l.part.turn === 0)!.p1
    const next = adjust(lines, moveJoint(lines, tip, { x: c.x + (tip.x - c.x) * 0.8, y: c.y + (tip.y - c.y) * 0.8 }), { alike: true })
    expect(detect(next).dangling).toHaveLength(0)
    next.filter((l) => l.part?.k === 1 && !l.part.join).forEach((l) => expect(d(l.p1, c)).toBeCloseTo(0.8, 6))
  })
  it('moves and sizes a whole shape, leaving the edges joined', () => {
    for (const kind of ['flower', 'heart', 'star', 'circle'] as const) {
      const lines = draw(kind), ls = shapeOf(lines, lines[0]), count = detect(lines).pieces.length
      const next = adjust(lines, carryLines(ls, c, { x: 0.3, y: 0.2 }, 1.2, 0.2), { alike: false })
      const r = detect(next)
      expect(r.dangling).toHaveLength(0)
      expect(r.pieces.length).toBe(count)
      expect(d(shapeMiddle(ls), c) < 1e-6 || kind === 'heart').toBe(true)
    }
  })
  it('keeps its middle when it is turned and sized', () => {
    for (const { id: kind } of MOTIFS) {
      const ls = draw(kind, false), m = shapeMiddle(ls)
      expect(d(shapeMiddle([...carryLines(ls, m, { x: 0.2, y: 0 }, 1.3, 0.7).values()]), { x: m.x + 0.2, y: m.y })).toBeLessThan(1e-9)
    }
  })
  it('runs the joining lead straight out again from a shape that has moved', () => {
    const lines = draw('flower'), ls = shapeOf(lines, lines[0]), to = { x: c.x + 0.4, y: c.y + 0.3 }
    const edits = rejoin(o, 0, lines, carryLines(ls, c, { x: 0.4, y: 0.3 }), c, to)
    const next = adjust(lines, edits, { alike: true })
    const joins = next.filter((l) => l.part?.join)
    expect(joins).toHaveLength(6)
    for (const l of joins) expect(Math.abs((l.p1.x - l.p0.x) * (l.p0.y - to.y) - (l.p1.y - l.p0.y) * (l.p0.x - to.x))).toBeLessThan(1e-6)
    const r = detect(next)
    expect(r.dangling).toHaveLength(0)
    expect(r.pieces.length).toBe(detect(lines).pieces.length)
  })
  it('makes the same change on matching faces', () => {
    const first = draw('circle', false)
    const lines = [...first, ...faceCopies(first, o, [], id)]
    expect(lines.length).toBeGreaterThan(first.length)
    expect(new Set(lines.map((l) => l.part!.of)).size).toBe(lines.length / 4)
    const ids = new Set(first.map((l) => l.id)), pairs = facePairs(lines, o, 0, ids)
    expect(pairs).toHaveLength(lines.length - first.length)
    const next = adjust(lines, carryLines(first, c, { x: 0, y: 0 }, 0.5), { alike: false, pairs })
    next.forEach((l, i) => expect(d(l.p0, l.p1)).toBeCloseTo(d(lines[i].p0, lines[i].p1) / 2, 4))
  })
  it('bends through the point it is dragged to, a straight line too', () => {
    const l = { id: 'x', p0: { x: 0, y: 0 }, p1: { x: 4, y: 0 } }
    for (const t of [0.2, 0.5, 0.8]) expect(d(pointAt(bendLine(l, t, { x: 1, y: 2 }), t), { x: 1, y: 2 })).toBeLessThan(1e-9)
  })
  it('keeps what ran along a bent line on it', () => {
    const a: LeadLine = { id: 'a', p0: { x: 0, y: 0 }, p1: { x: 4, y: 0 } }, z: LeadLine = { id: 'z', p0: { x: 2, y: 0 }, p1: { x: 2, y: 3 } }
    const [e, f] = adjust([a, z], new Map([['a', bendLine(a, 0.5, { x: 2, y: 1 })]]), { alike: true })
    expect(d(f.p0, pointAt(e, 0.5))).toBeLessThan(1e-3)
    expect(f.p1).toEqual(z.p1)
  })
})

describe('snapping on a face', () => {
  const axes = uprightAxes(o.faces[0])
  const marks = faceMarks(net, axes, [])
  it('finds the centre, corners and middles of edges', () => {
    expect(snapOnFace({ x: c.x + 0.05, y: c.y - 0.05 }, marks, 0.2)).toMatchObject({ p: c, label: 'centre of the face' })
    expect(snapOnFace({ x: net[0].x + (c.x - net[0].x) * 0.02, y: net[0].y + (c.y - net[0].y) * 0.02 }, marks, 0.2).p).toEqual(net[0])
    const e = { x: (net[0].x + net[1].x) / 2, y: (net[0].y + net[1].y) / 2 }
    expect(snapOnFace(e, marks, 0.2).label).toBe('middle of the edge')
  })
  it('lines up with the centre, or keeps to the grid', () => {
    const p = { x: c.x + axes[0] * 0.9 + axes[2] * 0.05, y: c.y + axes[1] * 0.9 + axes[3] * 0.05 }
    const s = snapOnFace(p, marks, 0.2)
    expect(s.label).toBe('in line')
    expect(s.guides).toHaveLength(1)
    const g = snapOnFace({ x: c.x + 0.62, y: c.y + 0.41 }, marks, 0.05, 0.25)
    expect(g.kind).toBe('grid')
    expect(Math.abs(g.p.x - c.x) % 0.25).toBeCloseTo(0, 6)
    expect(snapOnFace({ x: c.x + 0.62, y: c.y + 0.41 }, marks, 0.05).kind).toBe('none')
  })
  it('finds the middle of a shape, and its size for the next one', () => {
    const at = { x: c.x + 0.6, y: c.y + 0.3 }
    const f = clipToFace(faceShape(o, 0, at, { x: at.x, y: at.y - 0.5 }, { kind: 'flower', sides: 6, join: false, motif: DEFAULT_MOTIF }, false, [], id), o, 0, id)
    const m = faceMarks(net, axes, f)
    expect(snapOnFace({ x: at.x + 0.02, y: at.y }, m, 0.05).label).toBe('centre of a shape')
    const s = snapSize({ x: c.x - 0.8, y: c.y }, { x: c.x - 0.8, y: c.y - 0.53 }, m, 0.1)
    expect(s.label).toBe('same size')
    expect(d(s.p, { x: c.x - 0.8, y: c.y })).toBeCloseTo(0.5, 6)
  })
})
