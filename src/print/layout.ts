/**
 * Print layout: turns a design into full-size drawings (in inches), then
 * tiles them over paper pages with overlap bands, alignment marks and a
 * 1 in test square on every page. Everything here is pure and unit-tested;
 * render.ts turns pages into SVG or PDF.
 */
import { flattenLine } from '../geometry/bezier'
import { tapeFirst } from '../geometry/copper'
import type { PlacedShape } from '../geometry/fittings'
import { flattenLoops } from '../geometry/loops'
import { bbox, pointInPolygon, type Poly } from '../geometry/polygon'
import { labelPoint, type Piece } from '../geometry/regions'
import type { CuttingPiece } from '../geometry/seams'
import type { CopperLine, GlassSheet, LeadLine, PieceAssignment } from '../model/types'
import { grainAngleOf } from '../model/glass'
import { nest, type NestPiece, type SheetInstance } from '../geometry/nesting'
import type { Pt } from '../model/types'

// ---------------------------------------------------------------------------
// primitives (all lengths in inches)

export type PolyPrim = { kind: 'poly'; pts: Pt[]; closed: boolean; stroke?: string; width?: number; fill?: string; dash?: number[] }
export type TextPrim = { kind: 'text'; x: number; y: number; size: number; text: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; color?: string }
export type CirclePrim = { kind: 'circle'; x: number; y: number; r: number; stroke?: string; width?: number; fill?: string }
export type Prim = PolyPrim | TextPrim | CirclePrim

export type Drawing = { width: number; height: number; prims: Prim[] }

// ---------------------------------------------------------------------------
// paper

export type Paper = { id: string; label: string; width: number; height: number }
export const PAPERS: Paper[] = [
  { id: 'letter', label: 'Letter 8½ × 11', width: 8.5, height: 11 },
  { id: 'legal', label: 'Legal 8½ × 14', width: 8.5, height: 14 },
  { id: 'tabloid', label: 'Tabloid 11 × 17', width: 11, height: 17 },
  { id: 'a4', label: 'A4 8.27 × 11.69', width: 8.27, height: 11.69 },
]

export type PageSpec = {
  width: number
  height: number
  /** blank border the printer may not reach */
  margin: number
  /** how far neighbouring pages repeat each other's content */
  overlap: number
  /** strip at the bottom of each page for the label and the 1 in test square */
  footer: number
}

export const defaultPageSpec = (paper: Paper = PAPERS[0]): PageSpec => ({ width: paper.width, height: paper.height, margin: 0.5, overlap: 0.5, footer: 1.2 })

/** the window of content each page shows, in page coordinates */
export const contentBox = (s: PageSpec) => ({ x: s.margin, y: s.margin, w: s.width - 2 * s.margin, h: s.height - 2 * s.margin - s.footer })

export type Tile = { row: number; col: number; rows: number; cols: number; /** content coordinates of the window's top-left */ ox: number; oy: number; w: number; h: number; label: string }

const rowName = (r: number): string => (r < 26 ? String.fromCharCode(65 + r) : rowName(Math.floor(r / 26) - 1) + String.fromCharCode(65 + (r % 26)))

