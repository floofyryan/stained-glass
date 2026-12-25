import type { GlassSheet, LayoutSettings, Pt } from '../model/types'
import { bbox, minAreaRect, type Poly } from './polygon'
import { rotate } from './vec'

/** One physical sheet (a library entry with quantity n gives n instances). */
export type SheetInstance = {
  key: string
  glassId: string
  /** the glass family this sheet belongs to (scraps point at their parent) */
  family: string
  index: number
  width: number
  height: number
  grain: GlassSheet['grain']
  isScrap: boolean
  virtual?: boolean
}

export type NestPiece = {
  pieceId: string
  number: number
  outline: Poly
  /** desired grain direction in panel coordinates (degrees); undefined = any */
  grainAngle?: number
}

export type Placement = {
  pieceId: string
  number: number
  sheetKey: string
  /** rotation applied to the outline, degrees */
  angle: number
  /** the outline as placed, in sheet coordinates (inches from the sheet's top-left) */
  polygon: Poly
}

export type Rect = { x: number; y: number; w: number; h: number }

export type SheetLayout = { sheet: SheetInstance; placements: Placement[]; scraps: Rect[]; usedArea: number }

export type NestResult = {
  sheets: SheetLayout[]
  /** pieces that did not fit on the sheets available */
  unplaced: NestPiece[]
  /** pieces that cannot fit even on an empty sheet of this glass */
  oversize: NestPiece[]
}

export type NestOptions = Pick<LayoutSettings, 'cuttingRoom' | 'edgeTrim' | 'minScrap' | 'allowRotation'> & { cell?: number }

// ---------------------------------------------------------------------------
// bit grids

class BitGrid {
  words: number
  data: Uint32Array
  cols: number
  rows: number
  constructor(cols: number, rows: number) {
    this.cols = cols
    this.rows = rows
    this.words = Math.max(1, Math.ceil(cols / 32))
    this.data = new Uint32Array(this.words * Math.max(rows, 0))
  }
  set(i: number, j: number) {
    this.data[j * this.words + (i >> 5)] |= 1 << (i & 31)
  }
  get(i: number, j: number) {
    return (this.data[j * this.words + (i >> 5)] & (1 << (i & 31))) !== 0
  }
}

type Mask = { angle: number; grid: BitGrid; local: Poly; w: number; h: number }

/** Cells (in a grid of size `cell`) touched by polygon `p` (already offset to positive coordinates). */
function rasterize(p: Poly, cols: number, rows: number, cell: number): BitGrid {
  const g = new BitGrid(cols, rows)
  const mark = (i: number, j: number) => {
    if (i >= 0 && j >= 0 && i < cols && j < rows) g.set(i, j)
  }
  // interior: cell centres inside (even-odd scanlines)
  for (let j = 0; j < rows; j++) {
    const y = (j + 0.5) * cell
    const xs: number[] = []
    for (let k = 0; k < p.length; k++) {
      const a = p[k]
      const b = p[(k + 1) % p.length]
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
    }
    xs.sort((u, v) => u - v)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.ceil(xs[k] / cell - 0.5)
      const i1 = Math.floor(xs[k + 1] / cell - 0.5)
      for (let i = i0; i <= i1; i++) mark(i, j)
    }
  }
  // boundary: every cell each edge passes through (grid traversal)
  for (let k = 0; k < p.length; k++) {
    const a = p[k]
    const b = p[(k + 1) % p.length]
    let i = Math.floor(a.x / cell)
    let j = Math.floor(a.y / cell)
    const iEnd = Math.floor(b.x / cell)
    const jEnd = Math.floor(b.y / cell)
    const dx = b.x - a.x
    const dy = b.y - a.y
    const stepI = dx > 0 ? 1 : -1
    const stepJ = dy > 0 ? 1 : -1
    const tDeltaX = dx !== 0 ? Math.abs(cell / dx) : Infinity
    const tDeltaY = dy !== 0 ? Math.abs(cell / dy) : Infinity
    let tMaxX = dx !== 0 ? ((dx > 0 ? (i + 1) * cell : i * cell) - a.x) / dx : Infinity
    let tMaxY = dy !== 0 ? ((dy > 0 ? (j + 1) * cell : j * cell) - a.y) / dy : Infinity
    mark(i, j)
    let n = Math.abs(iEnd - i) + Math.abs(jEnd - j)
    while (n-- > 0) {
      if (Math.abs(tMaxX - tMaxY) < 1e-12) {
        // passing exactly through a corner: touch the cells on both sides
        mark(i + stepI, j)
        mark(i, j + stepJ)
        i += stepI
        j += stepJ
        tMaxX += tDeltaX
        tMaxY += tDeltaY
        n--
      } else if (tMaxX < tMaxY) {
        i += stepI
        tMaxX += tDeltaX
      } else {
        j += stepJ
        tMaxY += tDeltaY
      }
      mark(i, j)
    }
    mark(iEnd, jEnd)
  }
  return g
}

