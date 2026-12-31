import { describe, expect, it } from 'vitest'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { area, pointInPolygon, polygonsOverlap, polyPolyDistance } from '../geometry/polygon'
import { defaultSeams, starterLibrary } from '../model/defaults'
import { SAMPLES } from '../model/samples'
import type { LeadLine } from '../model/types'
import {
  MAX_PDF_SIDE,
  PAPERS,
  ROLL_WIDTHS,
  fitsOneSheet,
  oneSheetPage,
  packTemplates,
  rollTemplateSpec,
  stripPages,
  templatePageSpec,
  type Page,
  type PageSpec,
  type PolyPrim,
  type TextPrim,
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
import { drawPdf, makePdf, toSvg } from './render'
import { bbox } from '../geometry/polygon'
import { panelOf } from '../geometry/outline'
import { finish, packSteps, turn } from './pack'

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
  it('draws an outline round each group of an object in two parts, with nothing between them', () => {
    const square = (x: number): LeadLine[] => [[x, 0], [x + 1, 0], [x + 1, 1], [x, 1]].map(([a, b], i, q) => ({ id: `${x}${i}`, p0: { x: a, y: b }, p1: { x: q[(i + 1) % 4][0], y: q[(i + 1) % 4][1] } }))
    const d = patternDrawing({ ...source(0), lines: [], pieces: [], outline: [...square(0), ...square(3)] }, { glassNames: false, grain: false, tint: false })
    const edges = d.prims.filter((p) => p.kind === 'poly' && p.closed && p.stroke)
    expect(edges).toHaveLength(2)
    for (const e of edges) if (e.kind === 'poly') expect(Math.max(...e.pts.map((q) => q.x)) - Math.min(...e.pts.map((q) => q.x))).toBeCloseTo(1)
  })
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

  it('fills circles in their own colour in the PDF, so the letters in them can be read', () => {
    const calls: unknown[][] = []
    const doc = new Proxy({}, { get: (_, k) => (...a: unknown[]) => calls.push([k, ...a]) })
    drawPdf(doc as never, [{ width: 8.5, height: 11, title: '', prims: [{ kind: 'circle', x: 1, y: 1, r: 0.1, stroke: '#000', fill: '#ffffff' }] }])
    const at = calls.findIndex((c) => c[0] === 'circle')
    expect(calls.slice(0, at)).toContainEqual(['setFillColor', 255, 255, 255])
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

// ---- print shop sizes and tighter templates ---------------------------------

/** like source(), but following round panels, and with each sample's own seams and glass */
function realSource(i: number): PrintSource {
  const p = SAMPLES[i].make()
  const panel = panelOf(p.width, p.height, p.shape)
  const r = detectPieces(p.width, p.height, p.lines, panel.rect ? {} : { outline: panel.lines })
  return {
    width: p.width,
    height: p.height,
    outline: panel.rect ? undefined : panel.lines,
    lines: p.lines,
    pieces: r.pieces,
    cutting: cuttingPieces(r.pieces, p.seams),
    assigned: assignmentsByPiece(r.pieces, p.assignments),
    library: [...starterLibrary(), ...(SAMPLES[i].glass?.() ?? [])],
    leadWidth: 0.1,
  }
}
const mountainLake = SAMPLES.length - 1
const cutLines = (d: Drawing | Page) => d.prims.filter((p): p is PolyPrim => p.kind === 'poly' && p.closed && !!p.stroke && p.width === 0.014)
const testSquares = (pg: Page) => pg.prims.filter((p): p is PolyPrim => p.kind === 'poly' && p.closed && p.pts.length === 4 && Math.abs(p.pts[1].x - p.pts[0].x - 1) < 1e-9 && Math.abs(p.pts[2].y - p.pts[1].y - 1) < 1e-9)
const lengths = (pts: { x: number; y: number }[]) => pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length].x - p.x, pts[(i + 1) % pts.length].y - p.y))

