/**
 * Print layout: turns a design into full-size drawings (in inches), then
 * tiles them over paper pages with overlap bands, alignment marks and a
 * 1 in test square on every page. Everything here is pure and unit-tested;
 * render.ts turns pages into SVG or PDF.
 */
import { placeTags, type LabelBox, type SeamTag } from '../geometry/assembly'
import { flattenLoops } from '../geometry/loops'
import { flattenLine } from '../geometry/bezier'
import { bbox, distToPolyBoundary, minAreaRect, pointInPolygon, pointInShape, rotatedSize, type Poly } from '../geometry/polygon'
import { tapeFirst } from '../geometry/copper'
import type { PlacedShape } from '../geometry/fittings'
import { paintOn, strokePoints } from '../geometry/paint'
import { labelPoint, type Piece } from '../geometry/regions'
import { widerBand, type CuttingPiece, type SeamPlan } from '../geometry/seams'
import { fmtIn } from '../model/units'
import type { CopperLine, GlassSheet, LeadLine, PaintStroke, PieceAssignment } from '../model/types'
import { grainAngleOf } from '../model/glass'
import { finish, packSteps, turn, type PackPlacement, type PackRoom } from './pack'
import type { Pt } from '../model/types'

// ---------------------------------------------------------------------------
// primitives (all lengths in inches)

export type PolyPrim = { kind: 'poly'; pts: Pt[]; closed: boolean; stroke?: string; width?: number; fill?: string; dash?: number[] }
export type TextPrim = { kind: 'text'; x: number; y: number; size: number; text: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; color?: string; /** degrees clockwise about (x, y) */ angle?: number }
export type CirclePrim = { kind: 'circle'; x: number; y: number; r: number; stroke?: string; width?: number; fill?: string }
export type Prim = PolyPrim | TextPrim | CirclePrim

export type Drawing = { width: number; height: number; prims: Prim[]; /** something to say in the footer */ note?: string }

// ---------------------------------------------------------------------------
// paper

export type Paper = { id: string; label: string; width: number; height: number }
export const PAPERS: Paper[] = [
  { id: 'letter', label: 'Letter 8½ × 11', width: 8.5, height: 11 },
  { id: 'legal', label: 'Legal 8½ × 14', width: 8.5, height: 14 },
  { id: 'tabloid', label: 'Tabloid 11 × 17', width: 11, height: 17 },
  { id: 'a4', label: 'A4 8.27 × 11.69', width: 8.27, height: 11.69 },
  { id: 'a3', label: 'A3 11.69 × 16.54', width: 11.69, height: 16.54 },
]

/** Common widths of the paper rolls at a print shop. */
export const ROLL_WIDTHS = [24, 36, 42]
/** A PDF page can't be longer than this on a side (14400 pt). */
export const MAX_PDF_SIDE = 200
/** Template pages cut from a roll stop here, so they can still be handled. */
const ROLL_LENGTH = 96

export type PageSpec = {
  width: number
  height: number
  /** blank border the printer may not reach */
  margin: number
  /** how far neighbouring pages repeat each other's content */
  overlap: number
  /** strip at the bottom of each page for the label and the 1 in test square */
  footer: number
  /** template pages: a slim footer with the test square tucked in a corner, leaving more room for templates */
  compact?: boolean
  /** template pages: the paper comes off a roll, so each page ends where its templates do */
  roll?: boolean
}

export const defaultPageSpec = (paper: Paper = PAPERS[0]): PageSpec => ({ width: paper.width, height: paper.height, margin: 0.5, overlap: 0.5, footer: 1.2 })

/** Room for as many templates as possible on a sheet of paper. */
export const templatePageSpec = (paper: Paper = PAPERS[0]): PageSpec => ({ ...defaultPageSpec(paper), compact: true })
/** Templates on a roll: as wide as the paper, as long as they need. */
export const rollTemplateSpec = (rollWidth: number): PageSpec => ({ ...defaultPageSpec(), width: rollWidth, height: ROLL_LENGTH, roll: true })

const COMPACT_FOOTER = 0.3

/** the window of content each page shows, in page coordinates */
export const contentBox = (s: PageSpec) => ({ x: s.margin, y: s.margin, w: s.width - 2 * s.margin, h: s.height - 2 * s.margin - (s.compact ? COMPACT_FOOTER : s.footer) })

