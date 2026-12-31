/**
 * Packs cut-apart templates onto paper. Unlike the glass nester there is no
 * grain to follow, so a template may turn to any angle (its arrow turns too),
 * and there is always another page, so the aim is simply the fewest pages.
 *
 * Shapes are kept as rows of cells, always rounded outwards, so a template can
 * never touch another or leave the page. All lengths are inches.
 */
import type { Pt } from '../model/types'
import { bbox, minAreaRect, type Poly } from '../geometry/polygon'

export type PackItem = { id: string; outline: Poly }
export type PackRoom = {
  w: number
  h: number
  /** corner or area to keep clear, such as the test square */
  blocked?: { x: number; y: number; w: number; h: number }[]
}
/** Turn the outline by `angle` degrees about the origin, then move it by (dx, dy). */
export type PackPlacement = { id: string; page: number; angle: number; dx: number; dy: number }
export type PackResult = { placements: PackPlacement[]; pages: number; /** ids that fit no page at any angle */ tooBig: string[] }

export const turn = (p: Pt, deg: number): Pt => {
  // exact for quarter turns, so straight edges stay straight
  const q = ((deg % 360) + 360) % 360
  if (q === 0) return { x: p.x, y: p.y }
  if (q === 90) return { x: -p.y, y: p.x }
  if (q === 180) return { x: -p.x, y: -p.y }
  if (q === 270) return { x: p.y, y: -p.x }
  const a = (q * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

/** first and last cell of a filled stretch in one row */
type Run = [number, number]
type Mask = { angle: number; w: number; h: number; rows: Run[][]; minX: number; minY: number }

const EPS = 1e-7

const mergeRuns = (runs: Run[]): Run[] => {
  runs.sort((a, b) => a[0] - b[0])
  const out: Run[] = []
  for (const r of runs) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else out.push([r[0], r[1]])
  }
  return out
}

/** Every cell the turned outline touches. */
function makeMask(outline: Poly, angle: number, cx: number, cy: number): Mask {
  const rot = outline.map((p) => turn(p, angle))
  const bb = bbox(rot)
  const pts = rot.map((p) => ({ x: (p.x - bb.minX) / cx, y: (p.y - bb.minY) / cy }))
  const w = Math.max(1, Math.ceil((bb.maxX - bb.minX) / cx - EPS))
  const h = Math.max(1, Math.ceil((bb.maxY - bb.minY) / cy - EPS))
  const rows: Run[][] = Array.from({ length: h }, () => [])
  const mids: number[][] = Array.from({ length: h }, () => [])
  const add = (j: number, x0: number, x1: number) => rows[j].push([Math.max(0, Math.min(w - 1, Math.floor(x0 + EPS))), Math.max(0, Math.min(w - 1, Math.ceil(x1 - EPS) - 1))])
  for (let k = 0; k < pts.length; k++) {
    let a = pts[k]
    let b = pts[(k + 1) % pts.length]
    if (a.y > b.y) [a, b] = [b, a]
    const j0 = Math.max(0, Math.min(h - 1, Math.floor(a.y)))
    const j1 = Math.max(0, Math.min(h - 1, Math.floor(b.y)))
    const slope = b.y > a.y ? (b.x - a.x) / (b.y - a.y) : 0
    for (let j = j0; j <= j1; j++) {
      const xa = j === j0 ? a.x : a.x + (j - a.y) * slope
      const xb = j === j1 ? b.x : a.x + (j + 1 - a.y) * slope
      add(j, Math.min(xa, xb), Math.max(xa, xb))
      const y = j + 0.5
      if (a.y <= y && b.y > y) mids[j].push(a.x + (y - a.y) * slope)
    }
  }
  for (let j = 0; j < h; j++) {
    mids[j].sort((u, v) => u - v)
    for (let k = 0; k + 1 < mids[j].length; k += 2) add(j, mids[j][k], mids[j][k + 1])
    rows[j] = mergeRuns(rows[j].map(([a, b]): Run => [Math.min(a, b), Math.max(a, b)]))
  }
  return { angle, w, h, rows, minX: bb.minX, minY: bb.minY }
}

/** One page's used cells, with the running ORs that let a whole row of positions be tested at once. */
class PageGrid {
  cols: number
  rows: number
  words: number
  /** level p, bit x: is any cell from x to x + 2^p - 1 used? */
  levels: Uint32Array[]
  private bad: Uint32Array
  constructor(cols: number, rows: number) {
    this.cols = cols
    this.rows = rows
    this.words = Math.ceil(cols / 32)
    const n = Math.floor(Math.log2(Math.max(1, cols))) + 1
    this.levels = Array.from({ length: n }, () => new Uint32Array(this.words * rows))
    this.bad = new Uint32Array(this.words)
  }

  block(j: number, from: number, to: number) {
    const a = Math.max(0, from)
    const b = Math.min(this.cols - 1, to)
    if (j < 0 || j >= this.rows || a > b) return
    const d = this.levels[0]
    const o = j * this.words
    for (let w = a >> 5; w <= b >> 5; w++) {
      const lo = w === a >> 5 ? a & 31 : 0
      const hi = w === b >> 5 ? b & 31 : 31
      d[o + w] |= (0xffffffff >>> (31 - hi)) & (0xffffffff << lo)
    }
  }

  /** rebuild the running ORs for rows j0..j1 */
  refresh(j0: number, j1: number) {
    const W = this.words
    for (let j = Math.max(0, j0); j <= Math.min(this.rows - 1, j1); j++) {
      const o = j * W
      for (let p = 1; p < this.levels.length; p++) {
        const s = this.levels[p - 1]
        const d = this.levels[p]
        const by = 1 << (p - 1)
        const wo = by >> 5
        const bo = by & 31
        for (let w = 0; w < W; w++) {
          let v = w + wo < W ? s[o + w + wo] >>> bo : 0
          if (bo && w + wo + 1 < W) v |= s[o + w + wo + 1] << (32 - bo)
          d[o + w] = s[o + w] | v
        }
      }
    }
  }

  /** The topmost, then left-most, free position no lower than `limit`. */
  find(m: Mask, limit = Infinity): { gx: number; gy: number } | null {
    if (m.w > this.cols || m.h > this.rows) return null
    const { words: W, bad } = this
    const last = this.cols - m.w // largest gx
    const lastY = Math.min(this.rows - m.h, limit)
    for (let gy = 0; gy <= lastY; gy++) {
      let open = true
      for (let w = 0; w < W; w++) {
        const top = last - w * 32
        bad[w] = top < 0 ? 0xffffffff : top >= 31 ? 0 : (0xffffffff << (top + 1)) >>> 0
      }
      for (let q = 0; q < m.h && open; q++) {
        // from both ends inwards, which rules a row of positions out soonest
        const k = q & 1 ? m.h - 1 - (q >> 1) : q >> 1
        const o = (gy + k) * W
        for (const [a, b] of m.rows[k]) {
          const p = 31 - Math.clz32(b - a + 1)
          const src = this.levels[p]
          const b2 = b + 1 - (1 << p)
          for (let t = 0; t < 2; t++) {
            const by = t ? b2 : a
            if (t && b2 === a) break
            const wo = by >> 5
            const bo = by & 31
            for (let w = 0; w + wo < W; w++) {
              let v = src[o + w + wo] >>> bo
              if (bo && w + wo + 1 < W) v |= src[o + w + wo + 1] << (32 - bo)
              bad[w] |= v
            }
          }
        }
        open = false
        for (let w = 0; w < W; w++)
          if (bad[w] !== 0xffffffff) {
            open = true
            break
          }
      }
      if (!open) continue
      for (let w = 0; w < W; w++) {
        const ok = ~bad[w] >>> 0
        if (ok) return { gx: w * 32 + (31 - Math.clz32(ok & -ok)), gy }
      }
    }
    return null
  }
}

export type PackOptions = { gap: number; /** cell size to aim for */ cell?: number; /** how many different orders to try */ tries?: number }

const area = (p: Poly) => {
  let a = 0
  for (let i = 0; i < p.length; i++) a += p[i].x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * p[i].y
  return Math.abs(a / 2)
}

/** Work in steps, so a page can stay responsive while a big window is packed. The value returned is the result. */
export function* packSteps(items: PackItem[], room: PackRoom, o: PackOptions): Generator<void, PackResult> {
  const cell = o.cell ?? 1 / 12
  // cells divide the room exactly, so a template as big as the room still fits
  const cols = Math.max(1, Math.ceil(room.w / cell - EPS))
  const rows = Math.max(1, Math.ceil(room.h / cell - EPS))
  const cx = room.w / cols
  const cy = room.h / rows

  const stampRuns = (g: PageGrid, runs: Run[][], gx: number, gy: number) => {
    const R = Math.ceil(o.gap / cy)
    runs.forEach((rs, j) => {
      for (let dj = -R; dj <= R; dj++) {
        const dy = Math.max(0, Math.abs(dj) - 1) * cy
        if (dy >= o.gap) continue
        const reach = Math.ceil(Math.sqrt(o.gap * o.gap - dy * dy) / cx - EPS)
        for (const [a, b] of rs) g.block(gy + j + dj, gx + a - reach, gx + b + reach)
      }
    })
    g.refresh(gy - R, gy + runs.length + R)
  }
  const blank = () => {
    const g = new PageGrid(cols, rows)
    for (const b of room.blocked ?? []) for (let j = Math.floor(b.y / cy + EPS); j < Math.ceil((b.y + b.h) / cy - EPS); j++) g.block(j, Math.floor(b.x / cx + EPS), Math.ceil((b.x + b.w) / cx - EPS) - 1)
    g.refresh(0, rows - 1)
    return g
  }
  const empty = blank()
  const pageArea = room.w * room.h - (room.blocked ?? []).reduce((t, b) => t + b.w * b.h, 0)

  type Shape = { id: string; masks: Mask[]; area: number; long: number; box: number }
  const shapes: Shape[] = []
  const tooBig: string[] = []
  for (const it of items) {
    const r = minAreaRect(it.outline)
    const flat = (r.angle * 180) / Math.PI
    const norm = (a: number) => +((((a % 360) + 360) % 360).toFixed(4))
    const fits = (a: number) => {
      const m = makeMask(it.outline, a, cx, cy)
      return empty.find(m) ? m : null
    }
    const angles = [...new Set([0, 90, 180, 270, flat, flat + 90, flat + 180, flat + 270].map(norm))]
    let masks = angles.map(fits).filter((m) => !!m)
    // a long template may still fit corner to corner
    if (!masks.length) for (let a = 1; a < 180 && masks.length < 4; a++) masks.push(...[fits(a), fits(a + 180)].filter((m) => !!m))
    masks = masks.filter((m) => !!m)
    if (masks.length) shapes.push({ id: it.id, masks, area: area(it.outline), long: Math.max(r.width, r.height), box: r.width * r.height })
    else tooBig.push(it.id)
    yield
  }

  type Placed = { shape: Shape; mask: Mask; gx: number; gy: number }
  type PageState = { grid: PageGrid; placed: Placed[]; free: number }
  const spot = (pg: PageState, s: Shape): Placed | null => {
    if (s.area > pg.free) return null
    let best: Placed | null = null
    let score = Infinity
    for (const mask of s.masks) {
      const f = pg.grid.find(mask)
      if (!f) continue
      const sc = (f.gy + mask.h) * 4096 + f.gx + mask.w
      if (sc < score) {
        score = sc
        best = { shape: s, mask, gx: f.gx, gy: f.gy }
      }
    }
    return best
  }
  const put = (pg: PageState, p: Placed) => {
    stampRuns(pg.grid, p.mask.rows, p.gx, p.gy)
    pg.placed.push(p)
    pg.free -= p.shape.area
  }
  const newPage = (): PageState => ({ grid: blank(), placed: [], free: pageArea })

  let best: PageState[] | null = null
  const fewest = Math.ceil(shapes.reduce((t, s) => t + s.area, 0) / pageArea)
  const orders: ((s: Shape) => number)[] = [(s) => s.area, (s) => s.long, (s) => s.box, (s) => s.box + s.long * 4]
  for (let n = 0; n < Math.min(orders.length, o.tries ?? orders.length); n++) {
    const key = orders[n]
    const pages: PageState[] = []
    for (const s of [...shapes].sort((a, b) => key(b) - key(a))) {
      let done = false
      for (const pg of pages) {
        const p = spot(pg, s)
        if (p) {
          put(pg, p)
          done = true
          break
        }
      }
      if (!done) {
        const pg = newPage()
        put(pg, spot(pg, s)!)
        pages.push(pg)
      }
      yield
    }
    if (!best || pages.length < best.length) best = pages
    if (best.length <= fewest) break
  }
  const out: PackPlacement[] = []
  best?.forEach((pg, page) => pg.placed.forEach((p) => out.push({ id: p.shape.id, page, angle: p.mask.angle, dx: p.gx * cx - p.mask.minX, dy: p.gy * cy - p.mask.minY })))
  return { placements: out, pages: best?.length ?? 0, tooBig }
}

/** Run a stepped job to the end at once. */
export function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}