/** Grow a cell set by distance r: a cell is set when any set cell lies within r of it. */
function dilate(src: BitGrid, r: number, cell: number): BitGrid {
  const R = Math.ceil(r / cell) + 1
  const offsets: [number, number][] = []
  for (let di = -R; di <= R; di++)
    for (let dj = -R; dj <= R; dj++) {
      const gx = Math.max(0, Math.abs(di) - 1) * cell
      const gy = Math.max(0, Math.abs(dj) - 1) * cell
      // strictly closer than r: pieces may sit exactly one cutting room apart
      if (gx * gx + gy * gy < r * r - 1e-12) offsets.push([di, dj])
    }
  const out = new BitGrid(src.cols, src.rows)
  for (let j = 0; j < src.rows; j++)
    for (let i = 0; i < src.cols; i++) {
      if (!src.get(i, j)) continue
      for (const [di, dj] of offsets) {
        const a = i + di
        const b = j + dj
        if (a >= 0 && b >= 0 && a < src.cols && b < src.rows) out.set(a, b)
      }
    }
  return out
}

function makeMask(outline: Poly, angleDeg: number, r: number, cell: number): Mask {
  const rot = outline.map((p) => rotate(p, (angleDeg * Math.PI) / 180))
  const bb = bbox(rot)
  const pad = r + cell
  // a hair smaller (1e-10 in) so edges lying exactly on grid lines don't claim the next cell
  const cx = (bb.minX + bb.maxX) / 2
  const cy = (bb.minY + bb.maxY) / 2
  const k = 1 - 1e-10 / Math.max(1e-6, bb.maxX - bb.minX, bb.maxY - bb.minY)
  const shrunk = rot.map((p) => ({ x: cx + (p.x - cx) * k - bb.minX + pad, y: cy + (p.y - cy) * k - bb.minY + pad }))
  const local = rot.map((p) => ({ x: p.x - bb.minX + pad, y: p.y - bb.minY + pad }))
  const w = Math.ceil((bb.maxX - bb.minX + 2 * pad) / cell)
  const h = Math.ceil((bb.maxY - bb.minY + 2 * pad) / cell)
  const base = rasterize(shrunk, w, h, cell)
  const grid = r > 0 ? dilate(base, r, cell) : base
  // trim empty border rows/cols so masks start at their first used cell
  let minI = w
  let minJ = h
  let maxI = -1
  let maxJ = -1
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (grid.get(i, j)) {
        if (i < minI) minI = i
        if (j < minJ) minJ = j
        if (i > maxI) maxI = i
        if (j > maxJ) maxJ = j
      }
  const tw = maxI - minI + 1
  const th = maxJ - minJ + 1
  const trimmed = new BitGrid(tw, th)
  for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) if (grid.get(i + minI, j + minJ)) trimmed.set(i, j)
  return { angle: angleDeg, grid: trimmed, local: local.map((p) => ({ x: p.x - minI * cell, y: p.y - minJ * cell })), w: tw, h: th }
}

function collides(sheet: BitGrid, m: Mask, gx: number, gy: number): boolean {
  const bo = gx & 31
  const wo = gx >> 5
  const sw = sheet.words
  const mw = m.grid.words
  for (let k = 0; k < m.h; k++) {
    const srow = (gy + k) * sw
    const mrow = k * mw
    for (let i = 0; i < mw; i++) {
      const word = m.grid.data[mrow + i]
      if (!word) continue
      const lo = (word << bo) >>> 0
      if (sheet.data[srow + wo + i] & lo) return true
      if (bo && wo + i + 1 < sw) {
        const hi = word >>> (32 - bo)
        if (sheet.data[srow + wo + i + 1] & hi) return true
      }
    }
  }
  return false
}

