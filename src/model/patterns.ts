import { flattenLine } from '../geometry/bezier'
import { panelOf } from '../geometry/outline'
import { bbox, pointInPolygon } from '../geometry/polygon'
import { detectPieces } from '../geometry/regions'
import { clipLinesToPanel, clipLinesToRect, pointAt } from '../geometry/shapes'
import { segmentIntersection } from '../geometry/vec'
import { defaultChecks, defaultLayout, defaultSeams, uid } from './defaults'
import type { GlassSheet, LeadLine, PanelShape, PieceAssignment, Project, Pt } from './types'

// ---- small construction helpers -------------------------------------------
let n = 0
const id = () => `p${n++}`
const P = (x: number, y: number): Pt => ({ x, y })
const line = (a: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, p1: b })
const curve = (a: Pt, c1: Pt, c2: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, c1, c2, p1: b })
const mid = (a: Pt, b: Pt, t = 0.5) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
const polar = (c: Pt, r: number, deg: number) => P(c.x + r * Math.cos((deg * Math.PI) / 180), c.y + r * Math.sin((deg * Math.PI) / 180))
/** A line from a to b that sags by `d` (to its right-hand side, seen going from a to b). */
function sag(a: Pt, b: Pt, d: number): LeadLine {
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
const circle = (c: Pt, r: number) => [0, 45, 90, 135, 180, 225, 270, 315].map((a) => arc(c, r, a, a + 45))
/** A smooth curve through points (Catmull–Rom). */
function through(pts: Pt[]): LeadLine[] {
  return pts.slice(1).map((b, i) => {
    const a = pts[i]
    const before = pts[i - 1] ?? a
    const after = pts[i + 2] ?? b
    return curve(a, P(a.x + (b.x - before.x) / 6, a.y + (b.y - before.y) / 6), P(b.x - (after.x - a.x) / 6, b.y - (after.y - a.y) / 6), b)
  })
}
/** Height of a left-to-right curve at x. */
function heightAt(lines: LeadLine[], x: number): number {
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

type Paint = string | ((p: Pt) => string)

/**
 * A picture built back to front. Each shape hides the lead behind it, as in a
 * painting, and says which glass its pieces are cut from.
 */
class Scene {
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

  /** Put a closed shape in front of everything so far, with its own lines inside it. */
  cover(loop: LeadLine[], paint: Paint, inside: LeadLine[] = []) {
    const panel = panelOf(this.W, this.H, { kind: 'custom', path: loop })
    const box = bbox(panel.poly)
    const near = (l: LeadLine) => {
      const b = bbox([l.p0, l.p1, l.c1 ?? l.p0, l.c2 ?? l.p1])
      return b.maxX >= box.minX && b.minX <= box.maxX && b.maxY >= box.minY && b.minY <= box.maxY
    }
    this.lines = [...this.lines.filter((l) => !near(l)), ...clipLinesToPanel(this.lines.filter(near), panel, 'outside', id), ...loop, ...clipLinesToPanel(inside, panel, 'inside', id)]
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
    const lines = panel.rect ? clipLinesToRect(this.lines, { x0: 0, y0: 0, x1: W, y1: H }, 'inside', id) : clipLinesToPanel(this.lines, panel, 'inside', id)
    const { pieces } = detectPieces(W, H, lines, panel.rect ? {} : { outline: panel.lines })
    const assignments = pieces.map((p): PieceAssignment => {
      const { paint } = this.layers.findLast((l) => pointInPolygon(p.label, l.poly))!
      return { id: uid('as_'), seed: p.label, glassId: typeof paint === 'string' ? paint : paint(p.label) }
    })
    return finish(name, W, H, lines, assignments, shape)
  }
}

function finish(name: string, width: number, height: number, lines: LeadLine[], assignments: PieceAssignment[], shape?: PanelShape): Project {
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

// ---- Mountain Lake (a very large window) ------------------------------------
/** Big windows need full sheets: 12 × 12 in, with enough of each to cut the whole design and one spare. */
export function mountainLakeGlass(): GlassSheet[] {
  const s = (key: string, name: string, color: string, type: GlassSheet['type'], quantity: number): GlassSheet => ({ id: `g12_${key}`, name: `${name} 12 × 12`, color, type, width: 12, height: 12, quantity, grain: 'none' })
  return [
    s('sun', 'Sunflower', '#f4c430', 'opalescent', 4),
    s('amber', 'Amber', '#e8982a', 'cathedral', 5),
    s('peach', 'Peach', '#f2a98a', 'opalescent', 5),
    s('rose', 'Rose', '#d98aa8', 'wispy', 8),
    s('lilac', 'Lilac', '#a78cc9', 'wispy', 5),
    s('sky', 'Evening Blue', '#6f9bd1', 'wispy', 4),
    s('snow', 'Snow White', '#f3f3ee', 'opalescent', 2),
    s('slate', 'Slate Blue', '#7a8fb5', 'streaky', 5),
    s('cobalt', 'Deep Cobalt', '#2f4a8a', 'cathedral', 4),
    s('violet', 'Dusk Violet', '#6b5596', 'cathedral', 2),
    s('teal', 'Lake Teal', '#2f8a99', 'streaky', 4),
    s('leaf', 'Meadow Green', '#6f9a3c', 'streaky', 4),
    s('moss', 'Moss', '#4a6b2a', 'opalescent', 5),
    s('pine', 'Pine Green', '#1f5a41', 'cathedral', 6),
    s('bark', 'Bark Brown', '#6b4226', 'streaky', 2),
  ]
}

/** A peak in two slopes either side of a curved ridge, each cut into bands. The bands step at the ridge, so joints never cross. */
function mountain(s: Scene, peak: Pt, left: Pt, right: Pt, ridgeFoot: Pt, bands: { left: number[]; right: number[] }, paint: (band: number, side: 'left' | 'right') => string) {
  const ridge = sag(peak, ridgeFoot, 0.7)
  const inside: LeadLine[] = [ridge]
  for (const [foot, stops] of [[left, bands.left], [right, bands.right]] as const) {
    let prev = 0
    ;[...stops, 1].forEach((t, k) => {
      const m0 = pointAt(ridge, prev)
      const m1 = pointAt(ridge, t)
      const a0 = mid(peak, foot, prev)
      const a1 = mid(peak, foot, t)
      if (t < 1) inside.push(line(m1, a1))
      // each band has one more piece than the band above
      for (let i = 1; i <= k; i++) inside.push(line(mid(m0, a0, i / (k + 1)), mid(m1, a1, i / (k + 1))))
      prev = t
    })
  }
  s.cover([line(left, peak), line(peak, right), line(right, left)], (p) => {
    const t = (p.y - peak.y) / (left.y - peak.y)
    const side = p.x < pointAt(ridge, t).x ? 'left' : 'right'
    return paint(bands[side].filter((b) => t > b).length, side)
  }, inside)
}

/** A pine in tiers, with a tie line out from every branch tip. */
function pine(s: Scene, x: number, top: number, foot: number, halfWidth: number, tiers: number, tips: { left: number[]; right: number[]; top: number }) {
  const h = foot - top
  const y = (k: number) => top + h * (k / tiers) ** 0.88
  const reach = (k: number) => halfWidth * (0.3 + 0.7 * (k / tiers))
  s.cover([line(P(x - 0.9, foot - 1), P(x + 0.9, foot - 1)), line(P(x + 0.9, foot - 1), P(x + 1.1, foot + 6)), line(P(x + 1.1, foot + 6), P(x - 1.1, foot + 6)), line(P(x - 1.1, foot + 6), P(x - 0.9, foot - 1))], 'g12_bark')
  const ends: [Pt, number][] = []
  for (let k = tiers; k >= 1; k--) {
    const b = reach(k)
    const a = k === 1 ? 0 : reach(k - 1) * 0.55
    const tl = P(x - b, y(k))
    const tr = P(x + b, y(k))
    const nl = P(x - a, y(k - 1))
    const nr = P(x + a, y(k - 1))
    const loop = [line(nl, tl), sag(tl, tr, 0.5), line(tr, nr)]
    if (a) loop.push(sag(nr, nl, -0.5 * (a / reach(k - 1))))
    // a stem line down the wider tiers, wandering so the joints don't line up
    const stem = k % 2 ? 0.55 : -0.55
    s.cover(loop, 'g12_pine', k > 1 ? [line(P(x + stem, y(k - 1) - 1), P(x + stem * 1.6, y(k) + 1))] : [])
    ends.push([tl, 180 - tips.left[k - 1]], [tr, tips.right[k - 1]])
  }
  for (const [p, deg] of ends) s.tie(p, deg)
  s.tie(P(x, top), tips.top)
}

/**
 * 6 × 4 ft: sunset behind mountains, across a lake, between two pines. The
 * joint positions and tie angles are tuned so no piece comes out a sliver.
 */
export function mountainLake(): Project {
  const W = 72
  const H = 48
  const sun = P(43, 20)
  const fromSun = (p: Pt) => Math.hypot(p.x - sun.x, p.y - sun.y)
  const rings = [4.33, 10, 16.06, 25, 33, 40.86, 51.93]
  /** between one ring and the next: degrees between joints, and where they start */
  const rays = [[20, -3.48], [20, 6.35], [20, -0.49], [15, 11.07], [12, 9], [10, 4.91]]
  // sky: rings of light round the sun, joints staggered from ring to ring
  const skyGlass = ['sun', 'amber', 'peach', 'rose', 'lilac', 'sky', 'sky']
  const s = new Scene(W, H, (p) => {
    const ring = rings.findIndex((r) => fromSun(p) < r)
    return `g12_${ring < 0 ? 'sky' : skyGlass[ring]}`
  })
  s.add(...rings.flatMap((r) => circle(sun, r)))
  rays.forEach(([step, start], i) => {
    for (let a = 0; a < 360; a += step) s.add(line(polar(sun, rings[i], a + start), polar(sun, rings[i + 1], a + start)))
  })
  // mountains, far to near
  mountain(s, P(51, 21.5), P(38, 32), P(64, 32), P(52, 32), { left: [0.5], right: [0.6] }, (_, side) => (side === 'left' ? 'g12_lilac' : 'g12_violet'))
  s.tie(P(51, 21.5), -119)
  const snowy = (lit: 'left' | 'right') => (band: number, side: 'left' | 'right') => (band === 0 ? 'g12_snow' : side === lit ? 'g12_slate' : 'g12_cobalt')
  mountain(s, P(24.8, 8.8), P(3.5, 32), P(43.8, 32), P(28.1, 32), { left: [0.3, 0.42], right: [0.22, 0.65] }, snowy('right'))
  s.tie(P(24.8, 8.8), -90)
  mountain(s, P(63.3, 11.95), P(46.2, 32), P(84, 32), P(65.5, 32), { left: [0.26, 0.54], right: [0.28, 0.74] }, snowy('left'))
  s.tie(P(63.3, 11.95), -124)
  // lake: ripples, with the sun's path across it
  const ripple = (y: number, a: number, ph: number) => through(Array.from({ length: 9 }, (_, i) => P(-4 + i * 10, y + a * Math.sin(i * 1.9 + ph))))
  const ripples = [ripple(30, 0.25, 0), ripple(33.4, 0.35, 1), ripple(36.8, 0.4, 2.2)]
  const lakeInside = [...ripples[1], ...ripples[2]]
  ripples.forEach((r, k) => {
    for (let x = [2.25, 1.47, 0][k]; x < W; x += 9) if (x > 0) lakeInside.push(sag(P(x, heightAt(r, x)), P(x + 0.5, k < 2 ? heightAt(ripples[k + 1], x + 0.5) : 48), 0.15))
  })
  const band = (left: LeadLine[]) => [...left, line(left[left.length - 1].p1, P(76, 60)), line(P(76, 60), P(-4, 60)), line(P(-4, 60), left[0].p0)]
  s.cover(band(ripples[0]), (p) => {
    const d = Math.abs(p.x - sun.x)
    return d < 5 ? 'g12_sun' : d < 11 ? 'g12_amber' : d < 20 ? 'g12_rose' : 'g12_teal'
  }, lakeInside)
  // meadow
  const bank = through([P(-4, 38), P(14, 39.5), P(30, 42), P(46, 41.2), P(60, 38.8), P(76, 38.5)])
  const fold = through([P(-4, 44.5), P(12, 43.8), P(28, 45.5), P(44, 45), P(60, 43), P(76, 44.2)])
  const joints = (from: LeadLine[], to: LeadLine[] | null, x0: number, lean: number) => {
    const out: LeadLine[] = []
    for (let x = x0; x < W; x += 8) out.push(sag(P(x, heightAt(from, x)), P(x + lean, to ? heightAt(to, x + lean) : H + 2), 0.25))
    return out
  }
  s.cover(band(bank), 'g12_leaf', joints(bank, fold, 4.26, 1.5))
  // pines either side, rooted behind the front of the meadow
  pine(s, 9.35, 5, 41.06, 6.78, 6, { left: [-3, -23, -9, -26, -37, 44], right: [-12, -9, -24, 37, -24, 28], top: -109 })
  pine(s, 64.3, 15.13, 39.76, 5.17, 5, { left: [-28, 34, 35, -2, 58], right: [44, -35, 36, -5, 54], top: -50 })
  s.cover(band(fold), 'g12_moss', joints(fold, null, 6.05, -1))
  return s.project('Mountain Lake (very large window)')
}
