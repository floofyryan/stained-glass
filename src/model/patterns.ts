import { flattenLine } from '../geometry/bezier'
import { flattenLoops, panelOf } from '../geometry/outline'
import { bbox, pointInPolygon } from '../geometry/polygon'
import { detectPieces } from '../geometry/regions'
import { clipLinesToPanel, clipLinesToRect, pointAt } from '../geometry/shapes'
import { segmentIntersection, segSegDistance } from '../geometry/vec'
import { defaultChecks, defaultLayout, defaultSeams, uid } from './defaults'
import type { LeadLine, PanelShape, PieceAssignment, Project, Pt } from './types'

// ---- small construction helpers -------------------------------------------
let n = 0
export const id = () => `p${n++}`
export const P = (x: number, y: number): Pt => ({ x, y })
export const line = (a: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, p1: b })
const curve = (a: Pt, c1: Pt, c2: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, c1, c2, p1: b })
export const mid = (a: Pt, b: Pt, t = 0.5) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
export const polar = (c: Pt, r: number, deg: number) => P(c.x + r * Math.cos((deg * Math.PI) / 180), c.y + r * Math.sin((deg * Math.PI) / 180))
/** A line from a to b that sags by `d` (to its right-hand side, seen going from a to b). */
export function sag(a: Pt, b: Pt, d: number): LeadLine {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const off = P((-(b.y - a.y) / len) * d * (4 / 3), ((b.x - a.x) / len) * d * (4 / 3))
  const c = (t: number) => P(a.x + (b.x - a.x) * t + off.x, a.y + (b.y - a.y) * t + off.y)
  return curve(a, c(1 / 3), c(2 / 3), b)
}
/** Circular arc as one cubic (up to 90°), angles in degrees. */
function arc(c: Pt, r: number, a0: number, a1: number): LeadLine {
  const k = ((4 / 3) * Math.tan(((a1 - a0) * Math.PI) / 720)) * r
  const t0 = (a0 * Math.PI) / 180
  const t1 = (a1 * Math.PI) / 180
  const p0 = polar(c, r, a0)
  const p1 = polar(c, r, a1)
  return curve(p0, P(p0.x - k * Math.sin(t0), p0.y + k * Math.cos(t0)), P(p1.x + k * Math.sin(t1), p1.y - k * Math.cos(t1)), p1)
}
/** Eight arcs, so even a circle several feet across is true to a thousandth of an inch. */
export const circle = (c: Pt, r: number) => [0, 45, 90, 135, 180, 225, 270, 315].map((a) => arc(c, r, a, a + 45))
/** A smooth curve through points (Catmull–Rom). */
export function through(pts: Pt[]): LeadLine[] {
  return pts.slice(1).map((b, i) => {
    const a = pts[i]
    const before = pts[i - 1] ?? a
    const after = pts[i + 2] ?? b
    return curve(a, P(a.x + (b.x - before.x) / 6, a.y + (b.y - before.y) / 6), P(b.x - (after.x - a.x) / 6, b.y - (after.y - a.y) / 6), b)
  })
}
/** Height of a left-to-right curve at x. */
export function heightAt(lines: LeadLine[], x: number): number {
  for (const l of lines) {
    if (x < l.p0.x || x > l.p1.x) continue
    let lo = 0
    let hi = 1
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2
      if (pointAt(l, m).x < x) lo = m
      else hi = m
    }
    return pointAt(l, lo).y
  }
  throw new Error(`No curve at x = ${x}`)
}

/** Are the boxes round two segments clear of each other? */
const apart = (a: Pt, b: Pt, c: Pt, d: Pt) =>
  Math.min(a.x, b.x) > Math.max(c.x, d.x) + 0.05 || Math.max(a.x, b.x) < Math.min(c.x, d.x) - 0.05 || Math.min(a.y, b.y) > Math.max(c.y, d.y) + 0.05 || Math.max(a.y, b.y) < Math.min(c.y, d.y) - 0.05

/**
 * Sort lines against a shape before cutting them at its edge, which is slow:
 * the ones meeting the edge, and the ones clear of it on the side to keep.
 */
function sort(lines: LeadLine[], poly: Pt[], keep: 'inside' | 'outside') {
  const box = bbox(poly)
  const [low, high] = [P(box.minX, box.minY), P(box.maxX, box.maxY)]
  const clear: LeadLine[] = []
  const meeting: LeadLine[] = []
  for (const l of lines) {
    const pts = flattenLine(l)
    let inBox = false
    let meets = false
    for (let i = 0; i + 1 < pts.length && !meets; i++) {
      if (apart(pts[i], pts[i + 1], low, high)) continue
      inBox = true
      meets = poly.some((q, k) => {
        const r = poly[(k + 1) % poly.length]
        return !apart(pts[i], pts[i + 1], q, r) && segSegDistance(pts[i], pts[i + 1], q, r) < 0.05
      })
    }
    if (meets) meeting.push(l)
    else if ((inBox && pointInPolygon(l.p0, poly)) === (keep === 'inside')) clear.push(l)
  }
  return { clear, meeting }
}