function stamp(sheet: BitGrid, m: Mask, gx: number, gy: number) {
  for (let j = 0; j < m.h; j++) for (let i = 0; i < m.w; i++) if (m.grid.get(i, j)) sheet.set(gx + i, gy + j)
}

function firstFit(sheet: BitGrid, m: Mask): { gx: number; gy: number } | null {
  if (m.w > sheet.cols || m.h > sheet.rows) return null
  for (let gy = 0; gy + m.h <= sheet.rows; gy++)
    for (let gx = 0; gx + m.w <= sheet.cols; gx++) if (!collides(sheet, m, gx, gy)) return { gx, gy }
  return null
}

// ---------------------------------------------------------------------------

export function orientations(piece: NestPiece, sheet: { grain: GlassSheet['grain'] }, allowRotation: boolean): number[] {
  const norm = (a: number) => ((a % 360) + 360) % 360
  if (sheet.grain !== 'none' && piece.grainAngle !== undefined) {
    const s = sheet.grain === 'horizontal' ? 0 : 90
    return [...new Set([norm(s - piece.grainAngle), norm(s - piece.grainAngle + 180)].map((a) => +a.toFixed(6)))]
  }
  if (!allowRotation) return [0]
  const r = minAreaRect(piece.outline)
  const base = (r.angle * 180) / Math.PI
  const list = [0, 90, 180, 270, base, base + 90, base + 180, base + 270, 45, 135, 225, 315].map((a) => +norm(a).toFixed(6))
  return [...new Set(list)]
}

/** Expand library entries into physical sheets, grouped by glass family. */
export function sheetInstances(library: GlassSheet[]): SheetInstance[] {
  const out: SheetInstance[] = []
  for (const g of library)
    for (let i = 0; i < g.quantity; i++)
      out.push({ key: `${g.id}#${i}`, glassId: g.id, family: g.parentId ?? g.id, index: i, width: g.width, height: g.height, grain: g.grain, isScrap: !!g.isScrap })
  return out
}

type Strategy = (p: NestPiece) => number

function polyArea(p: Poly) {
  let a = 0
  for (let i = 0; i < p.length; i++) a += p[i].x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * p[i].y
  return Math.abs(a / 2)
}
function longSide(p: Poly) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const q of p) {
    minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x)
    minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y)
  }
  return Math.max(maxX - minX, maxY - minY)
}
const STRATEGIES: Strategy[] = [
  (p) => polyArea(p.outline),
  (p) => longSide(p.outline),
  (p) => { const r = minAreaRect(p.outline); return r.width * r.height },
]

/**
 * Nest pieces onto sheets. Several piece orderings are tried and the best
 * outcome kept: fewest pieces left over, then fewest sheets, then the most
 * compact last sheet.
 */
export function nest(pieces: NestPiece[], sheets: SheetInstance[], o: NestOptions): NestResult {
  const masks = new Map<string, Mask>()
  let best: { res: NestResult; key: number[] } | null = null
  for (const strat of STRATEGIES) {
    const res = nestOnce(pieces, sheets, o, strat, masks)
    const last = res.sheets[res.sheets.length - 1]
    const key = [res.unplaced.length + res.oversize.length, res.sheets.length, last ? last.usedArea : 0]
    // prefer less used area on the last sheet = more left in one piece
    if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2])))) best = { res, key }
    if (res.unplaced.length + res.oversize.length === 0 && res.sheets.length <= 1) break
  }
  return best!.res
}

/**
 * One greedy pass. All sheets given are assumed to be the same glass.
 * Scraps and smaller sheets are filled first; within the open sheets each piece
 * goes to the lowest, then left-most, position over all allowed rotations.
 */
