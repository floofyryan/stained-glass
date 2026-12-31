import { describe, expect, it } from 'vitest'
import type { LeadLine, Pt } from '../../model/types'
import { nearestOnLine } from '../bezier'
import { dragJoint, dragLines, joinsOf, keepGlass, moveLine } from '../drag'
import { hangingLines } from '../hanging'
import { panelOf } from '../outline'
import { detectPieces, pieceAt } from '../regions'

const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const C = (id: string, p0: Pt, c1: Pt, c2: Pt, p1: Pt): LeadLine => ({ id, p0, c1, c2, p1 })
const panel = panelOf(12, 12)
const edges = panel.lines
const only = (...ids: string[]) => new Set(ids)
const after = (lines: LeadLine[], changed: Map<string, LeadLine>) => lines.map((l) => changed.get(l.id) ?? l)
const sound = (lines: LeadLine[], outline = edges) => {
  const r = detectPieces(12, 12, lines, { outline })
  return { pieces: r.pieces.length, gaps: r.gaps.length, hanging: hangingLines(lines, r.looseEnds).length }
}

describe('dragging a line', () => {
  it('slides along the edge it ends on', () => {
    const lines = [L('a', 4, 0, 4, 12)]
    const n = dragLines(joinsOf(lines, edges), only('a'), { x: 2, y: 1 }).get('a')!
    expect([n.p0.x, n.p0.y, n.p1.x, n.p1.y]).toEqual([6, 0, 6, 12].map((v) => expect.closeTo(v, 5)))
  })

  it('keeps the direction of a slanted line, so it stays under the pointer', () => {
    const lines = [L('a', 0, 4, 12, 8)]
    const n = dragLines(joinsOf(lines, edges), only('a'), { x: 3, y: 0 }).get('a')!
    expect([n.p0.x, n.p0.y, n.p1.x, n.p1.y]).toEqual([0, 3, 12, 7].map((v) => expect.closeTo(v, 4)))
  })

  it('never goes round a corner', () => {
    const lines = [L('a', 0, 4, 12, 4)]
    const n = dragLines(joinsOf(lines, edges), only('a'), { x: 0, y: -9 }).get('a')!
    expect([n.p0, n.p1]).toEqual([{ x: 0, y: 0 }, { x: 12, y: 0 }])
  })

  it('goes on round a smooth edge', () => {
    const round = panelOf(12, 12, { kind: 'oval' })
    const lines = [L('a', 6, 0, 6, 12)]
    const n = dragLines(joinsOf(lines, round.lines), only('a'), { x: -3, y: 0 }).get('a')!
    for (const q of [n.p0, n.p1]) {
      expect(q.x).toBeCloseTo(3, 2)
      expect(Math.hypot(q.x - 6, q.y - 6)).toBeCloseTo(6, 2)
    }
  })

  it('stretches the lines joined to it, curves and all', () => {
    const lines = [L('a', 4, 4, 8, 4), L('b', 0, 4, 4, 4), C('c', { x: 8, y: 4 }, { x: 9, y: 4 }, { x: 11, y: 5 }, { x: 12, y: 6 })]
    const got = dragLines(joinsOf(lines, edges), only('a'), { x: 0, y: 1 })
    expect(got.get('a')).toEqual(L('a', 4, 5, 8, 5))
    expect(got.get('b')).toEqual(L('b', 0, 4, 4, 5))
    // the handle goes with its end, so a smooth join stays smooth
    expect(got.get('c')).toEqual(C('c', { x: 8, y: 5 }, { x: 9, y: 5 }, { x: 11, y: 5 }, { x: 12, y: 6 }))
    expect(sound(after(lines, got))).toEqual({ pieces: 2, gaps: 0, hanging: 0 })
  })

  it('lets a long smooth curve give along its length, instead of folding up its first bit', () => {
    // eight short curves in a row, from edge to edge
    const run = Array.from({ length: 8 }, (_, i) => C(`c${i}`, { x: i * 1.5, y: 6 }, { x: i * 1.5 + 0.5, y: 6 }, { x: i * 1.5 + 1, y: 6 }, { x: i * 1.5 + 1.5, y: 6 }))
    const n = after(run, dragLines(joinsOf(run, edges), only('c3'), { x: 1.2, y: 1.2 }))
    const xs = [...n.map((l) => l.p0.x), 12]
    expect(xs).toEqual([...xs].sort((a, b) => a - b))
    const ys = n.map((l) => l.p0.y)
    expect(ys[3]).toBeCloseTo(7.2, 9)
    expect(ys[2]).toBeGreaterThan(6.2)
    expect(ys[2]).toBeLessThan(7.2)
    expect(ys[0]).toBe(6)
    expect(sound(n)).toEqual({ pieces: 2, gaps: 0, hanging: 0 })
  })

  it('brings along a line that ends on its middle, and slides along one that it ends on', () => {
    const lines = [L('wall', 0, 6, 12, 6), L('up', 6, 6, 6, 0), L('shelf', 6, 3, 12, 3)]
    const wall = after(lines, dragLines(joinsOf(lines, edges), only('wall'), { x: 0, y: 2 }))
    expect(wall[1].p0).toEqual({ x: 6, y: 8 })
    // the shelf rests on that, so it follows too
    expect(nearestOnLine(wall[1], wall[2].p0).d).toBeLessThan(1e-9)
    expect(sound(wall)).toEqual({ pieces: 4, gaps: 0, hanging: 0 })
    const up = after(lines, dragLines(joinsOf(lines, edges), only('up'), { x: -2, y: 1 }))
    expect([up[1].p0.x, up[1].p0.y, up[1].p1.x, up[1].p1.y]).toEqual([4, 6, 4, 0].map((v) => expect.closeTo(v, 5)))
    expect(sound(up)).toEqual({ pieces: 4, gaps: 0, hanging: 0 })
  })

  it('moves several together without bending what is between them', () => {
    const lines = [L('a', 3, 3, 6, 3), L('b', 6, 3, 6, 6), L('c', 6, 6, 3, 6), L('d', 3, 6, 3, 3), L('out', 6, 3, 12, 0)]
    const n = after(lines, dragLines(joinsOf(lines, edges), only('a', 'b', 'c', 'd'), { x: 1, y: 1 }))
    expect(n.slice(0, 4)).toEqual([L('a', 4, 4, 7, 4), L('b', 7, 4, 7, 7), L('c', 7, 7, 4, 7), L('d', 4, 7, 4, 4)])
    expect(n[4]).toEqual(L('out', 7, 4, 12, 0))
  })

  it('moves a loose line anywhere, and leaves the rest alone', () => {
    const lines = [L('a', 2, 2, 4, 2), L('b', 0, 6, 12, 6)]
    const got = dragLines(joinsOf(lines, edges), only('a'), { x: 1, y: 1 })
    expect([...got]).toEqual([['a', L('a', 3, 3, 5, 3)]])
  })

  it('never bends text', () => {
    const lines = [L('i', 3, 3, 3, 5), L('stem', 3, 5, 3, 9)]
    const j = joinsOf(lines, [], only('i'))
    expect([...dragLines(j, only('stem'), { x: 1, y: 0 }).keys()]).toEqual(['stem'])
    const got = dragLines(j, only('i'), { x: 1, y: 0 })
    expect(got.get('i')).toEqual(L('i', 4, 3, 4, 5))
    expect(got.get('stem')).toEqual(L('stem', 4, 5, 3, 9))
  })
})