export type Paint = string | ((p: Pt) => string)

/**
 * A picture built back to front. Each shape hides the lead behind it, as in a
 * painting, and says which glass its pieces are cut from.
 */
export class Scene {
  lines: LeadLine[] = []
  private layers: { poly: Pt[]; paint: Paint }[] = []
  readonly W: number
  readonly H: number
  readonly shape?: PanelShape
  constructor(W: number, H: number, background: Paint, shape?: PanelShape) {
    this.W = W
    this.H = H
    this.shape = shape
    this.layers.push({ poly: [P(-W, -H), P(2 * W, -H), P(2 * W, 2 * H), P(-W, 2 * H)], paint: background })
  }

  add(...lines: LeadLine[]) {
    this.lines.push(...lines)
  }

  /** Which shape shows at a point (0 is the background). */
  layerAt(p: Pt) {
    return this.layers.findLastIndex((l) => pointInPolygon(p, l.poly))
  }

  /** The glass at a point. */
  glassAt(p: Pt) {
    const { paint } = this.layers[this.layerAt(p)]
    return typeof paint === 'string' ? paint : paint(p)
  }

  /** The lead inside the panel's outline. */
  clipped() {
    const { W, H } = this
    const panel = panelOf(W, H, this.shape)
    if (panel.rect) return clipLinesToRect(this.lines, { x0: 0, y0: 0, x1: W, y1: H }, 'inside', id)
    const { clear, meeting } = sort(this.lines, flattenLoops(panel.lines, 2e-3)[0], 'inside')
    return [...clear, ...clipLinesToPanel(meeting, panel, 'inside', id)]
  }

  /** Put a closed shape in front of everything so far, with its own lines inside it. */
  cover(loop: LeadLine[], paint: Paint, inside: LeadLine[] = []) {
    // cut ends are put exactly on the shape's lines, so its inside can be judged fairly coarsely
    const panel = { ...panelOf(this.W, this.H), rect: false, lines: loop, polys: [loop.flatMap((l) => flattenLine(l, 2e-3).slice(0, -1))] }
    const { clear, meeting } = sort(this.lines, panel.polys[0], 'outside')
    this.lines = [...clear, ...clipLinesToPanel(meeting, panel, 'outside', id), ...loop, ...clipLinesToPanel(inside, panel, 'inside', id)]
    this.layers.push({ poly: loop.flatMap((l) => flattenLine(l).slice(0, -1)), paint })
  }

  /** A line from a point, heading at `deg`, to the first lead or panel edge it meets. */
  tie(from: Pt, deg: number) {
    const start = polar(from, 0.02, deg)
    const far = polar(from, 200, deg)
    const edge = panelOf(this.W, this.H, this.shape).lines
    let best = Infinity
    for (const l of [...edge, ...this.lines]) {
      const pts = flattenLine(l)
      for (let i = 0; i + 1 < pts.length; i++) {
        const hit = segmentIntersection(start, far, pts[i], pts[i + 1])
        if (hit && hit.t < best) best = hit.t
      }
    }
    if (best < Infinity) this.lines.push(line(from, mid(start, far, best)))
  }

  project(name: string): Project {
    const { W, H, shape } = this
    const panel = panelOf(W, H, shape)
    const lines = this.clipped()
    const { pieces } = detectPieces(W, H, lines, panel.rect ? {} : { outline: panel.lines })
    const assignments = pieces.map((p): PieceAssignment => ({ id: uid('as_'), seed: p.label, glassId: this.glassAt(p.label) }))
    return finish(name, W, H, lines, assignments, shape)
  }
}

export function finish(name: string, width: number, height: number, lines: LeadLine[], assignments: PieceAssignment[], shape?: PanelShape): Project {
  const now = Date.now()
  return { id: uid('prj_'), name, width, height, shape, lines, assignments, seams: defaultSeams(), layout: defaultLayout(), checks: defaultChecks(), createdAt: now, updatedAt: now }
}