function nestOnce(pieces: NestPiece[], sheets: SheetInstance[], o: NestOptions, strat: Strategy, maskCache: Map<string, Mask>): NestResult {
  const cell = o.cell ?? 1 / 16
  const r = o.cuttingRoom / 2
  const order = [...sheets].sort((a, b) => Number(b.isScrap) - Number(a.isScrap) || a.width * a.height - b.width * b.height)
  const grids = new Map<string, BitGrid>()
  const layouts = new Map<string, SheetLayout>()
  const gridOf = (s: SheetInstance) => {
    let g = grids.get(s.key)
    if (!g) {
      g = new BitGrid(Math.max(0, Math.floor((s.width - 2 * o.edgeTrim) / cell + 1e-9)), Math.max(0, Math.floor((s.height - 2 * o.edgeTrim) / cell + 1e-9)))
      grids.set(s.key, g)
    }
    return g
  }
  const maskOf = (p: NestPiece, angle: number) => {
    const k = p.pieceId + '@' + angle
    let m = maskCache.get(k)
    if (!m) {
      m = makeMask(p.outline, angle, r, cell)
      maskCache.set(k, m)
    }
    return m
  }
  const areaOf = (p: Poly) => {
    let a = 0
    for (let i = 0; i < p.length; i++) a += p[i].x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * p[i].y
    return Math.abs(a / 2)
  }
  const keyOf = new Map(pieces.map((p) => [p.pieceId, strat(p)]))
  const sorted = [...pieces].sort((a, b) => keyOf.get(b.pieceId)! - keyOf.get(a.pieceId)! || polyArea(b.outline) - polyArea(a.outline))
  const unplaced: NestPiece[] = []
  const oversize: NestPiece[] = []

  for (const piece of sorted) {
    let best: { sheet: SheetInstance; mask: Mask; gx: number; gy: number; score: number } | null = null
    const tryOn = (s: SheetInstance) => {
      const g = gridOf(s)
      for (const angle of orientations(piece, s, o.allowRotation)) {
        const m = maskOf(piece, angle)
        const f = firstFit(g, m)
        if (!f) continue
        const score = (f.gy + m.h) * 100000 + f.gx + m.w
        if (!best || score < best.score) best = { sheet: s, mask: m, gx: f.gx, gy: f.gy, score }
      }
    }
    // already-opened sheets first, in order; otherwise open the next sheet that fits
    for (const s of order) if (layouts.has(s.key)) tryOn(s)
    if (!best)
      for (const s of order) {
        if (layouts.has(s.key)) continue
        tryOn(s)
        if (best) break
      }
    if (!best) {
      // would it fit on an empty full sheet of this glass?
      const fitsSomewhere = order.some((s) => {
        const g = new BitGrid(Math.floor((s.width - 2 * o.edgeTrim) / cell + 1e-9), Math.floor((s.height - 2 * o.edgeTrim) / cell + 1e-9))
        return orientations(piece, s, o.allowRotation).some((a) => firstFit(g, maskOf(piece, a)))
      })
      if (fitsSomewhere || !order.length) unplaced.push(piece)
      else oversize.push(piece)
      continue
    }
    const b = best as { sheet: SheetInstance; mask: Mask; gx: number; gy: number }
    stamp(gridOf(b.sheet), b.mask, b.gx, b.gy)
    const ox = o.edgeTrim + b.gx * cell
    const oy = o.edgeTrim + b.gy * cell
    const polygon = b.mask.local.map((p) => ({ x: p.x + ox, y: p.y + oy }))
    let lay = layouts.get(b.sheet.key)
    if (!lay) {
      lay = { sheet: b.sheet, placements: [], scraps: [], usedArea: 0 }
      layouts.set(b.sheet.key, lay)
    }
    lay.placements.push({ pieceId: piece.pieceId, number: piece.number, sheetKey: b.sheet.key, angle: b.mask.angle, polygon })
    lay.usedArea += areaOf(piece.outline)
  }

  const out: SheetLayout[] = []
  for (const s of order) {
    const lay = layouts.get(s.key)
    if (!lay) continue
    lay.scraps = findScraps(gridOf(s), cell, o.edgeTrim, o.minScrap, s)
    out.push(lay)
  }
  return { sheets: out, unplaced, oversize }
}