/** whole, unscaled, unflipped, apart from each other, on the paper and clear of the test square */
function checkTemplates(src: PrintSource, sp: PageSpec) {
  const packed = finish(packTemplates(src.cutting, sp))
  const live = src.cutting.filter((c) => !c.collapsed)
  expect([...packed.placements.map((p) => p.id), ...packed.tooBig].sort()).toEqual(live.map((c) => c.pieceId).sort())
  const { pages, oversize } = templateDrawings(src, opts, sp, packed)
  expect(oversize).toHaveLength(packed.tooBig.length)
  const cb = contentBox(sp)
  pages.forEach((d, pi) => {
    const placed = packed.placements.filter((p) => p.page === pi)
    const polys = placed.map((pl) => {
      const cut = live.find((c) => c.pieceId === pl.id)!
      const at = cut.outline.map((q) => turn(q, pl.angle)).map((q) => ({ x: q.x + pl.dx, y: q.y + pl.dy }))
      const drawn = cutLines(d).find((p) => Math.abs(p.pts[0].x - at[0].x) < 1e-9 && Math.abs(p.pts[0].y - at[0].y) < 1e-9)!
      expect(drawn.pts).toHaveLength(cut.outline.length)
      lengths(cut.outline).forEach((l, i) => expect(Math.abs(lengths(drawn.pts)[i] - l)).toBeLessThan(1e-9))
      return drawn.pts
    })
    const boxes = polys.map((p) => bbox(p))
    boxes.forEach((b) => {
      expect(b.minX).toBeGreaterThan(-1e-6)
      expect(b.minY).toBeGreaterThan(-1e-6)
      expect(b.maxX).toBeLessThan(cb.w + 1e-6)
      expect(b.maxY).toBeLessThan(cb.h + 1e-6)
    })
    if (sp.compact) {
      const top = sp.height - 2 * sp.margin - 1
      const square = [{ x: 0, y: top }, { x: 1, y: top }, { x: 1, y: top + 1 }, { x: 0, y: top + 1 }]
      for (const p of polys) {
        expect(polygonsOverlap(p, square)).toBe(false)
        expect(polyPolyDistance(p, square)).toBeGreaterThan(0.09)
      }
    }
    for (let i = 0; i < polys.length; i++)
      for (let j = i + 1; j < polys.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        if (a.minX > b.maxX + 0.25 || b.minX > a.maxX + 0.25 || a.minY > b.maxY + 0.25 || b.minY > a.maxY + 0.25) continue
        expect(polygonsOverlap(polys[i], polys[j])).toBe(false)
        expect(polyPolyDistance(polys[i], polys[j])).toBeGreaterThan(0.2)
      }
  })
  return { packed, pages, oversize }
}