/** The content box as somewhere to pack templates, keeping clear of the corner the test square is in. */
const packingRoom = (s: PageSpec): PackRoom => {
  const { w, h } = contentBox(s)
  const top = h + COMPACT_FOOTER - 1.1
  return { w, h, blocked: s.compact ? [{ x: 0, y: top, w: 1.1, h: h - top }] : [] }
}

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
  /** pieces in wider tape, whose side of each line is thicker */
  wider?: SeamPlan['wider']
  /** pieces to wrap in the second tape, said on the templates */
  smallTape?: { width: number; edge?: string; ids: Set<string> }
  /** 3D objects: letters on the edges that solder together but are apart in the layout */
  seamTags?: SeamTag[]
  /** where hangers are soldered on a flat panel */
  hangers?: Pt[]
  /** painted details, drawn on the pattern and on the templates they cross */
  paint?: PaintStroke[]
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

/** Painted details are grey, so nobody takes them for lead. */
const PAINT = '#8a8a8a'
const paintPrims = (pts: Pt[], width: number): Prim[] =>
  pts.length === 1 ? [{ kind: 'circle', x: pts[0].x, y: pts[0].y, r: width / 2, fill: PAINT }] : [{ kind: 'poly', pts, closed: false, stroke: PAINT, width }]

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
  // an object that unfolds into separate groups has an outline round each
  const edges = src.outline?.length
    ? flattenLoops(src.outline, 0.005)
    : [[{ x: 0, y: 0 }, { x: src.width, y: 0 }, { x: src.width, y: src.height }, { x: 0, y: src.height }]]
  for (const pts of edges) prims.push({ kind: 'poly', pts, closed: true, stroke: INK, width: w })
  const wider = src.wider
  if (wider)
    for (const p of src.pieces)
      if (wider.ids.has(p.id)) for (const ring of widerBand(p, wider.width)) prims.push({ kind: 'poly', pts: ring, closed: true, stroke: INK, width: wider.width / 2 })
  for (const c of tapeFirst(src.copper ?? [])) prims.push({ kind: 'poly', pts: flattenLine(c, 0.005), closed: false, stroke: COPPER, width: Math.max(0.02, c.width) })
  for (const s of src.fittings ?? []) {
    if (s.fill === 'light' && s.of.kind !== 'hinge' && s.of.kind !== 'clasp') continue // just a shine
    prims.push(s.wire ? { kind: 'poly', pts: s.pts, closed: s.closed, stroke: COPPER, width: Math.max(0.02, s.wire) } : { kind: 'poly', pts: s.pts, closed: s.closed, stroke: COPPER, width: 0.015, fill: '#faefe4' })
  }
  const labels = src.pieces.flatMap((p) => pieceLabels(p.outer, p.holes, p.number, lib.get(src.assigned.get(p.id)?.glassId ?? ''), src.assigned.get(p.id), o, p.label))
  prims.push(...labels)
  prims.push(...(src.paint ?? []).flatMap((s) => paintPrims(strokePoints(s), s.width)))
  for (const t of placeTags(src.seamTags ?? [], labels.map(labelBox), () => 0.27, 0.27)) {
    const k = t.scale
    prims.push({ kind: 'circle', x: t.at.x, y: t.at.y, r: 0.13 * k, stroke: INK, width: 0.012, fill: '#ffffff' })
    prims.push({ kind: 'text', x: t.at.x, y: t.at.y + 0.05 * k, size: (t.label.length > 1 ? 0.1 : 0.14) * k, text: t.label, anchor: 'middle', bold: true })
  }
  for (const h of src.hangers ?? []) {
    prims.push({ kind: 'poly', pts: [{ x: h.x, y: h.y }, { x: h.x - 0.09, y: h.y + 0.2 }, { x: h.x + 0.09, y: h.y + 0.2 }], closed: true, fill: INK })
    prims.push({ kind: 'text', x: h.x, y: h.y + 0.33, size: 0.1, text: 'hanger', anchor: 'middle' })
  }
  return { width: src.width, height: src.height, prims }
}

