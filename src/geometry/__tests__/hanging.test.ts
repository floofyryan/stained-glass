import { describe, expect, it } from 'vitest'
import { newProject } from '../../model/defaults'
import { SAMPLES } from '../../model/samples'
import type { LeadLine } from '../../model/types'
import { applyObject } from '../../store/features'
import { extendEnd, sticksOut, trimAll, trimEnd } from '../fixes'
import { hangingLines } from '../hanging'
import { defaultParams } from '../object3d'
import { panelOf, type Panel } from '../outline'
import { detectPieces } from '../regions'

const L = (id: string, x0: number, y0: number, x1: number, y1: number, curve?: Pick<LeadLine, 'c1' | 'c2'>): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 }, ...curve })
const flat = panelOf(12, 12)
const check = (lines: LeadLine[], p: Panel = flat) => {
  const r = detectPieces(p.width, p.height, [...p.folds, ...lines], p.rect ? {} : { outline: p.lines })
  return hangingLines(lines, r.looseEnds).map((h) => `${h.line.id}:${h.ends.join('+')}`)
}
let n = 0
const id = () => `n${n++}`

describe('hanging lines', () => {
  it('passes lines that join something at both ends', () => {
    expect(check([L('edge to edge', 0, 6, 12, 6)])).toEqual([])
    expect(check([L('across', 0, 6, 12, 6), L('edge to line', 5, 0, 5, 6)])).toEqual([])
    expect(check([L('a', 3, 3, 6, 3), L('b', 6, 3, 5, 6), L('c', 5, 6, 3, 3)])).toEqual([])
    for (const s of SAMPLES) {
      const p = s.make()
      expect(check(p.lines, panelOf(p.width, p.height, p.shape)), p.name).toEqual([])
    }
  })

  it('names the line and which of its ends hang', () => {
    expect(check([L('a', 0, 6, 7, 6)])).toEqual(['a:p1'])
    expect(check([L('a', 7, 6, 0, 6)])).toEqual(['a:p0'])
    expect(check([L('a', 3, 6, 7, 6)])).toEqual(['a:p0+p1'])
    expect(check([L('a', 0, 6, 7, 6, { c1: { x: 2, y: 3 }, c2: { x: 5, y: 3 } })])).toEqual(['a:p1'])
  })

  it('catches a line that crosses another and stops past it', () => {
    const lines = [L('a', 0, 6, 12, 6), L('b', 5, 0, 5, 7)]
    expect(check(lines)).toEqual(['b:p1'])
    expect(sticksOut(lines[1], 'p1', lines, flat)).toBeCloseTo(1, 6)
    // a line that meets nothing on the way hangs whole
    expect(sticksOut(L('c', 0, 3, 4, 3), 'p1', lines, flat)).toBeNull()
  })

  it('in a run of lines, only the last one hangs', () => {
    expect(check([L('a', 0, 6, 3, 6), L('b', 3, 6, 5, 8), L('c', 5, 8, 7, 8)])).toEqual(['c:p1'])
  })

  it('reports every line when two are drawn on top of each other', () => {
    expect(check([L('a', 0, 6, 7, 6), L('b', 7, 6, 0, 6)])).toEqual(['a:p1', 'b:p0'])
  })

  it('catches lines that run off the panel or miss it', () => {
    expect(check([L('a', -2, 6, 12, 6)])).toEqual(['a:p0'])
    expect(check([L('a', 14, 6, 16, 6)])).toEqual(['a:p0+p1'])
  })

  it('leaves an end that nearly touches to the gap check', () => {
    expect(check([L('a', 0, 6, 11.9, 6)])).toEqual([])
  })

  it('trims until nothing hangs, keeping the lines that join up', () => {
    const good = [L('across', 0, 6, 12, 6), L('up', 4, 0, 4, 6)]
    const lines = [...good, L('past', 8, 0, 8, 7), L('r1', 0, 9, 3, 9), L('r2', 3, 9, 5, 11), L('stray', 9, 9, 10, 10)]
    const out = trimAll(lines, flat, id)
    expect(check(out)).toEqual([])
    expect(out.map((l) => l.id)).toEqual(['across', 'up', 'past'])
    expect(out[2].p1.y).toBeCloseTo(6, 6)
    // nothing to do: the very same lines
    expect(trimAll(good, flat, id)).toBe(good)
  })

  it('on a 3D object, a fold is an edge: lines may end on it, and fixes stop at it', () => {
    const p = applyObject(newProject(), defaultParams('box'))
    if ('error' in p) throw new Error(p.error)
    const net = panelOf(p.width, p.height, p.shape)
    const fold = net.folds.find((f) => Math.abs(f.p0.x - f.p1.x) < 1e-6)!
    const x = fold.p0.x
    const y = (fold.p0.y + fold.p1.y) / 2
    const short = L('s', x - 2, y, x - 1, y)
    expect(check([short], net)).toEqual(['s:p0+p1'])
    expect(extendEnd([short], { x: x - 1, y }, net, id)[0].p1.x).toBeCloseTo(x, 6)
    const past = L('t', x - 1, y, x + 0.8, y)
    expect(trimEnd([past], { x: x + 0.8, y }, net, id)[0].p1.x).toBeCloseTo(x, 6)
    expect(check([L('ok', fold.p0.x, y, net.lines[0].p0.x, net.lines[0].p0.y)], net)).toEqual([])
  })
})