/** Cover a width × height drawing with page windows that overlap by spec.overlap. */
export function tilePages(width: number, height: number, spec: PageSpec): Tile[] {
  const box = contentBox(spec)
  if (box.w <= spec.overlap || box.h <= spec.overlap) throw new Error('Paper too small for the margins')
  const count = (len: number, win: number) => Math.max(1, Math.ceil((len - spec.overlap - 1e-9) / (win - spec.overlap)))
  const cols = count(width, box.w)
  const rows = count(height, box.h)
  // centre the drawing on the grid of pages so leftover paper is split evenly
  const spanW = cols * box.w - (cols - 1) * spec.overlap
  const spanH = rows * box.h - (rows - 1) * spec.overlap
  const x0 = -(spanW - width) / 2
  const y0 = -(spanH - height) / 2
  const out: Tile[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      out.push({ row: r, col: c, rows, cols, ox: x0 + c * (box.w - spec.overlap), oy: y0 + r * (box.h - spec.overlap), w: box.w, h: box.h, label: `${rowName(r)}${c + 1}` })
  return out
}

/** Positions (content coordinates) of the alignment crosshairs: the centre lines of every overlap band. */
export function alignmentMarks(tiles: Tile[], spec: PageSpec, width: number, height: number): Pt[] {
  if (!tiles.length) return []
  const { rows, cols } = tiles[0]
  const t0 = tiles[0]
  const xs: number[] = []
  const ys: number[] = []
  for (let c = 1; c < cols; c++) xs.push(t0.ox + c * (t0.w - spec.overlap) + spec.overlap / 2)
  for (let r = 1; r < rows; r++) ys.push(t0.oy + r * (t0.h - spec.overlap) + spec.overlap / 2)
  // along each band, marks every ~3 in (and where bands cross)
  const along = (start: number, end: number) => {
    const n = Math.max(2, Math.ceil((end - start) / 3) + 1)
    return Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1))
  }
  const pts: Pt[] = []
  const yRange = along(Math.max(t0.oy, 0) + 0.4, Math.min(t0.oy + rows * (t0.h - spec.overlap) + spec.overlap, height) - 0.4)
  const xRange = along(Math.max(t0.ox, 0) + 0.4, Math.min(t0.ox + cols * (t0.w - spec.overlap) + spec.overlap, width) - 0.4)
  for (const x of xs) for (const y of [...yRange, ...ys]) pts.push({ x, y })
  for (const y of ys) for (const x of xRange) pts.push({ x, y })
  const seen = new Set<string>()
  return pts.filter((p) => {
    const k = `${p.x.toFixed(4)},${p.y.toFixed(4)}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

// ---------------------------------------------------------------------------
// clipping

type Box = { x0: number; y0: number; x1: number; y1: number }

/** Liang–Barsky: clip one segment to a box; null if outside. */
export function clipSegment(a: Pt, b: Pt, box: Box): [Pt, Pt] | null {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const tests: [number, number][] = [
    [-dx, a.x - box.x0],
    [dx, box.x1 - a.x],
    [-dy, a.y - box.y0],
    [dy, box.y1 - a.y],
  ]
  for (const [p, q] of tests) {
    if (Math.abs(p) < 1e-15) {
      if (q < 0) return null
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return null
      if (t > t0) t0 = t
    } else {
      if (t < t0) return null
      if (t < t1) t1 = t
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ]
}

/** Clip an open or closed polyline's outline to a box, giving open runs. */
export function clipPolyline(pts: Pt[], closed: boolean, box: Box): Pt[][] {
  const runs: Pt[][] = []
  let cur: Pt[] | null = null
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const seg = clipSegment(a, b, box)
    if (!seg) {
      cur = null
      continue
    }
    const [p, q] = seg
    if (cur && Math.hypot(cur[cur.length - 1].x - p.x, cur[cur.length - 1].y - p.y) < 1e-9) cur.push(q)
    else {
      cur = [p, q]
      runs.push(cur)
    }
  }
  // a closed outline that started mid-run: join the last run onto the first
  if (closed && runs.length > 1) {
    const first = runs[0]
    const last = runs[runs.length - 1]
    if (Math.hypot(last[last.length - 1].x - first[0].x, last[last.length - 1].y - first[0].y) < 1e-9) {
      runs[0] = [...last, ...first.slice(1)]
      runs.pop()
    }
  }
  return runs
}

/** Sutherland–Hodgman: clip a filled polygon to a box. */
export function clipPolygon(pts: Pt[], box: Box): Pt[] {
  let out = pts
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p.x >= box.x0, (a, b) => ({ x: box.x0, y: a.y + ((b.y - a.y) * (box.x0 - a.x)) / (b.x - a.x) })],
    [(p) => p.x <= box.x1, (a, b) => ({ x: box.x1, y: a.y + ((b.y - a.y) * (box.x1 - a.x)) / (b.x - a.x) })],
    [(p) => p.y >= box.y0, (a, b) => ({ x: a.x + ((b.x - a.x) * (box.y0 - a.y)) / (b.y - a.y), y: box.y0 })],
    [(p) => p.y <= box.y1, (a, b) => ({ x: a.x + ((b.x - a.x) * (box.y1 - a.y)) / (b.y - a.y), y: box.y1 })],
  ]
  for (const [inside, cut] of edges) {
    if (!out.length) break
    const next: Pt[] = []
    for (let i = 0; i < out.length; i++) {
      const a = out[i]
      const b = out[(i + 1) % out.length]
      const ia = inside(a)
      const ib = inside(b)
      if (ia) next.push(a)
      if (ia !== ib) next.push(cut(a, b))
    }
    out = next
  }
  return out
}

// ---------------------------------------------------------------------------
// drawings

export type PrintSource = {
  width: number
  height: number
  /** the panel's outline when it isn't a plain rectangle */
  outline?: LeadLine[]
  lines: LeadLine[]
  /** wire and tape on top of the glass, drawn at full size */
  copper?: CopperLine[]
  /** hinges, rings and other hardware, in place */
  fittings?: PlacedShape[]
  pieces: Piece[]
  cutting: CuttingPiece[]
  assigned: Map<string, PieceAssignment>
  library: GlassSheet[]
  /** visual width of the lead / foil line on the pattern */
  leadWidth: number
  /** 3D objects: letters on the edges that solder together but are apart in the layout */
  seamTags?: { label: string; at: Pt }[]
}

export type DrawOptions = { tint: boolean; glassNames: boolean; grain: boolean }

const INK = '#000000'
/** Copper: a mid tone, so it reads as something else than lead on a black and white print too. */
const COPPER = '#c4753f'

function arrow(at: Pt, angleDeg: number, len: number, width: number): Prim[] {
  const a = (angleDeg * Math.PI) / 180
  const d = { x: Math.cos(a), y: Math.sin(a) }
  const n = { x: -d.y, y: d.x }
  const p0 = { x: at.x - (d.x * len) / 2, y: at.y - (d.y * len) / 2 }
  const p1 = { x: at.x + (d.x * len) / 2, y: at.y + (d.y * len) / 2 }
  const h = len * 0.22
  const head = (tip: Pt, dir: number) => [
    { x: tip.x - dir * d.x * h + n.x * h * 0.6, y: tip.y - dir * d.y * h + n.y * h * 0.6 },
    tip,
    { x: tip.x - dir * d.x * h - n.x * h * 0.6, y: tip.y - dir * d.y * h - n.y * h * 0.6 },
  ]
  return [
    { kind: 'poly', pts: [p0, p1], closed: false, stroke: INK, width },
    { kind: 'poly', pts: head(p1, 1), closed: false, stroke: INK, width },
    { kind: 'poly', pts: head(p0, -1), closed: false, stroke: INK, width },
  ]
}

const lighten = (hex: string, t: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#eeeeee'
  const v = parseInt(m[1], 16)
  const c = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.round(x + (255 - x) * t))
  return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** Full-size pattern: lead lines at their real width, numbers and glass names. */
export function patternDrawing(src: PrintSource, o: DrawOptions): Drawing {
  const lib = new Map(src.library.map((g) => [g.id, g]))
  const prims: Prim[] = []
  if (o.tint)
    for (const p of src.pieces) {
      const g = lib.get(src.assigned.get(p.id)?.glassId ?? '')
      if (g) prims.push({ kind: 'poly', pts: p.outer, closed: true, fill: lighten(g.color, 0.55) })
    }
  // lead/foil lines at true width, panel border included
  const w = Math.max(0.02, src.leadWidth)
  for (const l of src.lines) prims.push({ kind: 'poly', pts: flattenLine(l, 0.005), closed: false, stroke: INK, width: w })
  // one outline, or one for each part of a 3D object laid out in several
  const outlines = src.outline?.length
    ? flattenLoops(src.outline, 0.005)
    : [
        [
          { x: 0, y: 0 },
          { x: src.width, y: 0 },
          { x: src.width, y: src.height },
          { x: 0, y: src.height },
        ],
      ]
  for (const pts of outlines) prims.push({ kind: 'poly', pts, closed: true, stroke: INK, width: w })
  for (const c of tapeFirst(src.copper ?? [])) prims.push({ kind: 'poly', pts: flattenLine(c, 0.005), closed: false, stroke: COPPER, width: Math.max(0.02, c.width) })
  for (const s of src.fittings ?? []) {
    if (s.fill === 'light' && s.of.kind !== 'hinge' && s.of.kind !== 'clasp') continue // just a shine
    prims.push(s.wire ? { kind: 'poly', pts: s.pts, closed: s.closed, stroke: COPPER, width: Math.max(0.02, s.wire) } : { kind: 'poly', pts: s.pts, closed: s.closed, stroke: COPPER, width: 0.015, fill: '#faefe4' })
  }
  for (const p of src.pieces) prims.push(...pieceLabels(p.outer, p.holes, p.number, lib.get(src.assigned.get(p.id)?.glassId ?? ''), src.assigned.get(p.id), o, p.label))
  for (const t of src.seamTags ?? []) {
    prims.push({ kind: 'circle', x: t.at.x, y: t.at.y, r: 0.13, stroke: INK, width: 0.012, fill: '#ffffff' })
    prims.push({ kind: 'text', x: t.at.x, y: t.at.y + 0.05, size: t.label.length > 1 ? 0.1 : 0.14, text: t.label, anchor: 'middle', bold: true })
  }
  return { width: src.width, height: src.height, prims }
}

function pieceLabels(outer: Poly, holes: Poly[], number: number, g: GlassSheet | undefined, a: PieceAssignment | undefined, o: DrawOptions, at?: Pt): Prim[] {
  const bb = bbox(outer)
  const span = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY)
  const lp = at ?? labelPoint(outer, holes)
  const size = Math.max(0.12, Math.min(0.28, span / 3.2))
  const out: Prim[] = [{ kind: 'text', x: lp.x, y: lp.y + size * 0.35, size, text: String(number), anchor: 'middle', bold: true }]
  let y = lp.y + size * 0.35
  if (o.glassNames && g && span > 0.55) {
    y += size * 0.75
    out.push({ kind: 'text', x: lp.x, y, size: size * 0.48, text: g.name, anchor: 'middle', color: '#333333' })
  }
  if (o.grain && g && g.grain !== 'none' && span > 0.6) out.push(...arrow({ x: lp.x, y: lp.y - size * 1.1 }, grainAngleOf(a, g), Math.min(0.7, span * 0.45), 0.012))
  return out
}

/** A drawing with room for what sticks out past its edge, such as hanging rings. */
export function withOverhang(d: Drawing, fittings: PlacedShape[] = []): Drawing {
  const pts = fittings.flatMap((s) => s.pts)
  if (!pts.length) return d
  const room = 0.06
  const l = Math.max(0, room - Math.min(...pts.map((p) => p.x)))
  const t = Math.max(0, room - Math.min(...pts.map((p) => p.y)))
  const r = Math.max(0, Math.max(...pts.map((p) => p.x)) + room - d.width)
  const b = Math.max(0, Math.max(...pts.map((p) => p.y)) + room - d.height)
  if (!l && !t && !r && !b) return d
  return { width: d.width + l + r, height: d.height + t + b, prims: d.prims.map((p) => (p.kind === 'poly' ? { ...p, pts: p.pts.map((q) => ({ x: q.x + l, y: q.y + t })) } : { ...p, x: p.x + l, y: p.y + t })) }
}

export type TemplatePlacement = { pieceId: string; dx: number; dy: number; rotated: boolean }

/**
 * Cut-apart templates: each cutting piece (already shrunk for the seam)
 * packed onto pages so every piece is whole on one page where it can be.
 * Pieces keep their orientation (or turn 90°) so grain arrows stay true.
 */
export function templateDrawings(src: PrintSource, o: DrawOptions, spec: PageSpec): { pages: Drawing[]; oversize: Drawing[] } {
  const lib = new Map(src.library.map((g) => [g.id, g]))
  const box = contentBox(spec)
  const gap = 0.25
  type Item = { piece: Piece; cut: CuttingPiece; w: number; h: number; rot: boolean }
  const items: Item[] = []
  src.pieces.forEach((p, i) => {
    const c = src.cutting[i]
    if (!c || c.collapsed) return
    const bb = bbox(c.outline)
    let w = bb.maxX - bb.minX
    let h = bb.maxY - bb.minY
    let rot = false
    if ((w > box.w || h > box.h) && h <= box.w && w <= box.h) {
      ;[w, h] = [h, w]
      rot = true
    }
    items.push({ piece: p, cut: c, w, h, rot })
  })
  const pages: Drawing[] = []
  const oversize: Drawing[] = []
  const draw = (it: Item, dx: number, dy: number): Prim[] => {
    const bb = bbox(it.cut.outline)
    const tf = (p: Pt): Pt => (it.rot ? { x: dx + (bb.maxY - p.y), y: dy + (p.x - bb.minX) } : { x: dx + p.x - bb.minX, y: dy + p.y - bb.minY })
    const outer = it.cut.outline.map(tf)
    const holes = it.cut.holes.map((h) => h.map(tf))
    const a = src.assigned.get(it.piece.id)
    const g = lib.get(a?.glassId ?? '')
    const prims: Prim[] = []
    if (o.tint && g) prims.push({ kind: 'poly', pts: outer, closed: true, fill: lighten(g.color, 0.55) })
    prims.push({ kind: 'poly', pts: outer, closed: true, stroke: INK, width: 0.014 })
    for (const h of holes) prims.push({ kind: 'poly', pts: h, closed: true, stroke: INK, width: 0.014 })
    const aRot = a && g ? { ...a, grainAngle: grainAngleOf(a, g) + (it.rot ? 90 : 0) } : a
    prims.push(...pieceLabels(outer, holes, it.piece.number, g, aRot, { ...o, glassNames: true }))
    return prims
  }
  const fitting = items.filter((it) => it.w <= box.w + 1e-9 && it.h <= box.h + 1e-9)
  for (const it of items) if (!fitting.includes(it)) oversize.push({ width: it.w, height: it.h, prims: draw(it, 0, 0) })
  if (fitting.length) {
    // pack by real shape with the sheet nester: each page is a "sheet", no rotation, a gap to cut along
    const byId = new Map(fitting.map((it) => [it.piece.id, it]))
    const nestPieces: NestPiece[] = fitting.map((it) => {
      const bb = bbox(it.cut.outline)
      const outline = it.cut.outline.map((p) => (it.rot ? { x: bb.maxY - p.y, y: p.x - bb.minX } : { x: p.x - bb.minX, y: p.y - bb.minY }))
      return { pieceId: it.piece.id, number: it.piece.number, outline }
    })
    const sheets: SheetInstance[] = fitting.map((_, i) => ({ key: `page${i}`, glassId: 'page', family: 'page', index: i, width: box.w, height: box.h, grain: 'none', isScrap: false }))
    const res = nest(nestPieces, sheets, { cuttingRoom: gap, edgeTrim: 0, minScrap: 99, allowRotation: false })
    for (const lay of res.sheets) {
      const prims: Prim[] = []
      for (const pl of lay.placements) {
        const it = byId.get(pl.pieceId)!
        const np = nestPieces.find((n) => n.pieceId === pl.pieceId)!
        // placement is a pure translation (no rotation allowed)
        const dx = pl.polygon[0].x - np.outline[0].x
        const dy = pl.polygon[0].y - np.outline[0].y
        prims.push(...draw(it, dx, dy))
      }
      pages.push({ width: box.w, height: box.h, prims })
    }
    for (const np of [...res.unplaced, ...res.oversize]) {
      const it = byId.get(np.pieceId)!
      oversize.push({ width: it.w, height: it.h, prims: draw(it, 0, 0) })
    }
  }
  return { pages, oversize }
}

// ---------------------------------------------------------------------------
// pages

export type Page = { width: number; height: number; prims: Prim[]; title: string }

const testSquare = (x: number, y: number): Prim[] => [
  {
    kind: 'poly',
    pts: [
      { x, y },
      { x: x + 1, y },
      { x: x + 1, y: y + 1 },
      { x, y: y + 1 },
    ],
    closed: true,
    stroke: INK,
    width: 0.01,
  },
  { kind: 'text', x: x + 0.5, y: y + 0.56, size: 0.13, text: '1 in', anchor: 'middle', bold: true },
]

/** Place a drawing's prims through a page window, clipped to the content box. */
function windowPrims(d: Drawing, ox: number, oy: number, spec: PageSpec): Prim[] {
  const b = contentBox(spec)
  const clip: Box = { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }
  const tf = (p: Pt): Pt => ({ x: b.x + p.x - ox, y: b.y + p.y - oy })
  const out: Prim[] = []
  for (const pr of d.prims) {
    if (pr.kind === 'poly') {
      const pts = pr.pts.map(tf)
      if (pr.fill) {
        const c = clipPolygon(pts, clip)
        if (c.length >= 3) out.push({ ...pr, pts: c, stroke: undefined })
      }
      if (pr.stroke) for (const run of clipPolyline(pts, pr.closed, clip)) out.push({ ...pr, pts: run, closed: false, fill: undefined })
    } else if (pr.kind === 'text') {
      const p = tf(pr)
      if (p.x >= clip.x0 - 0.05 && p.x <= clip.x1 + 0.05 && p.y >= clip.y0 && p.y <= clip.y1) out.push({ ...pr, ...p })
    } else {
      const p = tf(pr)
      if (p.x + pr.r >= clip.x0 && p.x - pr.r <= clip.x1 && p.y + pr.r >= clip.y0 && p.y - pr.r <= clip.y1) out.push({ ...pr, ...p })
    }
  }
  return out
}

function footer(spec: PageSpec, title: string, sub: string): Prim[] {
  const y = spec.height - spec.margin - spec.footer
  return [
    ...testSquare(spec.margin, y + 0.12),
    { kind: 'text', x: spec.margin + 1.25, y: y + 0.4, size: 0.17, text: title, bold: true },
    { kind: 'text', x: spec.margin + 1.25, y: y + 0.66, size: 0.12, text: sub, color: '#333333' },
    { kind: 'text', x: spec.margin + 1.25, y: y + 0.9, size: 0.11, text: 'Print at 100% (actual size). The square should measure exactly 1 in.', color: '#555555' },
  ]
}

function crosshair(p: Pt): Prim[] {
  const r = 0.14
  return [
    { kind: 'circle', x: p.x, y: p.y, r: r * 0.6, stroke: INK, width: 0.008 },
    { kind: 'poly', pts: [{ x: p.x - r, y: p.y }, { x: p.x + r, y: p.y }], closed: false, stroke: INK, width: 0.008 },
    { kind: 'poly', pts: [{ x: p.x, y: p.y - r }, { x: p.x, y: p.y + r }], closed: false, stroke: INK, width: 0.008 },
  ]
}

/** Nothing to print here: an empty window outside every outline. (Empty but inside one big piece, the page is still needed to tape the rest to.) */
function isBlank(d: Drawing, t: Tile, spec: PageSpec): boolean {
  const c = { x: t.ox + t.w / 2, y: t.oy + t.h / 2 }
  return !windowPrims(d, t.ox, t.oy, spec).length && !d.prims.some((p) => p.kind === 'poly' && p.closed && pointInPolygon(c, p.pts))
}

/** Tile a full-size drawing over pages with overlap bands, crosshairs and labels. Blank pages round it are left out. */
export function tiledPages(d: Drawing, spec: PageSpec, name: string): Page[] {
  const tiles = tilePages(d.width, d.height, spec)
  const marks = alignmentMarks(tiles, spec, d.width, d.height)
  const b = contentBox(spec)
  const markDrawing: Drawing = { width: d.width, height: d.height, prims: marks.flatMap(crosshair) }
  return tiles.filter((t) => !isBlank(d, t, spec)).map((t) => {
    const prims: Prim[] = []
    // overlap bands: dotted lines where this page repeats its neighbours
    const band = (x0: number, y0: number, x1: number, y1: number) => prims.push({ kind: 'poly', pts: [{ x: x0, y: y0 }, { x: x1, y: y1 }], closed: false, stroke: '#888888', width: 0.006, dash: [0.04, 0.05] })
    if (t.col > 0) band(b.x + spec.overlap, b.y, b.x + spec.overlap, b.y + b.h)
    if (t.col < t.cols - 1) band(b.x + b.w - spec.overlap, b.y, b.x + b.w - spec.overlap, b.y + b.h)
    if (t.row > 0) band(b.x, b.y + spec.overlap, b.x + b.w, b.y + spec.overlap)
    if (t.row < t.rows - 1) band(b.x, b.y + b.h - spec.overlap, b.x + b.w, b.y + b.h - spec.overlap)
    prims.push(...windowPrims(d, t.ox, t.oy, spec))
    prims.push(...windowPrims(markDrawing, t.ox, t.oy, spec))
    const many = tiles.length > 1
    prims.push(
      ...footer(
        spec,
        many ? `${name} · page ${t.label}` : name,
        many ? `Row ${t.label.replace(/\d+$/, '')} of ${rowName(t.rows - 1)}, column ${t.col + 1} of ${t.cols}. Overlap ${spec.overlap} in: line up the crosshairs, then tape.` : 'Full size on one page.',
      ),
    )
    return { width: spec.width, height: spec.height, prims, title: many ? `${name} ${t.label}` : name }
  })
}

/** Template pages (already packed to the content box). Oversized pieces are tiled on their own. */
export function templatePages(src: PrintSource, o: DrawOptions, spec: PageSpec): Page[] {
  const { pages, oversize } = templateDrawings(src, o, spec)
  const out: Page[] = pages.map((d, i) => ({
    width: spec.width,
    height: spec.height,
    prims: [...windowPrims(d, 0, 0, spec), ...footer(spec, `Cutting templates ${i + 1} of ${pages.length}`, 'Cut on the line: seam allowance is already taken off.')],
    title: `Templates ${i + 1}`,
  }))
  oversize.forEach((d, i) => out.push(...tiledPages(d, spec, `Large template ${i + 1}`)))
  return out
}

export type AssemblyInfo = {
  name: string
  panels: number
  joints: number
  jointLength: number
  /** `jig`: which of your jigs holds it, if you've said which you have */
  angles: { angle: number; count: number; jig?: string }[]
  seams: { label: string; a: string; b: string; length: number; angle: number | null }[]
}

/** A sheet for the bench: the angles to prop panels at, and which lettered edges join. */
export function assemblyPages(info: AssemblyInfo, spec: PageSpec, fmt: (inches: number) => string): Page[] {
  const b = contentBox(spec)
  const pages: Page[] = []
  let prims: Prim[] = []
  let y = b.y
  const line = 0.24
  const flush = () => {
    pages.push({ width: spec.width, height: spec.height, prims, title: `Assembly ${pages.length + 1}` })
    prims = []
    y = b.y
  }
  const text = (x: number, t: string, size = 0.13, bold = false, color?: string) => prims.push({ kind: 'text', x, y, size, text: t, bold, color })
  const next = (h = line) => {
    y += h
    if (y > b.y + b.h - line) flush()
  }
  y += 0.3
  text(b.x, `${info.name}: putting it together`, 0.22, true)
  next(0.4)
  text(b.x, `${info.panels} panels · ${info.joints} joints · ${fmt(info.jointLength)} of corner seam to solder`, 0.13, false, '#333333')
  next(0.45)
  text(b.x, 'Panels meet at', 0.15, true)
  text(b.x + 2.4, 'Joints', 0.15, true)
  if (info.angles.some((g) => g.jig)) text(b.x + 3.6, 'Jig', 0.15, true)
  next()
  for (const g of info.angles) {
    text(b.x, `${g.angle}°`)
    text(b.x + 2.4, String(g.count))
    if (g.jig) text(b.x + 3.6, g.jig)
    next()
  }
  text(b.x, 'Measured inside the object. Prop panels at this angle while you tack-solder.', 0.11, false, '#555555')
  next(0.45)
  if (info.seams.length) {
    text(b.x, 'Edges that join (apart on the pattern, same letter twice)', 0.15, true)
    next()
    for (const s of info.seams) {
      prims.push({ kind: 'circle', x: b.x + 0.12, y: y - 0.045, r: 0.11, stroke: INK, width: 0.01 })
      prims.push({ kind: 'text', x: b.x + 0.12, y: y, size: s.label.length > 1 ? 0.09 : 0.12, text: s.label, anchor: 'middle', bold: true })
      text(b.x + 0.4, `${s.a}  joins  ${s.b}`)
      text(b.x + b.w - 0.1, `${fmt(s.length)}${s.angle !== null ? ` · ${s.angle}°` : ''}`)
      prims[prims.length - 1] = { ...(prims[prims.length - 1] as TextPrim), anchor: 'end' }
      next()
    }
  }
  if (prims.length) flush()
  return pages.map((p, i) => ({ ...p, prims: [...p.prims, ...footer(spec, pages.length > 1 ? `Assembly ${i + 1} of ${pages.length}` : 'Assembly', info.name)] }))
}
