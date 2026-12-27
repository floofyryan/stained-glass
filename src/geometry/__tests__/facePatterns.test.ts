import { describe, expect, it } from 'vitest'
import type { LeadLine, ObjectParams } from '../../model/types'
import { buildObject, defaultParams, faceAt } from '../object3d'
import { applyPattern, bentLine, DEFAULT_PATTERN, FACE_PATTERNS, facePattern, faceShape, patternFaces, uprightAxes } from '../facePatterns'
import { DEFAULT_MOTIF, MOTIFS } from '../motifs'
import { panelOf } from '../outline'
import { area } from '../polygon'
import { detectPieces } from '../regions'
import { pointAt } from '../shapes'

let n = 0
const id = () => `p${n++}`
const KINDS: ObjectParams['kind'][] = ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium']
const detect = (b: ReturnType<typeof buildObject>, lines: LeadLine[]) => {
  const p = panelOf(b.width, b.height, b.shape)
  return detectPieces(b.width, b.height, [...p.folds, ...lines], { outline: p.lines })
}

describe('patterns on faces', () => {
  for (const kind of KINDS)
    for (const { id: k } of FACE_PATTERNS)
      for (const border of [false, true])
        it(`${k}${border ? ' with a border' : ''} fills every face of a ${kind}, with nothing left open`, () => {
          const b = buildObject(defaultParams(kind)), o = b.shape.object!
          const lines = applyPattern([], o, patternFaces(o, 0, 'all'), { ...DEFAULT_PATTERN, kind: k, border }, false, id)
          const r = detect(b, lines)
          expect(r.dangling).toHaveLength(0)
          const total = o.faces.reduce((a, f) => a + area(f.net), 0)
          expect(r.pieces.reduce((a, p) => a + p.area, 0)).toBeCloseTo(total, 1)
          expect(r.pieces.every((p) => !p.holes.length)).toBe(true)
          if (k !== 'plain') expect(r.pieces.length).toBeGreaterThan(o.faces.length)
          else expect(r.pieces).toHaveLength(o.faces.length)
        })

  it('stands the pattern the way up the object stands', () => {
    const o = buildObject(defaultParams('box')).shape.object!
    o.faces.forEach((f) => {
      const m = uprightAxes(f)
      expect(m[0] * m[3] - m[1] * m[2]).toBeCloseTo(1, 6)
      for (const l of facePattern(f, { ...DEFAULT_PATTERN, kind: 'stripes' }, id)) {
        const d = { x: l.p1.x - l.p0.x, y: l.p1.y - l.p0.y }
        expect(Math.abs(d.x * m[0] + d.y * m[1])).toBeLessThan(1e-6)
      }
    })
  })

  it('replaces only what is on the faces it goes on, unless told to keep it', () => {
    const o = buildObject(defaultParams('box')).shape.object!
    const s = { ...DEFAULT_PATTERN, kind: 'grid' as const }
    const both = applyPattern([], o, [0, 1], s, false, id)
    const on = (ls: LeadLine[], i: number) => ls.filter((l) => faceAt(o, pointAt(l, 0.5)) === i)
    const plain = applyPattern(both, o, [0], { ...s, kind: 'plain' }, false, id)
    expect(on(plain, 0)).toHaveLength(0)
    expect(on(plain, 1)).toEqual(on(both, 1))
    expect(applyPattern(both, o, [0], s, false, id)).toHaveLength(both.length)
    expect(applyPattern(both, o, [0], { ...s, kind: 'sunburst' }, true, id).length).toBeGreaterThan(both.length)
  })
})

describe('shapes and curves on faces', () => {
  for (const kind of ['circle', 'rect', 'polygon', 'star', ...MOTIFS.map((m) => m.id)] as const)
    it(`joins a ${kind} to the edges so no piece has a hole`, () => {
      const b = buildObject(defaultParams('box')), o = b.shape.object!, net = o.faces[0].net
      const c = { x: net.reduce((a, p) => a + p.x / net.length, 0), y: net.reduce((a, p) => a + p.y / net.length, 0) }
      const to = { x: c.x + 0.7, y: c.y + 0.5 }
      const own = { kind, sides: 6, join: true, motif: DEFAULT_MOTIF }
      const r = detect(b, faceShape(o, 0, c, to, own, false, [], id))
      expect(r.dangling).toHaveLength(0)
      expect(r.pieces.some((p) => p.holes.length)).toBe(false)
      expect(detect(b, faceShape(o, 0, c, to, { ...own, join: false }, false, [], id)).pieces.some((p) => p.holes.length)).toBe(true)
    })
  it('bends a line through the point asked for', () => {
    const l = bentLine({ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1.5, y: 2 }, 'a')
    expect(pointAt(l, 0.5).x).toBeCloseTo(1.5, 9)
    expect(pointAt(l, 0.5).y).toBeCloseTo(2, 9)
    expect(bentLine({ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 0 }, 'a').c1).toBeUndefined()
  })
})