// a 183-piece window takes a second or two; leave room for a busy machine
describe('tighter templates', { timeout: 30000 }, () => {
  const letter = templatePageSpec()
  // pages used on letter before templates could turn: 2, 6, 9, 2, 6, 153
  const most = [2, 5, 7, 2, 5, 81]
  SAMPLES.forEach((s, i) => {
    it(`${s.make().name}: whole, apart and on the page, in at most ${most[i]} letter pages`, () => {
      const src = realSource(i)
      const { packed } = checkTemplates(src, letter)
      const pages = templatePages(src, opts, letter, packed)
      expect(pages.length).toBeLessThanOrEqual(most[i])
      for (const pg of pages) {
        expect([pg.width, pg.height]).toEqual([8.5, 11])
        expect(testSquares(pg)).toHaveLength(1)
      }
    })
  })

  it('labels small and narrow templates, and says in the footer what had no room', () => {
    const rect = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    const src = realSource(0)
    const glass = { ...src.library[0], name: 'Meadow Green Streaky', grain: 'horizontal' as const }
    const make = (w: number, h: number, tilt = 0) => {
      const p = src.pieces[0]
      const one = { ...src, library: [glass], pieces: [p], cutting: [{ pieceId: p.id, number: p.number, outline: rect(w, h).map((p) => turn(p, tilt)), holes: [], collapsed: false }], assigned: new Map([[p.id, { id: 'a', seed: p.label, glassId: glass.id }]]) }
      return templateDrawings(one, opts, letter).pages[0]
    }
    const has = (d: Drawing) => ({ name: d.prims.some((p) => p.kind === 'text' && !p.bold), arrow: d.prims.some((p) => p.kind === 'poly' && !p.closed) })
    expect(has(make(3, 3))).toEqual({ name: true, arrow: true })
    expect(has(make(4, 0.4))).toEqual({ name: true, arrow: true }) // side by side along the strip
    // drawn at a slant, it is laid square to the page, and its label reads along it
    for (const tilt of [34, -34, 80]) expect(has(make(4, 0.4, tilt))).toEqual({ name: true, arrow: true })
    const cut = cutLines(make(9.9, 0.4, 20))[0]
    expect(bbox(cut.pts).maxX - bbox(cut.pts).minX).toBeLessThan(7.5)
    const small = make(0.4, 0.4)
    expect(has(small)).toEqual({ name: false, arrow: true })
    expect(small.note).toContain('Meadow Green Streaky')
    expect(make(0.2, 0.2).note).toContain('grain arrow')
    // the arrow, heads and all, keeps clear of the words
    for (const d of [make(3, 3), make(0.8, 0.8), make(4, 0.4), small]) {
      const pts = d.prims.filter((p): p is PolyPrim => p.kind === 'poly' && !p.closed).flatMap((p) => p.pts)
      for (const t of d.prims.filter((p): p is TextPrim => p.kind === 'text'))
        for (const q of pts) {
          const r = turn({ x: q.x - t.x, y: q.y - t.y }, -(t.angle ?? 0))
          const half = t.text.length * t.size * 0.25
          expect(Math.abs(r.x) < half && r.y > -t.size * 0.72 && r.y < 0).toBe(false)
        }
    }
  })

  // measured on the window as redrawn (154 larger pieces); the old one, with 183 smaller ones, took at most 31
  it.each([['tabloid', 35], ['a3', 33]])('holds on %s', (id, most) => {
    const { packed, oversize } = checkTemplates(realSource(mountainLake), templatePageSpec(PAPERS.find((p) => p.id === id)))
    expect(oversize).toHaveLength(0)
    expect(packed.pages).toBeLessThanOrEqual(most)
  })

  it('holds on a roll, cut to length', () => {
    const src = realSource(mountainLake)
    const roll = rollTemplateSpec(36)
    const { packed } = checkTemplates(src, roll)
    const pages = templatePages(src, opts, roll, packed)
    expect(pages.length).toBeLessThanOrEqual(2)
    for (const pg of pages) {
      expect(pg.width).toBe(36)
      expect(pg.height).toBeLessThanOrEqual(MAX_PDF_SIDE)
      expect(testSquares(pg)).toHaveLength(1)
      // cut to length: nothing printed is cut off, and nothing wasted below
      const low = Math.max(...cutLines({ ...pg, prims: pg.prims.map((p) => (p.kind === 'poly' && p.width === 0.014 ? { ...p, closed: true } : p)) }).flatMap((p) => p.pts.map((q) => q.y)))
      expect(low).toBeCloseTo(pg.height - roll.margin - roll.footer, 6)
    }
  })

  it('only tapes a template that fits no way round', () => {
    const src = realSource(mountainLake)
    const cb = contentBox(letter)
    const { tooBig } = finish(packTemplates(src.cutting, letter))
    expect(tooBig.length).toBeGreaterThan(0)
    for (const id of tooBig) {
      const o = src.cutting.find((c) => c.pieceId === id)!.outline
      for (let a = 0; a < 180; a += 0.5) {
        const b = bbox(o.map((p) => turn(p, a)))
        expect(b.maxX - b.minX <= cb.w && b.maxY - b.minY <= cb.h).toBe(false)
      }
    }
  })

  it('fits a long template corner to corner, and one exactly as big as the room', () => {
    const rect = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    const room = { w: 7.27, h: 9.69 }
    const r = finish(packSteps([{ id: 'long', outline: rect(11, 0.5) }, { id: 'full', outline: rect(9.69, 7.27) }, { id: 'over', outline: rect(13, 1) }], room, { gap: 0.21 }))
    expect(r.tooBig).toEqual(['over'])
    expect(r.pages).toBe(2)
  })

  it('turns the grain arrow with the template and keeps the label inside the cutting line', () => {
    const src = realSource(mountainLake)
    const angle = 30
    src.library = src.library.map((g) => ({ ...g, grain: 'horizontal' }))
    src.assigned = new Map([...src.assigned].map(([k, a]) => [k, { ...a, grainAngle: angle }]))
    const packed = finish(packTemplates(src.cutting, letter))
    expect(new Set(packed.placements.map((p) => p.angle)).size).toBeGreaterThan(3)
    const { pages } = templateDrawings(src, opts, letter, packed)
    let arrows = 0
    pages.forEach((d, i) => {
      const placed = packed.placements.filter((p) => p.page === i)
      const outlines = cutLines(d)
      const inside = (p: { x: number; y: number }) => outlines.findIndex((o) => pointInPolygon(p, o.pts))
      // every template has its number, and every word is inside one
      const texts = d.prims.filter((p): p is TextPrim => p.kind === 'text')
      const numbers = texts.filter((t) => t.bold).map((t) => t.text)
      expect(numbers.sort()).toEqual(placed.map((p) => String(src.pieces.find((q) => q.id === p.id)!.number)).sort())
      for (const t of texts) {
        expect(inside(t)).toBeGreaterThanOrEqual(0)
        expect(Math.abs(t.angle ?? 0)).toBeLessThanOrEqual(90)
        expect(t.size).toBeGreaterThanOrEqual(0.08)
      }
      for (const p of d.prims) {
        if (p.kind !== 'poly' || p.closed || p.pts.length !== 2) continue
        const [a, b] = p.pts
        const k = inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
        expect(inside(a)).toBe(k)
        expect(inside(b)).toBe(k)
        const pl = placed.find((q) => {
          const c = src.cutting.find((x) => x.pieceId === q.id)!.outline[0]
          const at = turn(c, q.angle)
          return Math.hypot(at.x + q.dx - outlines[k].pts[0].x, at.y + q.dy - outlines[k].pts[0].y) < 1e-9
        })!
        const got = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
        const off = ((((got - angle - pl.angle) % 180) + 270) % 180) - 90
        expect(Math.abs(off)).toBeLessThan(1e-3)
        arrows++
      }
    })
    expect(arrows).toBeGreaterThan(packed.placements.length * 0.95)
  })
})

