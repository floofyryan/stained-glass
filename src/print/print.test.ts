import { describe, expect, it } from 'vitest'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { area, pointInPolygon, polygonsOverlap, polyPolyDistance } from '../geometry/polygon'
import { defaultSeams, starterLibrary } from '../model/defaults'
import { SAMPLES } from '../model/samples'
import type { LeadLine } from '../model/types'
import {
  assemblyPages,
  alignmentMarks,
  clipPolygon,
  clipPolyline,
  clipSegment,
  contentBox,
  defaultPageSpec,
  patternDrawing,
  templateDrawings,
  templatePages,
  tilePages,
  tiledPages,
  type Drawing,
  type PrintSource,
} from './layout'
import { makePdf, toSvg } from './render'

const spec = defaultPageSpec()
const box = contentBox(spec)

function source(i: number): PrintSource {
  const p = SAMPLES[i].make()
  const r = detectPieces(p.width, p.height, p.lines)
  return {
    width: p.width,
    height: p.height,
    lines: p.lines,
    pieces: r.pieces,
    cutting: cuttingPieces(r.pieces, defaultSeams()),
    assigned: assignmentsByPiece(r.pieces, p.assignments),
    library: starterLibrary(),
    leadWidth: 0.1,
  }
}
const opts = { tint: false, glassNames: true, grain: true }

describe('tiling', () => {
  it('uses one page when the design fits', () => {
    const t = tilePages(5, 6, spec)
    expect(t).toHaveLength(1)
    // centred in the window
    expect(t[0].ox).toBeCloseTo(-(box.w - 5) / 2, 9)
    expect(t[0].oy).toBeCloseTo(-(box.h - 6) / 2, 9)
  })

  it('covers every point of a large design, with exact overlaps between neighbours', () => {
    for (const [w, h] of [
      [12, 16],
      [16, 16],
      [24, 36],
      [7.5, 8.3],
      [7.51, 8.31],
    ]) {
      const tiles = tilePages(w, h, spec)
      const { rows, cols } = tiles[0]
      expect(tiles).toHaveLength(rows * cols)
      // minimal: one fewer column would not cover
      expect((cols - 1) * (box.w - spec.overlap) + spec.overlap).toBeLessThan(w)
      for (let k = 0; k < 400; k++) {
        const p = { x: (w * ((k * 37) % 400)) / 399, y: (h * ((k * 91) % 400)) / 399 }
        expect(tiles.some((t) => p.x >= t.ox - 1e-9 && p.x <= t.ox + t.w + 1e-9 && p.y >= t.oy - 1e-9 && p.y <= t.oy + t.h + 1e-9)).toBe(true)
      }
      for (const t of tiles) {
        const right = tiles.find((u) => u.row === t.row && u.col === t.col + 1)
        if (right) expect(t.ox + t.w - right.ox).toBeCloseTo(spec.overlap, 9)
        const below = tiles.find((u) => u.col === t.col && u.row === t.row + 1)
        if (below) expect(t.oy + t.h - below.oy).toBeCloseTo(spec.overlap, 9)
      }
    }
    expect(tilePages(12, 16, spec).map((t) => t.label)).toEqual(['A1', 'A2', 'B1', 'B2'])
  })

  it('puts every alignment mark inside the overlap band of the pages on both sides', () => {
    const w = 16
    const h = 20
    const tiles = tilePages(w, h, spec)
    const marks = alignmentMarks(tiles, spec, w, h)
    expect(marks.length).toBeGreaterThan(4)
    for (const m of marks) {
      const on = tiles.filter((t) => m.x > t.ox + 0.14 && m.x < t.ox + t.w - 0.14 && m.y > t.oy + 0.14 && m.y < t.oy + t.h - 0.14)
      expect(on.length).toBeGreaterThanOrEqual(2) // the whole crosshair is printed on at least two pages
    }
  })

  it('places the same design point at matching spots on overlapping pages', () => {
    const d: Drawing = { width: 12, height: 16, prims: [] }
    const tiles = tilePages(12, 16, spec)
    const a = tiles[0]
    const b = tiles[1]
    const x = b.ox + spec.overlap / 2 // in the shared band
    d.prims.push({ kind: 'circle', x, y: 3, r: 0.01, stroke: '#000' })
    const pages = tiledPages(d, spec, 'T')
    const find = (pg: (typeof pages)[0]) => pg.prims.find((p) => p.kind === 'circle' && p.r === 0.01) as { x: number; y: number }
    const pa = find(pages[0])
    const pb = find(pages[1])
    expect(pa.x).toBeCloseTo(spec.margin + x - a.ox, 9)
    expect(pb.x).toBeCloseTo(spec.margin + x - b.ox, 9)
    // page A's right edge minus overlap lines up with page B's left edge
    expect(pa.x - (box.w - spec.overlap)).toBeCloseTo(pb.x, 9)
    expect(pa.y).toBeCloseTo(pb.y, 9)
  })
})

