// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { cubicAt } from '../geometry/bezier'
import { detectPieces } from '../geometry/regions'
import { arcToCubics, joinEnds, parseLengthInches, parsePathData, parseTransform, placeDrawing, readSvg } from './svgImport'

let n = 0
const id = () => `s${n++}`
const svg = (body: string, attrs = 'viewBox="0 0 100 100" width="4in" height="4in"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`
const clean = (r: ReturnType<typeof detectPieces>) => r.gaps.length === 0 && r.dangling.length === 0 && r.looseEnds.length === 0
const opts = { size: 'fit' as const, margin: 0, join: 1 / 32, clip: true }

describe('path data', () => {
  it('reads absolute and relative commands with implicit repeats', () => {
    const a = parsePathData('M10 10 L20 10 L20 20 Z')
    const b = parsePathData('m10,10 10,0 0,10z')
    expect(b).toEqual(a)
    expect(parsePathData('M0 0H5V5h-5v-5')).toHaveLength(4)
    const s = parsePathData('M0 0C0 1 1 2 2 2S4 3 4 4')
    expect(s[1].c1).toEqual({ x: 3, y: 2 }) // reflected handle
    const q = parsePathData('M0 0Q1 2 2 0T4 0')
    expect(q).toHaveLength(2)
    // quadratic exactness: midpoint of Q(0,0)(1,2)(2,0) is (1,1)
    expect(cubicAt([q[0].p0, q[0].c1!, q[0].c2!, q[0].p1], 0.5)).toEqual({ x: 1, y: 1 })
    expect(parsePathData('M1-2.5.5.5')).toEqual([{ p0: { x: 1, y: -2.5 }, p1: { x: 0.5, y: 0.5 } }])
    expect(parsePathData('M0 0L1 1 L oops')).toHaveLength(1) // keeps what parsed
  })

  it('converts arcs to cubics that stay on the ellipse, with compact flags', () => {
    for (const [large, sweep] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ]) {
      const segs = arcToCubics({ x: 10, y: 0 }, 10, 5, 0, large, sweep, { x: 0, y: 5 })
      for (const s of segs)
        for (let k = 0; k <= 20; k++) {
          const p = cubicAt([s.p0, s.c1!, s.c2!, s.p1], k / 20)
          // ellipse centred at (0,0) or (10,5): one of them
          const e1 = Math.hypot(p.x / 10, p.y / 5)
          const e2 = Math.hypot((p.x - 10) / 10, (p.y - 5) / 5)
          expect(Math.min(Math.abs(e1 - 1), Math.abs(e2 - 1))).toBeLessThan(3e-4)
        }
      expect(segs[segs.length - 1].p1).toEqual({ x: 0, y: 5 })
    }
    expect(parsePathData('M0 0a5 5 0 105 5')).toEqual(parsePathData('M0 0 a5 5 0 1 0 5 5'))
  })

  it('parses transforms, lengths and units', () => {
    expect(parseTransform('translate(10 5) scale(2)')).toEqual([2, 0, 0, 2, 10, 5])
    const r = parseTransform('rotate(90 1 1)')
    expect(r[4]).toBeCloseTo(2, 12)
    expect(r[5]).toBeCloseTo(0, 12)
    expect(parseLengthInches('25.4mm')).toBeCloseTo(1, 12)
    expect(parseLengthInches('72pt')).toBeCloseTo(1, 12)
    expect(parseLengthInches('96')).toBeCloseTo(1, 12)
    expect(parseLengthInches('50%')).toBeNull()
  })
})

