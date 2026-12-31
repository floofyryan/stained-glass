import { describe, expect, it } from 'vitest'
import type { LeadLine } from '../model/types'
import { boxOf } from './arrange'
import { cutAt, faceOf, joinedTo } from './faces'
import { dragLines, networkOf } from './joints'
import { detectPieces, pieceAt } from './regions'
import { catchFor, snapMove, snapPoint } from '../ui/snap'

const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const edge = [L('t', 0, 0, 9, 0), L('r', 9, 0, 9, 9), L('b', 9, 9, 0, 9), L('l', 0, 9, 0, 0)]
const grid = [L('v1', 3, 0, 3, 9), L('v2', 6, 0, 6, 9), L('h1', 0, 3, 9, 3), L('h2', 0, 6, 9, 6)]
const box = (id: string, x: number, y: number, s: number) => [L(id + 0, x, y, x + s, y), L(id + 1, x + s, y, x + s, y + s), L(id + 2, x + s, y + s, x, y + s), L(id + 3, x, y + s, x, y)]
const pieces = (ls: LeadLine[]) => detectPieces(9, 9, ls).pieces
const ids = () => {
  let n = 0
  return () => `n${n++}`
}
const lift = (ls: LeadLine[], x: number, y: number, locked: string[] = []) => {
  const f = faceOf(pieceAt(pieces(ls), { x, y })!, ls)!
  const lines = cutAt(ls, f.cuts, locked, ids())
  return { f, lines, own: faceOf(f.piece, lines)!.ids }
}

describe('dragging a piece by its middle', () => {
  it('moves only its own part of the lines that run past it', () => {
    const { f, lines, own } = lift(grid, 4.5, 4.5)
    expect(f.cuts).toHaveLength(4)
    expect(own).toHaveLength(4)
    const after = pieces(dragLines(networkOf(lines, edge), own, { x: 0.5, y: 0.25 }))
    expect(after).toHaveLength(9)
    const mid = pieceAt(after, { x: 5, y: 4.75 })!
    expect(mid.area).toBeCloseTo(9)
    expect(mid.label.x).toBeCloseTo(5, 1)
    // the outer ends stayed on the edge where they were
    const ends = dragLines(networkOf(lines, edge), own, { x: 0.5, y: 0.25 }).flatMap((l) => [l.p0, l.p1])
    for (const [x, y] of [[3, 0], [6, 0], [3, 9], [6, 9], [0, 3], [9, 3], [0, 6], [9, 6]]) expect(ends.some((e) => Math.hypot(e.x - x, e.y - y) < 1e-6)).toBe(true)
  })
  it('a corner piece keeps to the edge of the panel', () => {
    const { lines, own } = lift(grid, 1, 1)
    const after = pieces(dragLines(networkOf(lines, edge), own, { x: 0.5, y: 0.5 }))
    expect(after).toHaveLength(9)
    expect(pieceAt(after, { x: 1, y: 1 })!.area).toBeCloseTo(3.5 * 3.5, 1)
  })
  it('a shape by itself goes whole, with what is inside it; the background stays put', () => {
    const ls = [...box('a', 1, 1, 4), ...box('b', 2, 2, 1)]
    const f = faceOf(pieceAt(pieces(ls), { x: 1.5, y: 1.5 })!, ls)!
    expect(f.cuts).toEqual([])
    expect(f.ids).toHaveLength(8)
    expect(faceOf(pieceAt(pieces(ls), { x: 2.5, y: 2.5 })!, ls)!.ids).toHaveLength(4)
    expect(faceOf(pieceAt(pieces(ls), { x: 8, y: 8 })!, ls)).toBeNull()
    expect(faceOf(pieces([])[0], [])).toBeNull()
  })
  it('locked lines are not cut', () => {
    const { lines } = lift(grid, 4.5, 4.5, ['v1'])
    expect(lines.find((l) => l.id === 'v1')).toEqual(grid[0])
  })
  it('finds everything joined, and nothing else', () => {
    const ls = [...box('a', 1, 1, 2), L('x', 3, 3, 5, 5), ...box('b', 6, 6, 1)]
    expect(joinedTo(networkOf(ls, edge), ['a0']).sort()).toEqual(['a0', 'a1', 'a2', 'a3', 'x'])
  })
})

describe('snapping', () => {
  const two = [...box('a', 1, 1, 2), ...box('b', 5, 4, 2)]
  const own = ['a0', 'a1', 'a2', 'a3']
  const c = (alone = false) => catchFor(networkOf(two, edge), own, [], edge, { w: 9, h: 9 }, boxOf(two.slice(0, 4)), alone)
  it('a dragged shape catches corner to corner, then along a line', () => {
    const a = snapMove({ x: 2.05, y: 2.93 }, c(), 0.2)
    expect(a.snap?.kind).toBe('end')
    expect(a.by).toEqual({ x: 2, y: 3 })
    const b = snapMove({ x: 2.05, y: 2.3 }, c(), 0.2)
    expect(b.snap?.kind).toBe('line')
    expect(b.by.x).toBeCloseTo(2)
    expect(b.by.y).toBeCloseTo(2.3)
  })
  it('lines up with a shape further off, and lets go beyond that', () => {
    const a = snapMove({ x: 0.4, y: 3.05 }, c(), 0.2)
    expect(a.snap?.kind).toBe('align')
    expect(a.by).toEqual({ x: 0.4, y: 3 })
    expect(snapMove({ x: 0.7, y: 2.3 }, c(), 0.2)).toEqual({ by: { x: 0.7, y: 2.3 }, snap: null })
  })
  it('never catches on the lines that stretch to follow', () => {
    const ls = [...grid]
    const t = catchFor(networkOf(ls, edge), ['v1'], [], edge, { w: 9, h: 9 }, boxOf([ls[0]]), false)
    expect(t.lines.map((l) => l.id)).toEqual(['v2', 'h1', 'h2'])
    expect(t.ends).toEqual([])
    const s = snapMove({ x: 1.45, y: 0.3 }, t, 0.2)
    expect(s.by.x).toBeCloseTo(1.5)
    expect(s.by.y).toBe(0.3)
  })
  it('a point catches crossings, middles, the centre and level corners', () => {
    const at = (x: number, y: number, lines = grid) => snapPoint({ x, y }, { lines, width: 9, height: 9, radius: 0.2, fine: { align: lines.flatMap((l) => [l.p0, l.p1]) } })
    expect(at(3.1, 3.1)).toMatchObject({ kind: 'cross', p: { x: 3, y: 3 } })
    expect(at(3.05, 4.55)).toMatchObject({ kind: 'mid', p: { x: 3, y: 4.5 } })
    expect(at(4.6, 4.45)).toMatchObject({ kind: 'centre', p: { x: 4.5, y: 4.5 } })
    expect(at(5.05, 8, two)).toMatchObject({ kind: 'align', p: { x: 5, y: 8 } })
    expect(at(4.1, 7.6, two).kind).toBe('none')
  })
})