describe('designs that leave paper empty', () => {
  const box2 = (x: number, y: number, s: number): LeadLine[] => {
    const c = [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
    return c.map((p0, i) => ({ id: `o${x}${i}`, p0, p1: c[(i + 1) % 4] }))
  }
  const of = (outline: LeadLine[], width: number, height: number): PrintSource => ({ ...source(0), width, height, outline, lines: [], pieces: [], cutting: [], assigned: new Map() })

  it('draws each part of a 3D object as its own outline', () => {
    const d = patternDrawing(of([...box2(0, 0, 4), ...box2(30, 30, 4)], 34, 34), opts)
    const outlines = d.prims.filter((p) => p.kind === 'poly' && p.closed)
    expect(outlines.map((p) => (p.kind === 'poly' ? p.pts.length : 0))).toEqual([4, 4])
  })

  it('leaves out blank pages, and keeps an empty one inside a big piece', () => {
    const apart = patternDrawing(of([...box2(0, 0, 4), ...box2(30, 30, 4)], 34, 34), opts)
    const all = tilePages(34, 34, spec)
    const pages = tiledPages(apart, spec, 'P')
    expect(pages.length).toBeLessThan(all.length)
    expect(pages[0].title).toBe('P A1')
    expect(pages.at(-1)!.title).toBe(`P ${all.at(-1)!.label}`)
    const whole = patternDrawing(of(box2(0, 0, 34), 34, 34), opts)
    expect(tiledPages(whole, spec, 'P')).toHaveLength(all.length)
  })
})

describe('clipping', () => {
  const B = { x0: 0, y0: 0, x1: 2, y1: 1 }
  it('clips segments', () => {
    expect(clipSegment({ x: -1, y: 0.5 }, { x: 3, y: 0.5 }, B)).toEqual([
      { x: 0, y: 0.5 },
      { x: 2, y: 0.5 },
    ])
    expect(clipSegment({ x: -1, y: 2 }, { x: 3, y: 2 }, B)).toBeNull()
    const s = clipSegment({ x: 1, y: 0.5 }, { x: 1.5, y: 0.7 }, B)!
    expect(s[1]).toEqual({ x: 1.5, y: 0.7 })
  })
  it('clips a closed outline into runs and a filled polygon to the box', () => {
    const sq = [
      { x: 1, y: -1 },
      { x: 3, y: -1 },
      { x: 3, y: 0.5 },
      { x: 1, y: 0.5 },
    ]
    const runs = clipPolyline(sq, true, B)
    const len = runs.reduce((t, r) => t + r.slice(1).reduce((u, p, i) => u + Math.hypot(p.x - r[i].x, p.y - r[i].y), 0), 0)
    expect(len).toBeCloseTo(1 + 0.5, 9) // bottom edge from x=1..2, left edge y=0..0.5
    expect(area(clipPolygon(sq, B))).toBeCloseTo(0.5, 9)
  })
})

describe('print scale', () => {
  it('pattern SVG is true size: inches as user units and width in inches', () => {
    const src = source(0)
    const d = patternDrawing(src, opts)
    const svg = toSvg(d)
    expect(svg).toContain(`width="${src.width}in"`)
    expect(svg).toContain(`height="${src.height}in"`)
    expect(svg).toContain(`viewBox="0 0 ${src.width} ${src.height}"`)
    // the border path runs the full panel width in user units (= inches)
    expect(svg).toContain(`M0 0L${src.width} 0L${src.width} ${src.height}L0 ${src.height}Z`)
  })

  it('every page SVG carries a 1 in test square and is exactly the paper size', () => {
    const pages = tiledPages(patternDrawing(source(1), opts), spec, 'Tulip')
    expect(pages.length).toBeGreaterThan(1)
    for (const pg of pages) {
      const svg = toSvg(pg)
      expect(svg).toContain('width="8.5in" height="11in" viewBox="0 0 8.5 11"')
      const sq = pg.prims.find((p) => p.kind === 'poly' && p.closed && p.pts.length === 4 && Math.abs(p.pts[1].x - p.pts[0].x - 1) < 1e-12 && Math.abs(p.pts[2].y - p.pts[1].y - 1) < 1e-12)
      expect(sq).toBeTruthy()
    }
  })

  it('PDF pages are 612 × 792 pt and the test square is 72 pt', async () => {
    const pages = tiledPages(patternDrawing(source(0), opts), spec, 'Sunrise')
    const doc = await makePdf(pages)
    const out = doc.output()
    const boxes = [...out.matchAll(/\/MediaBox \[([^\]]+)\]/g)].map((m) => m[1].trim().split(/\s+/).map(Number))
    expect(boxes).toHaveLength(pages.length)
    for (const b of boxes) expect(b).toEqual([0, 0, 612, 792])
    // find closed 4-point paths and measure them
    const squares = [...out.matchAll(/([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l\n([\d.]+) ([\d.]+) l\n([\d.]+) ([\d.]+) l\nh/g)].map((m) => {
      const v = m.slice(1).map(Number)
      return [Math.abs(v[2] - v[0]), Math.abs(v[5] - v[3])]
    })
    expect(squares.filter(([w, h]) => Math.abs(w - 72) < 0.01 && Math.abs(h - 72) < 0.01).length).toBe(pages.length)
  })

  it('a straight lead line of known length prints at that length in the PDF', async () => {
    const line: LeadLine = { id: 'l', p0: { x: 1, y: 1 }, p1: { x: 4, y: 1 } } // 3 in
    const d: Drawing = { width: 5, height: 4, prims: [{ kind: 'poly', pts: [line.p0, line.p1], closed: false, stroke: '#000', width: 0.1 }] }
    const out = (await makePdf(tiledPages(d, spec, 'L'))).output()
    const m = /([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l\nS/.exec(out.slice(out.search(/\n7\.2\d* w\n/)))!
    expect(Math.abs(+m[3] - +m[1])).toBeCloseTo(216, 2) // 3 in × 72
  })
})

describe('templates', () => {
  it('each cutting piece appears once, unscaled, inside the printable box', () => {
    const src = source(2)
    const { pages, oversize } = templateDrawings(src, opts, spec)
    expect(oversize).toHaveLength(0)
    const outlines = pages.flatMap((d) => d.prims.filter((p) => p.kind === 'poly' && p.closed && p.stroke && (p.width ?? 0) > 0.013))
    const live = src.cutting.filter((c) => !c.collapsed)
    const holes = live.reduce((t, c) => t + c.holes.length, 0)
    expect(outlines).toHaveLength(live.length + holes)
    const numbers = pages.flatMap((d) => d.prims.filter((p) => p.kind === 'text' && p.bold).map((p) => (p as { text: string }).text))
    expect(new Set(numbers).size).toBe(live.length)
    // total outline area preserved (no scaling)
    const total = outlines.reduce((t, p) => t + area((p as { pts: { x: number; y: number }[] }).pts), 0)
    const expected = live.reduce((t, c) => t + area(c.outline) + c.holes.reduce((u, h) => u + area(h), 0), 0)
    expect(total).toBeCloseTo(expected, 6)
    for (const d of pages)
      for (const p of d.prims)
        if (p.kind === 'poly') for (const q of p.pts) expect(q.x >= -1e-9 && q.y >= -1e-9 && q.x <= box.w + 1e-9 && q.y <= box.h + 1e-9).toBe(true)
    // pieces on a page do not overlap
    let totalContained = 0
    for (const d of pages) {
      const polys = d.prims.filter((p) => p.kind === 'poly' && p.closed && p.stroke && (p.width ?? 0) > 0.013) as { pts: { x: number; y: number }[] }[]
      const bbs = polys.map((p) => ({ x0: Math.min(...p.pts.map((q) => q.x)), x1: Math.max(...p.pts.map((q) => q.x)), y0: Math.min(...p.pts.map((q) => q.y)), y1: Math.max(...p.pts.map((q) => q.y)) }))
      type B = (typeof bbs)[0]
      let contained = 0
      const inside = (a: B, b: B) => a.x0 >= b.x0 - 1e-9 && a.x1 <= b.x1 + 1e-9 && a.y0 >= b.y0 - 1e-9 && a.y1 <= b.y1 + 1e-9
      for (let i = 0; i < bbs.length; i++)
        for (let j = i + 1; j < bbs.length; j++) {
          const a = bbs[i]
          const b = bbs[j]
          if ((inside(a, b) && pointInPolygon(polys[i].pts[0], polys[j].pts)) || (inside(b, a) && pointInPolygon(polys[j].pts[0], polys[i].pts))) {
            contained++ // a hole inside its piece
            continue
          }
          const bboxOverlap = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
          if (!bboxOverlap) continue
          // separate pieces keep at least most of the cutting gap between them
          expect(polygonsOverlap(polys[i].pts, polys[j].pts)).toBe(false)
          expect(polyPolyDistance(polys[i].pts, polys[j].pts)).toBeGreaterThan(0.2)
        }
      totalContained += contained
    }
    expect(totalContained).toBe(holes)
    expect(templatePages(src, opts, spec).length).toBe(pages.length)
  })
})

describe('the assembly sheet', () => {
  const info = { name: 'Lantern', panels: 7, joints: 12, jointLength: 66, seams: [] }
  const words = (angles: { angle: number; count: number; jig?: string }[]) => assemblyPages({ ...info, angles }, defaultPageSpec(), String).flatMap((p) => p.prims.flatMap((x) => (x.kind === 'text' ? [x.text] : [])))
  it('names the jig for each angle, and leaves the column out when you haven’t said which you have', () => {
    expect(words([{ angle: 90, count: 6, jig: '90° jig' }])).toEqual(expect.arrayContaining(['Jig', '90° jig']))
    expect(words([{ angle: 90, count: 6 }])).not.toContain('Jig')
  })
})