describe('documents', () => {
  it('maps the viewBox to real inches', () => {
    const r = readSvg(svg('<rect x="0" y="0" width="50" height="25"/>'))
    expect(r.width).toBe(4)
    const xs = r.segments.flatMap((s) => [s.p0.x, s.p1.x])
    expect(Math.max(...xs)).toBeCloseTo(2, 12) // 50 of 100 user units on a 4 in drawing
    const mm = readSvg(svg('<line x1="0" y1="0" x2="254" y2="0"/>', 'width="254mm" height="100mm" viewBox="0 0 254 100"'))
    expect(mm.segments[0].p1.x).toBeCloseTo(10, 9)
    const bare = readSvg(svg('<line x1="0" y1="0" x2="96" y2="0"/>', ''))
    expect(bare.segments[0].p1.x).toBeCloseTo(1, 12)
  })

  it('applies nested transforms and <use>, skips defs, hidden and text', () => {
    const r = readSvg(
      svg(`
      <defs><path id="tri" d="M0 0L10 0L0 10Z"/></defs>
      <g transform="translate(50 0)"><g transform="scale(2)"><line x1="0" y1="0" x2="10" y2="0"/></g></g>
      <use href="#tri" x="20" y="20"/>
      <path d="M0 0L100 100" style="display:none"/>
      <text x="5" y="5">Hi</text>`),
    )
    expect(r.segments).toHaveLength(1 + 3)
    expect(r.segments[0].p0.x).toBeCloseTo(2, 12) // 50 units = 2 in
    expect(r.segments[0].p1.x).toBeCloseTo(2.8, 12) // +20 units
    expect(r.segments[1].p0.x).toBeCloseTo(0.8, 12)
    expect(r.warnings.join(' ')).toMatch(/Text/)
  })

  it('turns a clip-art style drawing into clean pieces on the panel', () => {
    // two shapes sharing an edge, a circle, and a rounded rectangle frame
    const r = readSvg(
      svg(`
      <rect x="5" y="5" width="90" height="90" rx="8"/>
      <path d="M20 50 L50 20 L80 50 Z"/>
      <path d="M20 50 L80 50 L50 80 Z"/>
      <circle cx="50" cy="50" r="8"/>`),
    )
    const lines = placeDrawing(r, 12, 12, opts, id)
    const d = detectPieces(12, 12, lines)
    expect(clean(d)).toBe(true)
    // 4 corners outside the rounded frame (it touches the edges), the frame interior,
    // two triangles with the circle cut out, and the circle split in half by their shared edge
    expect(d.pieces.length).toBe(4 + 1 + 2 + 2)
    // the shared edge was deduplicated
    const horiz = lines.filter((l) => !l.c1 && Math.abs(l.p0.y - l.p1.y) < 1e-9 && Math.abs(l.p0.y - 6) < 1e-6)
    expect(horiz.length).toBeLessThanOrEqual(2)
    // fitted: the frame touches the panel edges
    const xs = lines.flatMap((l) => [l.p0.x, l.p1.x])
    expect(Math.min(...xs)).toBeCloseTo(0, 9)
    expect(Math.max(...xs)).toBeCloseTo(12, 9)
  })

  it('joins ends that almost meet and clips at the panel edge', () => {
    const gappy = readSvg(svg('<path d="M10 10 L90 10 L90 90 L10 90 L10 10.4"/>'))
    const lines = placeDrawing(gappy, 10, 10, { size: 'actual', margin: 0, join: 0.05, clip: true }, id)
    expect(clean(detectPieces(10, 10, lines))).toBe(true)
    const big = readSvg(svg('<line x1="-50" y1="50" x2="150" y2="50"/><line x1="50" y1="-50" x2="50" y2="150"/>'))
    const cut = placeDrawing(big, 4, 4, { size: 'actual', margin: 0, join: 0.01, clip: true }, id)
    expect(cut.length).toBe(2)
    for (const l of cut) for (const p of [l.p0, l.p1]) expect(p.x >= 0 && p.x <= 4 && p.y >= 0 && p.y <= 4).toBe(true)
    expect(clean(detectPieces(4, 4, cut))).toBe(true)
  })

  it('joinEnds keeps handles attached', () => {
    const out = joinEnds(
      [
        { id: 'a', p0: { x: 0, y: 0 }, p1: { x: 1, y: 0 } },
        { id: 'b', p0: { x: 1.01, y: 0 }, c1: { x: 1.5, y: 1 }, c2: { x: 2, y: 1 }, p1: { x: 2, y: 0 } },
      ],
      0.02,
    )
    expect(out[0].p1).toEqual(out[1].p0)
    expect(out[1].c1!.x).toBeCloseTo(1.495, 9)
  })

  it('rejects files that are not SVG', () => {
    expect(() => readSvg('<html><body/></html>')).toThrow()
    expect(() => readSvg('not xml at all <<')).toThrow()
  })
})
