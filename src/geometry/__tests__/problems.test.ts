import { describe, expect, it } from 'vitest'
import { defaultChecks, defaultLayout, defaultSeams } from '../../model/defaults'
import { tulipGarden } from '../../model/samples'
import type { LeadLine } from '../../model/types'
import { hangingLines } from '../hanging'
import { panelOf } from '../outline'
import { changesOf, cutProblems, gapProblems, hangingProblems, symmetryProblems, type Design, type Look, type Problem } from '../problems'
import { inspect } from '../recheck'
import { detectPieces } from '../regions'
import type { Symmetry } from '../shapes'
import { replaceLine, symmetryBreaks } from '../symmetryBreaks'
import type { Issue } from '../checks'

const line = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const OFF: Symmetry = { mode: 'off', count: 6, mirror: false }
const LR: Symmetry = { mode: 'mirror-x', count: 6, mirror: false }

function design(lines: LeadLine[], symmetry = OFF, w = 12, h = 12): Design {
  let n = 0
  return { lines, panel: panelOf(w, h), symmetry, found: detectPieces(w, h, lines), id: () => `new${n++}` }
}
const hanging = (d: Design) => hangingProblems(d, hangingLines(d.lines, d.found.looseEnds))
const broken = (d: Design) => symmetryProblems(d, symmetryBreaks(d.lines, d.symmetry, d.panel))
const names = (p: Problem) => p.fixes().map((f) => f.name)

describe('where the symmetry is broken', () => {
  it('finds nothing in a design that matches, or with symmetry off', () => {
    const ls = [line('a', 3, 0, 3, 12), line('b', 9, 0, 9, 12), line('m', 0, 6, 12, 6)]
    expect(symmetryBreaks(ls, LR, panelOf(12, 12))).toEqual([])
    expect(symmetryBreaks([line('a', 3, 0, 3, 12)], OFF, panelOf(12, 12))).toEqual([])
  })

  it('says which side has no copy, and adds or removes it', () => {
    const d = design([line('a', 3, 0, 3, 12)], LR)
    const [p, ...more] = broken(d)
    expect(more).toEqual([])
    expect(p.title).toBe('No copy on the right')
    expect(p.missing).toHaveLength(1)
    const [add, remove] = p.fixes()
    expect(broken(design(add.apply(d.lines), LR))).toEqual([])
    expect(remove.apply(d.lines)).toEqual([])
  })

  it('pairs a line that was moved with its partner, and says how far out it is', () => {
    const d = design([line('a', 3, 0, 3, 12), line('b', 9.25, 0, 9.25, 12)], LR)
    const [p, ...more] = broken(d)
    expect(more).toEqual([])
    expect(p.title).toBe('Left and right don’t match')
    expect(p.show.note).toBe('1/4" out')
    expect(p.like).toHaveLength(1)
    expect(names(p)).toHaveLength(2)
    for (const f of p.fixes()) expect(broken(design(f.apply(d.lines), LR))).toEqual([])
  })

  it('evens out a line across the mirror', () => {
    const d = design([line('m', 0, 6, 12, 6.5)], LR)
    const [p] = broken(d)
    expect(p.title).toBe('Not the same on both sides')
    expect(broken(design(p.fixes()[0].apply(d.lines), LR))).toEqual([])
  })

  it('takes joined lines along when a line moves', () => {
    const a = line('a', 4, 0, 4, 12), b = line('b', 4, 6, 12, 6), c = line('c', 8, 6, 8, 12)
    const out = replaceLine([a, b, c], a, line('x', 5, 0, 5, 12))
    expect(out[0]).toMatchObject({ id: 'a', p0: { x: 5 }, p1: { x: 5 } })
    expect(out[1].p0.x).toBeCloseTo(5)
    expect(out[1].p1).toEqual({ x: 12, y: 6 })
    expect(out[2]).toBe(c)
  })

  it('puts a whole sample right one fix at a time, leaving nothing open', () => {
    const s = tulipGarden()
    let lines = s.lines
    let rounds = 0
    for (; rounds < 60; rounds++) {
      const ps = broken(design(lines, LR, s.width, s.height))
      if (!ps.length) break
      lines = ps[0].fixes()[0].apply(lines)
      const now = design(lines, LR, s.width, s.height)
      expect(now.found.gaps).toEqual([])
      expect(hanging(now)).toEqual([])
    }
    expect(rounds).toBeGreaterThan(5)
    expect(rounds).toBeLessThan(60)
  })
})