// ---- Harbour Sailboat (round suncatcher) ------------------------------------
export function sailboat(): Project {
  const S = 9
  const s = new Scene(S, S, (p) => (p.y < 3.4 ? 'g_sky' : 'g_clear'), { kind: 'oval' })
  const top = P(4.6, 1)
  const foot = P(4.6, 5.85)
  // sky
  s.add(sag(P(-1, 3.5), P(4, 3.3), 0.3), sag(P(4, 4.1), P(10, 3.4), 0.35), line(P(4.4, 2.87), P(0, 0.3)), line(P(4.8, 2.58), P(9, 0.6)))
  // the sea: the waterline runs up to each end of the deck, and along it behind the hull
  const sea = [sag(P(-1, 6.2), P(1.9, 5.85), -0.12), line(P(1.9, 5.85), P(7.3, 5.85)), sag(P(7.3, 5.85), P(10, 6.2), -0.12)]
  const swell = through([P(-1, 7.4), P(2, 7.7), P(4.5, 7.75), P(7, 7.6), P(10, 7.3)])
  s.cover([...sea, line(P(10, 6.2), P(10, 10)), line(P(10, 10), P(-1, 10)), line(P(-1, 10), P(-1, 6.2))], (p) => (p.y > heightAt(swell, p.x) ? 'g_violet' : 'g_cobalt'), [
    ...swell,
    line(P(2.9, 6.6), P(2.2, heightAt(swell, 2.2))),
    line(P(6.4, 6.4), P(7.1, heightAt(swell, 7.1))),
    sag(P(4.5, 7.75), P(4.9, 10), 0.1),
  ])
  // hull
  s.cover([line(P(1.9, 5.85), P(7.3, 5.85)), curve(P(7.3, 5.85), P(7, 6.6), P(6.6, 7), P(5.8, 7.05)), line(P(5.8, 7.05), P(3.4, 7.05)), curve(P(3.4, 7.05), P(2.6, 7), P(2.2, 6.6), P(1.9, 5.85))], 'g_brown', [line(P(5.4, 5.85), P(5.3, 7.05))])
  // sails
  const jib = P(2.2, 5.85)
  s.cover([sag(top, jib, 0.3), line(jib, foot), line(foot, top)], (p) => (p.y > 4.1 ? 'g_amber' : 'g_sun'), [sag(P(0, 3.9), P(4.6, 4.2), 0.1)])
  const clew = P(7, 5.85)
  s.cover([line(foot, clew), sag(clew, top, 0.3), line(top, foot)], (p) => (p.y > 4.5 || p.y < 2.9 ? 'g_ruby' : 'g_white'), [sag(P(4.6, 3), P(9, 2.8), 0.1), sag(P(4.6, 4.6), P(9, 4.4), 0.1)])
  s.tie(top, -90)
  return s.project('Harbour Sailboat (beginner)')
}

// ---- Prairie Window (geometric) ----------------------------------------------
export function prairieWindow(): Project {
  const W = 12
  const H = 18
  const lines: LeadLine[] = []
  const assignments: PieceAssignment[] = []
  /** both halves of the mirrored design */
  const both = (x0: number, y0: number, x1: number, y1: number) => lines.push(line(P(x0, y0), P(x1, y1)), line(P(W - x0, y0), P(W - x1, y1)))
  const glass = (x: number, y: number, glassId: string) => {
    for (const sx of x === W / 2 ? [x] : [x, W - x]) assignments.push({ id: uid('as_'), seed: P(sx, y), glassId })
  }
  // corner blocks and side bands, jogged so no lead runs straight across the panel
  both(0, 2, 3, 2)
  both(3, 0, 3, 16)
  both(1.25, 2, 1.25, 16)
  both(0, 16, 4, 16)
  both(4, 13.2, 4, 18)
  lines.push(line(P(3, 1.2), P(9, 1.2)), line(P(4, 16.8), P(8, 16.8)))
  for (const y of [5, 6.25, 11, 12.25]) both(0, y, 1.25, y)
  for (const y of [4, 8, 9.5, 14]) both(1.25, y, 3, y)
  both(5.25, 0, 5.25, 1.2)
  // chevrons round a centre line
  lines.push(line(P(6, 1.2), P(6, 8.5)))
  for (const y of [3.5, 6, 8.5]) both(6, y, 3, y + 3)
  // stem with a jewel
  both(5.25, 9.25, 5.25, 16.8)
  for (const y of [12, 13.5]) lines.push(line(P(5.25, y), P(6.75, y)))
  both(3, 13.2, 5.25, 13.2)

  glass(1.5, 1, 'g_amber')
  glass(4, 0.6, 'g_moss')
  glass(6, 0.6, 'g_ruby')
  glass(6, 17.4, 'g_moss')
  glass(2, 17, 'g_amber')
  glass(0.6, 3.5, 'g_clear')
  glass(0.6, 5.6, 'g_ruby')
  glass(0.6, 8.6, 'g_clear')
  glass(0.6, 11.6, 'g_ruby')
  glass(0.6, 14, 'g_clear')
  glass(2.1, 3, 'g_moss')
  glass(2.1, 6, 'g_white')
  glass(2.1, 8.7, 'g_sun')
  glass(2.1, 11.7, 'g_white')
  glass(2.1, 15, 'g_moss')
  glass(4.5, 2.5, 'g_clear')
  glass(4.5, 6.2, 'g_leaf')
  glass(4.5, 8.7, 'g_sun')
  glass(4.5, 11.5, 'g_clear')
  glass(3.5, 14.5, 'g_leaf')
  glass(4.6, 15, 'g_clear')
  glass(6, 10.5, 'g_amber')
  glass(6, 12.7, 'g_ruby')
  glass(6, 15, 'g_amber')
  return finish('Prairie Window (intermediate)', W, H, lines, assignments)
}