describe('print shop sizes', () => {
  const pattern = patternDrawing(realSource(mountainLake), opts)

  it('prints a 6 × 4 ft pattern whole on one page at true size', async () => {
    const pg = oneSheetPage(pattern, 'Lake')
    expect([pg.width, pg.height]).toEqual([73.5, 50.7])
    expect(testSquares(pg)).toHaveLength(1)
    // the panel's edge is all there, 72 × 48 in
    const edge = bbox(pg.prims.filter((p): p is PolyPrim => p.kind === 'poly' && p.width === 0.1).flatMap((p) => p.pts))
    expect(edge.maxX - edge.minX).toBeCloseTo(72, 9)
    expect(edge.maxY - edge.minY).toBeCloseTo(48, 9)
    const out = (await makePdf([pg])).output()
    const media = /\/MediaBox \[([^\]]+)\]/.exec(out)![1].trim().split(/\s+/).map(Number)
    expect(media[2]).toBeCloseTo(73.5 * 72, 1)
    expect(media[3]).toBeCloseTo(50.7 * 72, 1)
  })

  it('refuses a page longer than a PDF allows', async () => {
    const long: Drawing = { width: 199, height: 20, prims: [] }
    expect(fitsOneSheet(pattern)).toBe(true)
    expect(fitsOneSheet(long)).toBe(false)
    expect(() => oneSheetPage(long, 'Long')).toThrow(/200 in/)
    await expect(makePdf([{ width: 201, height: 20, prims: [], title: '' }])).rejects.toThrow(/200 in/)
  })

  it('cuts the pattern into strips as wide as the roll, with marks both strips share', () => {
    const count = { 24: 3, 36: 2, 42: 2 } as Record<number, number>
    for (const roll of ROLL_WIDTHS) {
      const strips = stripPages(pattern, roll, 'Lake', 1)
      expect(strips).toHaveLength(count[roll])
      let total = 0
      strips.forEach((s, i) => {
        expect([s.width, s.height]).toContain(roll)
        expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(MAX_PDF_SIDE)
        expect(testSquares(s)).toHaveLength(1)
        expect(s.title).toBe(`Lake strip ${i + 1}`)
        // every strip is the whole length of the pattern one way
        const e = bbox(s.prims.filter((p): p is PolyPrim => p.kind === 'poly' && p.width === 0.1).flatMap((p) => p.pts))
        const along = s.height === roll ? e.maxX - e.minX : e.maxY - e.minY
        expect(along).toBeCloseTo(s.height === roll ? 72 : 48, 6)
        total += s.height === roll ? e.maxY - e.minY : e.maxX - e.minX
        expect(s.prims.filter((p) => p.kind === 'circle' && p.width === 0.008).length).toBeGreaterThan(10)
      })
      // together they cover the other way, repeating only the overlaps
      expect(total).toBeCloseTo((strips[0].height === roll ? 48 : 72) + (strips.length - 1), 6)
    }
  })

  it('cuts strips longer than a PDF page into lengths, and prints a small panel in one', () => {
    const sheet = (width: number, height: number): Drawing => ({ width, height, prims: [{ kind: 'poly', pts: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], closed: true, stroke: '#000000', width: 0.01 }] })
    const long = sheet(300, 60)
    for (const roll of [11, 36, 72]) for (const s of stripPages(long, roll, 'Long')) expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(MAX_PDF_SIDE)
    expect(stripPages(sheet(9, 7), 24, 'Small')).toHaveLength(1)
  })
})