describe('gaps and hanging lines', () => {
  it('measures a gap and closes just that one', () => {
    const d = design([line('a', 6, 0, 6, 12), line('b', 0, 6, 5.9, 6), line('c', 0, 3, 5.9, 3)])
    const ps = gapProblems(d)
    expect(ps).toHaveLength(2)
    expect(ps[0].show.measure).toBeDefined()
    const after = design(ps[0].fixes()[0].apply(d.lines))
    expect(gapProblems(after).map((p) => p.key)).toEqual([ps[1].key])
  })

  it('offers the smaller change first', () => {
    const out = hanging(design([line('m', 0, 6, 12, 6), line('a', 4, 0, 4, 7)]))[0]
    expect(out.title).toBe('One end sticks out 1"')
    expect(names(out)[0]).toBe('Trim it')
    const nearly = hanging(design([line('m', 0, 6, 12, 6), line('a', 4, 0, 4, 5)]))[0]
    expect(names(nearly)).toEqual(['Extend it', 'Remove it'])
  })

  it('names the matching line that the same fix puts right', () => {
    const d = design([line('m', 0, 6, 12, 6), line('a', 0, 3, 3, 3), line('b', 12, 3, 9, 3)], LR)
    const [a, b] = hanging(d)
    expect(a.mates).toEqual([b.key])
    const remove = a.fixes().find((f) => f.name === 'Remove it')!
    expect(remove.does).toContain('matching place')
    expect(remove.apply(d.lines).map((l) => l.id)).toEqual(['m'])
  })

  it('keeps its key while other lines change', () => {
    const before = hanging(design([line('a', 0, 3, 3, 3)]))[0].key
    expect(hanging(design([line('a', 0, 3, 3, 3), line('m', 0, 8, 12, 8)]))[0].key).toBe(before)
  })
})

describe('pieces that can’t be cut', () => {
  const issue = (d: Design, n: number, more: Partial<Issue>): Issue => {
    const p = d.found.pieces.find((x) => x.number === n)!
    return { id: 'i', pieceId: p.id, number: n, kind: 'tiny', severity: 'warning', message: '', at: p.label, show: { note: '' }, ...more } as Issue
  }

  it('splits a piece along the suggested line', () => {
    const d = design([line('m', 0, 6, 12, 6)])
    const [p] = cutProblems(d, [issue(d, 1, { kind: 'too-big', severity: 'error', split: [{ x: 6, y: 0 }, { x: 6, y: 6 }] })])
    expect(design(p.fixes()[0].apply(d.lines)).found.pieces).toHaveLength(3)
  })

  it('merges a small piece with its neighbour, or with the piece all round it', () => {
    const look = (d: Design): Look => () => {
      const ctx = { width: 12, height: 12, checks: defaultChecks(), layout: defaultLayout(), seams: defaultSeams(), library: [], symmetry: null, id: d.id }
      return { ctx, ins: inspect(ctx, { lines: d.lines, assignments: [] }) }
    }
    const strip = design([line('m', 0, 6, 12, 6), line('n', 0, 6.2, 12, 6.2)])
    const thin = strip.found.pieces.reduce((a, b) => (a.area < b.area ? a : b))
    const [join] = cutProblems(strip, [issue(strip, thin.number, {})], look(strip))
    expect(names(join)[0]).toMatch(/^Merge with piece \d$/)
    expect(design(join.fixes()[0].apply(strip.lines)).found.pieces).toHaveLength(2)

    const box = design([line('m', 0, 6, 12, 6), line('1', 3, 3, 3.3, 3), line('2', 3.3, 3, 3.3, 3.3), line('3', 3.3, 3.3, 3, 3.3), line('4', 3, 3.3, 3, 3)])
    const small = box.found.pieces.reduce((a, b) => (a.area < b.area ? a : b))
    const [out] = cutProblems(box, [issue(box, small.number, {})], look(box))
    expect(names(out)[0]).toMatch(/^Merge with piece \d$/)
    expect(out.fixes()[0].apply(box.lines).map((l) => l.id)).toEqual(['m'])
  })

  it('tells apart the same thing wrong with two pieces at one spot', () => {
    const d = design([line('m', 0, 6, 12, 6)])
    const at = { x: 0, y: 6 }
    const [a, b] = cutProblems(d, [issue(d, 1, { kind: 'sharp', at }), issue(d, 2, { kind: 'sharp', at })])
    expect(a.key).not.toBe(b.key)
  })

  it('tells crossing hinge lines apart', () => {
    const d = design([line('v', 6, 0, 6, 12), line('h', 0, 6, 12, 6)])
    const hinge = (l: LeadLine) => ({ id: l.id, pieceId: 'panel', number: 0, kind: 'hinge-line', severity: 'warning', message: '', at: { x: 6, y: 6 }, show: { lines: [l], note: '' } }) as unknown as Issue
    const [a, b] = cutProblems(d, d.lines.map(hinge))
    expect(a.key).not.toBe(b.key)
  })
})

it('changesOf says what goes and what comes', () => {
  const [a, b] = [line('a', 0, 0, 1, 1), line('b', 2, 2, 3, 3)]
  const moved = line('b', 2, 2, 4, 4)
  expect(changesOf([a, b], [a, moved, line('c', 5, 5, 6, 6)])).toEqual({ gone: [b], come: [moved, line('c', 5, 5, 6, 6)] })
})