/** Roughly the room a label takes up. The number matters most. */
function labelBox(p: Prim): LabelBox {
  if (p.kind === 'text') return { x: p.x, y: p.y - p.size * 0.36, w: p.text.length * p.size * (p.bold ? 0.58 : 0.5), h: p.size * 0.8, weight: p.bold ? 20 : 1 }
  const b = bbox(p.kind === 'poly' ? p.pts : [{ x: p.x - p.r, y: p.y - p.r }, { x: p.x + p.r, y: p.y + p.r }])
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, w: b.maxX - b.minX, h: b.maxY - b.minY }
}

function pieceLabels(outer: Poly, holes: Poly[], number: number, g: GlassSheet | undefined, a: PieceAssignment | undefined, o: DrawOptions, at?: Pt): Prim[] {
  const bb = bbox(outer)
  const span = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY)
  const lp = at ?? labelPoint(outer, holes)
  const size = Math.max(0.12, Math.min(0.28, span / 3.2))
  const out: Prim[] = [{ kind: 'text', x: lp.x, y: lp.y + size * 0.35, size, text: String(number), anchor: 'middle', bold: true }]
  let y = lp.y + size * 0.35
  const name = a?.ready?.name ?? g?.name
  if (o.glassNames && name && span > 0.55) {
    y += size * 0.75
    out.push({ kind: 'text', x: lp.x, y, size: size * 0.48, text: name, anchor: 'middle', color: '#333333' })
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

/** Rough width of Helvetica text, a little on the wide side. */
export function textWidth(text: string, size: number): number {
  let w = 0
  for (const c of text) w += /[ijltfrI.,:;'|!()[\] ]/.test(c) ? 0.34 : /[mwMW@%]/.test(c) ? 0.92 : /[A-Z×]/.test(c) ? 0.72 : 0.57
  return w * size
}

/** Does an upright-in-its-own-frame box, turned by `angle` about `c`, sit inside the shape? */
function boxInside(c: Pt, angle: number, x0: number, y0: number, x1: number, y1: number, outer: Poly, holes: Poly[]): boolean {
  const at = (x: number, y: number) => {
    const p = turn({ x, y }, angle)
    return { x: c.x + p.x, y: c.y + p.y }
  }
  const corners = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
  if (corners.some((p) => !pointInShape(p, outer, holes))) return false
  const box: Box = { x0, y0, x1, y1 }
  for (const poly of [outer, ...holes]) {
    const local = poly.map((p) => turn({ x: p.x - c.x, y: p.y - c.y }, -angle))
    for (let i = 0; i < local.length; i++) if (clipSegment(local[i], local[(i + 1) % local.length], box)) return false
  }
  return true
}

/** A name in one line, or in two at the space nearest its middle. */
function nameLines(name: string): string[][] {
  let at = -1
  for (let i = 0; i < name.length; i++) if (name[i] === ' ' && (at < 0 || Math.abs(i - name.length / 2) < Math.abs(at - name.length / 2))) at = i
  return at < 0 ? [[name]] : [[name], [name.slice(0, at), name.slice(at + 1)]]
}

/**
 * Number, glass name and grain arrow, kept inside a template's cutting line.
 * The label shrinks, moves or lies along the piece until it fits; what still
 * doesn't fit is dropped, name first. Tells the caller what was left off.
 */
function templateLabels(outer: Poly, holes: Poly[], number: number, name: string | undefined, grain: number | undefined): { prims: Prim[]; named: boolean; grained: boolean } {
  const pole = labelPoint(outer, holes)
  const bb = bbox(outer)
  // where the label may go: the roomiest point first, then other roomy ones
  const spots: { p: Pt; d: number }[] = []
  for (let i = 1; i < 8; i++)
    for (let j = 1; j < 8; j++) {
      const p = { x: bb.minX + ((bb.maxX - bb.minX) * i) / 8, y: bb.minY + ((bb.maxY - bb.minY) * j) / 8 }
      if (pointInShape(p, outer, holes)) spots.push({ p, d: Math.min(...[outer, ...holes].map((q) => distToPolyBoundary(p, q))) })
    }
  const centres = [pole, ...spots.sort((a, b) => b.d - a.d).slice(0, 8).map((s) => s.p)]
  const r = minAreaRect(outer)
  // read along the piece, never upside down
  let slant = ((r.width >= r.height ? -r.angle : Math.PI / 2 - r.angle) * 180) / Math.PI
  slant = ((((slant + 90) % 180) + 180) % 180) - 90
  const looks = [[0, 1], [0, 0.85], [0, 0.7], [0, 0.6], [slant, 1], [slant, 0.85], [slant, 0.7], [slant, 0.6], [0, 0.5], [slant, 0.5], [0, 0.43], [slant, 0.43]]
  const levels = [
    { name, grain },
    { name: undefined, grain },
    { name, grain: undefined },
    { name: undefined, grain: undefined },
  ].filter((l, i, all) => all.findIndex((m) => m.name === l.name && m.grain === l.grain) === i)

  const text = String(number)
  for (const level of levels)
    for (const [angle, scale] of looks) {
      const numSize = 0.28 * scale
      const nameSize = Math.max(0.08, 0.135 * scale)
      const len = Math.max(0.24, 0.7 * scale)
      const rel = (((level.grain ?? 0) - angle) * Math.PI) / 180
      // room for the arrow with its heads, which are 0.264 of its length across
      const aw = (Math.abs(Math.cos(rel)) + Math.abs(Math.sin(rel)) * 0.27) * len + 0.04
      const ah = (Math.abs(Math.sin(rel)) + Math.abs(Math.cos(rel)) * 0.27) * len + 0.04
      type Word = { text: string; size: number; bold: boolean; x: number; y: number; w: number; h: number }
      const word = (t: string, size: number, bold: boolean): Word => ({ text: t, size, bold, x: 0, y: 0, w: textWidth(t, size) + 0.06, h: size * (bold ? 0.9 : 1.2) })
      for (const shape of ['stack', 'row'] as const)
        for (const lines of level.name ? nameLines(level.name) : [[]]) {
          if (shape === 'row' && lines.length !== 1) continue
          // the words, laid out about (0, 0): under one another, or side by side on a narrow piece
          const words = [word(text, numSize, true), ...lines.map((l) => word(l, nameSize, false))]
          const blockW = shape === 'row' ? words.reduce((t, w) => t + w.w, 0) : Math.max(...words.map((w) => w.w))
          const blockH = shape === 'row' ? Math.max(...words.map((w) => w.h)) : words.reduce((t, w) => t + w.h, 0)
          let at = shape === 'row' ? -blockW / 2 : -blockH / 2
          for (const w of words) {
            if (shape === 'row') w.x = at + w.w / 2
            else w.y = at + w.h / 2
            at += shape === 'row' ? w.w : w.h
          }
          // the arrow goes above the words, or beside them
          for (const beside of level.grain === undefined ? [false] : [false, true]) {
            const dx = level.grain !== undefined && beside ? aw / 2 : 0
            const dy = level.grain !== undefined && !beside ? ah / 2 : 0
            const arrowAt = beside ? { x: -blockW / 2, y: 0 } : { x: 0, y: -blockH / 2 }
            const boxes = words.map((w) => [w.x + dx - w.w / 2, w.y + dy - w.h / 2, w.x + dx + w.w / 2, w.y + dy + w.h / 2])
            if (level.grain !== undefined) boxes.push([arrowAt.x - aw / 2, arrowAt.y - ah / 2, arrowAt.x + aw / 2, arrowAt.y + ah / 2])
            const c = centres.find((q) => boxes.every(([x0, y0, x1, y1]) => boxInside(q, angle, x0, y0, x1, y1, outer, holes)))
            if (!c) continue
            const put = (x: number, y: number) => {
              const p = turn({ x, y }, angle)
              return { x: c.x + p.x, y: c.y + p.y }
            }
            const prims: Prim[] = words.map((w) => ({
              kind: 'text',
              ...put(w.x + dx, w.y + dy + w.size * 0.36),
              size: w.size,
              text: w.text,
              anchor: 'middle',
              ...(w.bold ? { bold: true } : { color: '#333333' }),
              ...(angle ? { angle } : {}),
            }))
            if (level.grain !== undefined) prims.push(...arrow(put(arrowAt.x, arrowAt.y), level.grain, len, 0.012))
            return { prims, named: level.name === name, grained: level.grain === grain }
          }
        }
    }
  // a sliver: the number alone, as big as before
  return { prims: [{ kind: 'text', x: pole.x, y: pole.y + 0.042, size: 0.12, text, anchor: 'middle', bold: true }], named: !name, grained: grain === undefined }
}

/** Where every template goes. Depends only on the pieces and the paper, so it can be kept while labels change. */
export type PackedTemplates = { placements: PackPlacement[]; pages: number; tooBig: string[] }

/** what a page's smallest templates had no room for */
type LeftOff = { names: string[]; arrows: number[]; taped: number[] }

/** clear paper between templates, to cut along */
const TEMPLATE_GAP = 0.21

/** Work out where every template goes, in small steps so the app stays responsive. */
export function packTemplates(cutting: CuttingPiece[], spec: PageSpec): Generator<void, PackedTemplates> {
  const items = cutting.filter((c) => c && !c.collapsed).map((c) => ({ id: c.pieceId, outline: c.outline }))
  // a long roll needs neither fine cells nor a second try: it is cut to length anyway
  return packSteps(items, packingRoom(spec), { gap: TEMPLATE_GAP, ...(spec.roll ? { cell: 1 / 8, tries: 1 } : {}) })
}

/**
 * Cut-apart templates: each cutting piece (already shrunk for the seam)
 * packed onto pages so every piece is whole on one page where it can be.
 * Pieces may be turned; their grain arrows turn with them.
 */
export function templateDrawings(src: PrintSource, o: DrawOptions, spec: PageSpec, packed: PackedTemplates = finish(packTemplates(src.cutting, spec))): { pages: Drawing[]; oversize: Drawing[] } {
  const lib = new Map(src.library.map((g) => [g.id, g]))
  const box = contentBox(spec)
  const numbers = new Map(src.pieces.map((p) => [p.id, p.number]))
  const cuts = new Map(src.cutting.map((c) => [c.pieceId, c]))
  const draw = (cut: CuttingPiece, angle: number, dx: number, dy: number, left: LeftOff): { prims: Prim[]; bottom: number } => {
    const tf = (p: Pt): Pt => {
      const q = turn(p, angle)
      return { x: q.x + dx, y: q.y + dy }
    }
    const outer = cut.outline.map(tf)
    const holes = cut.holes.map((h) => h.map(tf))
    const number = numbers.get(cut.pieceId) ?? cut.number
    const a = src.assigned.get(cut.pieceId)
    const g = lib.get(a?.glassId ?? '')
    const prims: Prim[] = []
    if (o.tint && g) prims.push({ kind: 'poly', pts: outer, closed: true, fill: lighten(g.color, 0.55) })
    prims.push({ kind: 'poly', pts: outer, closed: true, stroke: INK, width: 0.014 })
    for (const h of holes) prims.push({ kind: 'poly', pts: h, closed: true, stroke: INK, width: 0.014 })
    for (const s of paintOn(src.paint ?? [], cut.outline, cut.holes)) prims.push(...paintPrims(s.pts.map(tf), s.width))
    const labels = templateLabels(outer, holes, number, g?.name, o.grain && g && g.grain !== 'none' ? grainAngleOf(a, g) + angle : undefined)
    if (src.smallTape?.ids.has(cut.pieceId)) left.taped.push(number)
    if (!labels.named) left.names.push(`${number} ${g!.name}`)
    if (!labels.grained) left.arrows.push(number)
    prims.push(...labels.prims)
    return { prims, bottom: bbox(outer).maxY }
  }
  const noteOf = ({ names, arrows, taped }: LeftOff) => {
    const said = [taped.length && `Use ${fmtIn(src.smallTape!.width, 32)}${src.smallTape!.edge ? ` ${src.smallTape!.edge.toLowerCase()}` : ''} tape on ${taped.join(', ')}.`, names.length && `Too small for the glass name: ${names.join(', ')}.`, arrows.length && `Too small for the grain arrow: ${arrows.join(', ')}.`].filter(Boolean)
    return said.length ? { note: said.join(' ') } : {}
  }

  const pages: Drawing[] = []
  for (let i = 0; i < packed.pages; i++) {
    const left: LeftOff = { names: [], arrows: [], taped: [] }
    const drawn = packed.placements.filter((p) => p.page === i).map((p) => draw(cuts.get(p.id)!, p.angle, p.dx, p.dy, left))
    pages.push({ width: box.w, height: spec.roll ? Math.max(...drawn.map((d) => d.bottom)) : box.h, prims: drawn.flatMap((d) => d.prims), ...noteOf(left) })
  }
  const oversize = packed.tooBig.map((id): Drawing => {
    // turned whichever way needs the fewest pages taped together
    const cut = cuts.get(id)!
    const full = contentBox({ ...spec, compact: false })
    const need = (len: number, win: number) => Math.max(1, Math.ceil((len - spec.overlap - 1e-9) / (win - spec.overlap)))
    let best = { angle: 0, n: Infinity, w: 0, h: 0 }
    for (let angle = 0; angle < 180; angle += 5) {
      const { w, h } = rotatedSize(cut.outline, (angle * Math.PI) / 180)
      const n = need(w, full.w) * need(h, full.h)
      if (n < best.n) best = { angle, n, w, h }
    }
    const bb = bbox(cut.outline.map((p) => turn(p, best.angle)))
    return { width: best.w, height: best.h, prims: draw(cut, best.angle, -bb.minX, -bb.minY, { names: [], arrows: [], taped: [] }).prims }
  })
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

/** One slim footer for template pages: the test square in the corner, the words beside it. */
function compactFooter(spec: PageSpec, title: string, sub: string): Prim[] {
  const x = spec.margin + 1.12
  const y = spec.height - spec.margin
  return [
    ...testSquare(spec.margin, y - 1),
    { kind: 'text', x, y: y - 0.16, size: 0.12, text: title, bold: true },
    { kind: 'text', x: x + 2.1, y: y - 0.16, size: 0.1, text: 'Print at 100%: the square should measure exactly 1 in.', color: '#555555' },
    { kind: 'text', x, y: y - 0.02, size: Math.min(0.1, 0.1 * ((spec.width - spec.margin - x) / textWidth(sub, 0.1))), text: sub, color: '#333333' },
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
export function tiledPages(d: Drawing, spec: PageSpec, name: string, strips = false): Page[] {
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
    // strips in a single row or column are simply numbered
    const strip = strips && Math.min(t.rows, t.cols) === 1 ? t.row + t.col + 1 : 0
    const where = strip ? `Strip ${strip} of ${tiles.length}` : `Row ${t.label.replace(/\d+$/, '')} of ${rowName(t.rows - 1)}, column ${t.col + 1} of ${t.cols}`
    const label = strip ? `strip ${strip}` : t.label
    prims.push(
      ...footer(
        spec,
        many ? `${name} · ${strip ? label : `page ${label}`}` : name,
        many ? `${where}. Overlap ${spec.overlap} in: line up the crosshairs, then tape.` : 'Full size on one page.',
      ),
    )
    return { width: spec.width, height: spec.height, prims, title: many ? `${name} ${label}` : name }
  })
}

/** clear paper round a pattern printed large, so the edge line isn't clipped */
const BLEED = 0.25
/** narrower than this and the footer's words would run off the page */
const MIN_LARGE = 8.5

/** The size of the page a drawing needs to print whole. */
export function oneSheetSize(d: Drawing): { width: number; height: number } {
  const s = defaultPageSpec()
  return { width: Math.max(MIN_LARGE, d.width + 2 * (BLEED + s.margin)), height: d.height + 2 * (BLEED + s.margin) + s.footer }
}

/** Whether the whole drawing can be one PDF page. */
export function fitsOneSheet(d: Drawing): boolean {
  const { width, height } = oneSheetSize(d)
  return width <= MAX_PDF_SIDE && height <= MAX_PDF_SIDE
}

/** The whole drawing on one big page, at full size, for a print shop. */
export function oneSheetPage(d: Drawing, name: string): Page {
  if (!fitsOneSheet(d)) throw new Error(`Too big for one page: a PDF page can be at most ${MAX_PDF_SIDE} in on a side. Print it as strips instead.`)
  return tiledPages(d, { ...defaultPageSpec(), ...oneSheetSize(d) }, name)[0]
}

/**
 * The drawing as strips from a paper roll, full size, overlapping like the
 * taped pages. Strips run whichever way needs fewer, then less paper. One
 * longer than a PDF page allows is cut into lengths.
 */
export function stripPages(d: Drawing, rollWidth: number, name: string, overlap = 0.5): Page[] {
  const base = { ...defaultPageSpec(), overlap }
  const roll = Math.min(rollWidth, MAX_PDF_SIDE)
  const size = oneSheetSize(d)
  const across: PageSpec = { ...base, width: Math.min(size.width, MAX_PDF_SIDE), height: roll }
  const down: PageSpec = { ...base, width: roll, height: Math.min(size.height, MAX_PDF_SIDE) }
  const cost = (s: PageSpec) => ({ n: tilePages(d.width, d.height, s).length, length: s === across ? s.width : s.height })
  const a = cost(across)
  const b = cost(down)
  const spec = a.n < b.n || (a.n === b.n && a.length <= b.length) ? across : down
  return tiledPages(d, spec, name, true)
}

/** Template pages (already packed to the content box). Oversized pieces are tiled on their own. */
export function templatePages(src: PrintSource, o: DrawOptions, spec: PageSpec, packed?: PackedTemplates): Page[] {
  const { pages, oversize } = templateDrawings(src, o, spec, packed)
  const out: Page[] = pages.map((d, i) => {
    const s = spec.roll ? { ...spec, height: d.height + 2 * spec.margin + spec.footer } : spec
    const title = `Cutting templates ${i + 1} of ${pages.length}`
    const sub = d.note ?? 'Cut on the line: seam allowance is already taken off.'
    return {
      width: s.width,
      height: s.height,
      prims: [...windowPrims(d, 0, 0, s), ...(s.compact ? compactFooter(s, title, sub) : footer(s, title, sub))],
      title: `Templates ${i + 1}`,
    }
  })
  oversize.forEach((d, i) => out.push(...tiledPages(d, { ...spec, compact: false }, `Large template ${i + 1}`)))
  return out
}

export type AssemblyInfo = {
  name: string
  panels: number
  joints: number
  jointLength: number
  angles: { angle: number; count: number; /** a jig you don't have */ noJig?: string }[]
  seams: { label: string; a: string; b: string; length: number; angle: number | null; opens?: boolean }[]
  doors?: { name: string; face: string }[]
  hardware?: { name: string; detail: string; count: number }[]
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
  next()
  for (const g of info.angles) {
    text(b.x, `${g.angle}°`)
    text(b.x + 2.4, String(g.count))
    if (g.noJig) text(b.x + 3.2, g.noJig, 0.13, true)
    next()
  }
  text(b.x, 'Measured inside the object. Prop panels at this angle while you tack-solder.', 0.11, false, '#555555')
  next(0.45)
  if (info.doors?.length) {
    text(b.x, 'What opens', 0.15, true)
    next()
    for (const d of info.doors) {
      text(b.x, `${d.name}: ${d.face}`)
      next()
    }
    text(b.x, 'Don’t solder these to the rest: only the hinges hold them. Leave about 1/16" all round so they move.', 0.11, false, '#555555')
    next(0.45)
  }
  if (info.hardware?.length) {
    text(b.x, 'Hardware', 0.15, true)
    next()
    for (const h of info.hardware) {
      text(b.x, `${h.count} ×  ${h.name}: ${h.detail}`)
      next()
    }
    text(b.x, 'Solder hinges, loops and feet to the metal seams, never to foil on a loose edge alone.', 0.11, false, '#555555')
    next(0.45)
  }
  if (info.seams.length) {
    text(b.x, 'Edges that join (apart on the pattern, same letter twice)', 0.15, true)
    next()
    for (const s of info.seams) {
      prims.push({ kind: 'circle', x: b.x + 0.12, y: y - 0.045, r: 0.11, stroke: INK, width: 0.01 })
      prims.push({ kind: 'text', x: b.x + 0.12, y: y, size: s.label.length > 1 ? 0.09 : 0.12, text: s.label, anchor: 'middle', bold: true })
      text(b.x + 0.4, `${s.a}  ${s.opens ? 'closes on' : 'joins'}  ${s.b}`)
      text(b.x + b.w - 0.1, `${fmt(s.length)}${s.angle !== null ? ` · ${s.angle}°` : ''}`)
      prims[prims.length - 1] = { ...(prims[prims.length - 1] as TextPrim), anchor: 'end' }
      next()
    }
  }
  if (prims.length) flush()
  return pages.map((p, i) => ({ ...p, prims: [...p.prims, ...footer(spec, pages.length > 1 ? `Assembly ${i + 1} of ${pages.length}` : 'Assembly', info.name)] }))
}