describe('dragging a joint', () => {
  it('moves every end that meets there, and what rests on those lines', () => {
    const lines = [L('a', 6, 6, 0, 0), L('b', 6, 6, 12, 0), L('c', 6, 6, 6, 12), L('d', 6, 9, 12, 9)]
    const n = after(lines, dragJoint(joinsOf(lines, edges), { x: 6, y: 6 }, { x: 4, y: 5 }))
    expect([n[0].p0, n[1].p0, n[2].p0]).toEqual(Array(3).fill({ x: 4, y: 5 }))
    expect(nearestOnLine(n[2], n[3].p0).d).toBeLessThan(1e-9)
    expect(sound(n)).toEqual({ pieces: 4, gaps: 0, hanging: 0 })
  })

  it('does nothing where there is no joint', () => {
    expect(dragJoint(joinsOf([L('a', 0, 0, 5, 5)], edges), { x: 2, y: 2 }, { x: 4, y: 5 }).size).toBe(0)
  })
})

describe('glass in dragged pieces', () => {
  const lines = [L('a', 4, 0, 4, 12), L('b', 8, 0, 8, 12)]
  const pieces = (ls: LeadLine[]) => detectPieces(12, 12, ls, { outline: edges }).pieces
  const glass = [2, 6, 10].map((x, i) => ({ id: `g${i}`, seed: { x, y: 6 }, glassId: ['red', 'green', 'blue'][i] }))
  const left = (ls: LeadLine[], as: typeof glass) => pieces(ls).map((p) => as.filter((a) => pieceAt([p], a.seed)).map((a) => a.glassId).join('+')).sort()

  it('stays with its piece when a line passes over the spot it is kept at', () => {
    const now = after(lines, dragLines(joinsOf(lines, edges), only('a'), { x: 3, y: 0 }))
    expect(left(now, glass)).toEqual(['', 'blue', 'red+green'])
    const kept = keepGlass(glass, pieces(lines), lines, now, pieces(now)) as typeof glass
    expect(left(now, kept)).toEqual(['blue', 'green', 'red'])
    // the ones that were fine stay exactly where they were
    expect([kept[0], kept[2]]).toEqual([glass[0], glass[2]])
  })

  it('stays put when the line is dragged across the next one, which cuts new pieces', () => {
    const crossing = [L('a', 4, 0, 5, 12), L('b', 8, 0, 8, 12)]
    const now = [L('a', 4, 0, 10, 12), crossing[1]]
    const was = pieces(crossing)
    const kept = keepGlass(glass, was, crossing, now, pieces(now)) as typeof glass
    expect(pieces(now)).toHaveLength(4)
    expect(left(now, kept)).toEqual(['', 'blue', 'green', 'red'])
  })

  it('is left alone when a piece is opened', () => {
    const now = [moveLine(lines[0], { x: 3, y: 3 }), lines[1]]
    expect(keepGlass(glass, pieces(lines), lines, now, pieces(now))).toBe(glass)
  })
})