/** Largest empty rectangles (in cells) at least minSide in both directions, up to `max`. */
export function findScraps(grid: BitGrid, cell: number, trim: number, minSide: number, sheet: { width: number; height: number }, max = 3): Rect[] {
  const occ = new BitGrid(grid.cols, grid.rows)
  occ.data.set(grid.data)
  const out: Rect[] = []
  for (let n = 0; n < max; n++) {
    const r = largestEmptyRect(occ)
    if (!r) break
    // convert to sheet inches; extend to the sheet edge where it touches the trim band
    let x = trim + r.i * cell
    let y = trim + r.j * cell
    let x2 = trim + (r.i + r.w) * cell
    let y2 = trim + (r.j + r.h) * cell
    if (r.i === 0) x = 0
    if (r.j === 0) y = 0
    if (r.i + r.w === occ.cols) x2 = sheet.width
    if (r.j + r.h === occ.rows) y2 = sheet.height
    const rect = { x, y, w: x2 - x, h: y2 - y }
    if (Math.min(rect.w, rect.h) < minSide) break
    out.push(rect)
    for (let j = r.j; j < r.j + r.h; j++) for (let i = r.i; i < r.i + r.w; i++) occ.set(i, j)
  }
  return out
}

/** Maximal-area empty rectangle via the histogram method. */
function largestEmptyRect(g: BitGrid): { i: number; j: number; w: number; h: number } | null {
  const heights = new Array(g.cols).fill(0)
  let best: { i: number; j: number; w: number; h: number } | null = null
  let bestA = 0
  for (let j = 0; j < g.rows; j++) {
    for (let i = 0; i < g.cols; i++) heights[i] = g.get(i, j) ? 0 : heights[i] + 1
    const stack: number[] = []
    for (let i = 0; i <= g.cols; i++) {
      const h = i < g.cols ? heights[i] : 0
      while (stack.length && heights[stack[stack.length - 1]] >= h) {
        const top = stack.pop()!
        const height = heights[top]
        const left = stack.length ? stack[stack.length - 1] + 1 : 0
        const width = i - left
        const a = width * height
        if (height > 0 && a > bestA) {
          bestA = a
          best = { i: left, j: j - height + 1, w: width, h: height }
        }
      }
      stack.push(i)
    }
  }
  return best
}

export type GlassPlan = {
  family: string
  result: NestResult
  /** extra sheets of the standard size needed to place everything (Infinity if impossible) */
  extraSheets: number
  /** the layout including the extra (virtual) sheets, when any are needed */
  withExtra?: NestResult
  standard: { width: number; height: number; grain: GlassSheet['grain'] } | null
}

/**
 * Lay out every glass family; if pieces are left over, work out how many more
 * standard sheets of that glass would be needed.
 */
export function planLayout(
  groups: Map<string, NestPiece[]>,
  library: GlassSheet[],
  o: NestOptions,
): GlassPlan[] {
  const all = sheetInstances(library)
  const plans: GlassPlan[] = []
  for (const [family, pieces] of groups) {
    const sheets = all.filter((s) => s.family === family)
    const result = nest(pieces, sheets, o)
    const famEntries = library.filter((g) => (g.parentId ?? g.id) === family)
    const full = famEntries.filter((g) => !g.isScrap).sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? famEntries[0]
    const standard = full ? { width: full.width, height: full.height, grain: full.grain } : { width: 4, height: 6, grain: 'none' as const }
    let extraSheets = 0
    let withExtra: NestResult | undefined
    if (result.unplaced.length) {
      extraSheets = Infinity
      const usable = Math.max(1e-9, (standard.width - 2 * o.edgeTrim) * (standard.height - 2 * o.edgeTrim))
      const need = result.unplaced.reduce((t, p) => t + polyArea(p.outline), 0)
      for (let extra = Math.max(1, Math.ceil(need / usable)); extra <= 30; extra++) {
        const virt: SheetInstance[] = Array.from({ length: extra }, (_, i) => ({
          key: `virtual-${family}#${i}`,
          glassId: family,
          family,
          index: i,
          width: standard.width,
          height: standard.height,
          grain: standard.grain,
          isScrap: false,
          virtual: true,
        }))
        const trial = nest(pieces, [...sheets, ...virt], o)
        if (trial.unplaced.length === 0) {
          extraSheets = extra
          withExtra = trial
          break
        }
      }
    }
    plans.push({ family, result, extraSheets, withExtra, standard })
  }
  return plans
}

export type { Pt }
