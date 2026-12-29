/** Ready-drawn shapes to place in a design. Every one is closed, and made of pieces that can be cut. */
import { KAPPA, pointAt } from '../geometry/shapes'
import type { LeadLine, PaintStroke, Pt } from './types'

type Line = Omit<LeadLine, 'id'>
export type Starter = { id: string; name: string; words: string; lines: LeadLine[]; paint?: Omit<PaintStroke, 'id'>[] }

const P = (x: number, y: number): Pt => ({ x, y })
const polar = (r: number, deg: number, c = P(0, 0)): Pt => P(c.x + r * Math.cos((deg * Math.PI) / 180), c.y + r * Math.sin((deg * Math.PI) / 180))

/** M, L, C and Z, with everything in absolute numbers. */
function path(d: string): Line[] {
  const out: Line[] = []
  let at = P(0, 0)
  let start = at
  for (const [, cmd, rest] of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
    const n = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    const step = cmd === 'C' ? 6 : 2
    if (cmd === 'Z') {
      out.push({ p0: at, p1: start })
      at = start
    }
    for (let i = 0; i + step <= n.length; i += step) {
      const p = P(n[i + step - 2], n[i + step - 1])
      if (cmd === 'M') start = p
      else out.push({ p0: at, p1: p, ...(cmd === 'C' ? { c1: P(n[i], n[i + 1]), c2: P(n[i + 2], n[i + 3]) } : {}) })
      at = p
    }
  }
  return out
}
const mirror = (ls: Line[]): Line[] => {
  const f = (p: Pt) => P(-p.x, p.y)
  return ls.map((l) => ({ p0: f(l.p0), p1: f(l.p1), ...(l.c1 && l.c2 ? { c1: f(l.c1), c2: f(l.c2) } : {}) }))
}
const twice = (d: string) => [...path(d), ...mirror(path(d))]
/** A place along a line. */
const from = (l: Line, t: number): Pt => pointAt(l as LeadLine, t)
const curve = (p0: Pt, c1: Pt, c2: Pt, p1: Pt): Line => ({ p0, c1, c2, p1 })

/** Part of a circle, in pieces of no more than 45 degrees. */
function arc(r: number, a0: number, a1: number, c = P(0, 0)): Line[] {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 45 - 1e-9))
  return Array.from({ length: n }, (_, i) => {
    const [s, e] = [a0 + ((a1 - a0) * i) / n, a0 + ((a1 - a0) * (i + 1)) / n]
    const k = (4 / 3) * Math.tan((((e - s) / 4) * Math.PI) / 180) * r
    const [p0, p1] = [polar(r, s, c), polar(r, e, c)]
    const t = (a: number, d: number) => P(-Math.sin((a * Math.PI) / 180) * k * d, Math.cos((a * Math.PI) / 180) * k * d)
    const [u, v] = [t(s, 1), t(e, -1)]
    return curve(p0, P(p0.x + u.x, p0.y + u.y), P(p1.x + v.x, p1.y + v.y), p1)
  })
}
const around = (n: number, make: (deg: number, i: number) => Line[]) => Array.from({ length: n }, (_, i) => make((360 / n) * i - 90, i)).flat()

function daisy(): Line[] {
  const n = 8
  return around(n, (a) => {
    const [s, e] = [a - 180 / n, a + 180 / n]
    const tip = polar(2.1, a)
    return [...arc(0.7, s, e), curve(polar(0.7, s), polar(1.3, s - 1), polar(2.05, a - 17), tip), curve(tip, polar(2.05, a + 17), polar(1.3, e + 1), polar(0.7, e))]
  })
}

function rose(): Line[] {
  const heart = [...around(3, (a) => arc(0.55, a, a + 120))]
  const swirl = (r0: number, a0: number, r1: number, a1: number) => curve(polar(r0, a0), polar(r0 + (r1 - r0) * 0.45, a0 - 4), polar(r1 - (r1 - r0) * 0.25, a1 - 14), polar(r1, a1))
  // each ring is broken wherever a petal of the next one starts
  const cuts = [...[0, 1, 2].map((i) => 30 + i * 120), ...[0, 1, 2, 3, 4].map((i) => 6 + i * 72)].sort((p, q) => p - q)
  const ring = cuts.flatMap((a, i) => arc(1.2, a, i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + 360))
  const inner = [0, 1, 2].map((i) => swirl(0.55, i * 120 - 12, 1.2, 30 + i * 120))
  const outer = [0, 1, 2, 3, 4].flatMap((i) => {
    const [s, e] = [30 + i * 72, 102 + i * 72]
    return [swirl(1.2, 6 + i * 72, 1.95, s), curve(polar(1.95, s), polar(2.35, s + 16), polar(2.35, e - 16), polar(1.95, e))]
  })
  return [...heart, ...ring, ...inner, ...outer]
}

const sun = () => around(12, (a) => [...arc(0.95, a - 15, a + 15), { p0: polar(0.95, a - 15), p1: polar(2.1, a) }, { p0: polar(2.1, a), p1: polar(0.95, a + 15) }])

/** Three interlaced loops: each band goes over the next one and under the one before. */
function triquetra(): Line[] {
  const [d, r, w] = [0.9, 1.5, 0.21]
  const mid = [0, 1, 2].map((k) => polar(d, 90 + k * 120))
  /** where two circles meet: the far point (the tips) or the near one (the crossings) */
  const meet = (i: number, ri: number, j: number, rj: number, far: boolean): Pt => {
    const [a, b] = [mid[i], mid[j]]
    const L = Math.hypot(b.x - a.x, b.y - a.y)
    const u = (L * L + ri * ri - rj * rj) / (2 * L)
    const h = Math.sqrt(ri * ri - u * u)
    const [ex, ey] = [(b.x - a.x) / L, (b.y - a.y) / L]
    const two = [1, -1].map((s) => P(a.x + ex * u - ey * h * s, a.y + ey * u + ex * h * s))
    const near = (p: Pt) => Math.hypot(p.x, p.y)
    return (near(two[0]) > near(two[1])) === far ? two[0] : two[1]
  }
  const turn = (c: Pt, p: Pt) => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI
  return [0, 1, 2].flatMap((k) => {
    const [j, l] = [(k + 1) % 3, (k + 2) % 3]
    const sides = [r + w, r - w].flatMap((rad) => {
      // round from the tip shared with j to the tip shared with l, by way of the middle of the knot
      const t = (p: Pt) => ((turn(mid[k], p) - middle + 540) % 360) - 180
      const middle = turn(mid[k], P(0, 0))
      const ends = [t(meet(k, rad, j, rad, true)), t(meet(k, rad, l, rad, true))]
      // this band passes under l's
      const gap = [r - w, r + w].map((other) => t(meet(k, rad, l, other, false)))
      const dir = Math.sign(ends[1] - ends[0])
      const [g0, g1] = gap.sort((p, q) => (p - q) * dir)
      return [...arc(rad, middle + ends[0], middle + g0, mid[k]), ...arc(rad, middle + g1, middle + ends[1], mid[k])]
    })
    return [...sides, { p0: meet(k, r + w, j, r + w, true), p1: meet(k, r - w, j, r - w, true) }]
  })
}

function tulip(): Line[] {
  const petal = path('M0 .9 C.95 .5 .9 -1 0 -2')[0]
  const join = from(petal, 0.62)
  const side: Line[] = [curve(join, P(join.x + 0.25, join.y - 0.5), P(1.05, -1.7), P(1.45, -1.9)), curve(P(1.45, -1.9), P(1.9, -0.4), P(1.5, 0.9), P(0.22, 0.98))]
  const leaf = path('M.22 2.9 C1.3 2.7 1.7 1.8 1.6 1 C1 1.3 .4 1.8 .22 2.3')
  const right = [petal, ...side, ...path('M0 .9 L.22 .98 L.22 2.3 L.22 2.9 L0 2.9'), ...leaf]
  return [...right, ...mirror(right)]
}

function lotus(): Line[] {
  const middle = path('M0 1 C.95 .4 .8 -.9 0 -1.7')[0]
  const a = from(middle, 0.55)
  const second: Line[] = [curve(a, P(a.x + 0.2, a.y - 0.4), P(1.1, -1.1), P(1.45, -1.25)), curve(P(1.45, -1.25), P(1.65, -0.1), P(1.1, 0.8), P(0, 1))]
  const b = from(second[1], 0.42)
  const third: Line[] = [curve(b, P(b.x + 0.3, b.y - 0.25), P(2.1, -0.4), P(2.5, -0.35)), curve(P(2.5, -0.35), P(2.2, 0.7), P(1.2, 1.15), P(0, 1))]
  const right = [middle, ...second, ...third]
  return [...right, ...mirror(right)]
}

function butterfly(): Line[] {
  const up = path('M.2 -.75 C.7 -2 2.5 -2.3 2.5 -1.1 C2.5 -.4 1.2 0 .2 .05')
  const low = path('M.2 .05 C1.3 .1 2.1 .7 1.7 1.5 C1.3 2.1 .5 1.4 .2 .75')
  const vein = curve(P(0.2, -0.4), P(0.9, -0.8), P(1.5, -0.7), from(up[1], 0.45))
  const right = [...up, ...low, vein, ...path('M0 -1.15 C.15 -1.1 .2 -.95 .2 -.75 L.2 -.4 L.2 .05 L.2 .75 C.2 1.05 .1 1.25 0 1.4')]
  return [...right, ...mirror(right)]
}

function fish(): Line[] {
  const back = path('M-2 0 C-1.3 -1.3 .5 -1.3 1.3 0')[0]
  const belly = path('M-2 0 C-1.3 1.3 .5 1.3 1.3 0')[0]
  const gill = [from(back, 0.32), from(belly, 0.32)]
  const stripe = [from(back, 0.66), from(belly, 0.66)]
  return [back, belly, curve(gill[0], P(gill[0].x + 0.35, -0.3), P(gill[0].x + 0.35, 0.3), gill[1]), curve(stripe[0], P(stripe[0].x + 0.3, -0.3), P(stripe[0].x + 0.3, 0.3), stripe[1]), ...path('M1.3 0 L2.4 -1 C2.15 -.35 2.15 .35 2.4 1 Z')]
}

function dragonfly(): Line[] {
  const right = [
    ...path('M0 -1.7 C.3 -1.7 .35 -1.35 .25 -1.15 L0 -1.15'),
    ...path('M.25 -1.15 L.25 -.7 L.25 -.35 L.25 .1 L0 .1'),
    ...path('M.25 .1 C.22 1 .2 1.7 0 2.4'),
    ...path('M.25 -1.15 C1 -1.75 2.6 -1.9 2.75 -1.35 C2.8 -.85 1.2 -.75 .25 -.7'),
    ...path('M.25 -.35 C1.2 -.5 2.5 -.1 2.35 .4 C2.1 .8 .9 .35 .25 .1'),
  ]
  return [...right, ...mirror(right)]
}

function bird(): Line[] {
  const back = path('M-.5 -.95 C-.1 -.45 .8 -.35 1.5 .1')[0]
  const belly = path('M1.2 .75 C.4 1.6 -1.3 1.6 -1.6 .45')[0]
  const neck = curve(P(-0.5, -0.95), P(-0.5, -0.5), P(-1, 0.1), P(-1.6, 0.45))
  const root = P(1.35, 0.425)
  return [
    ...path('M-1.72 -.75 L-2.4 -.5 L-1.72 -.35'),
    ...path('M-1.72 -.35 L-1.72 -.75 C-1.65 -1.5 -.8 -1.55 -.5 -.95'),
    ...path('M-1.72 -.35 C-1.7 -.1 -1.68 .2 -1.6 .45'),
    neck,
    back,
    belly,
    ...path('M1.5 .1 L2.9 .35 L2.75 1 L1.2 .75'),
    ...path('M1.5 .1 L1.35 .425 L1.2 .75'),
    curve(from(neck, 0.45), P(-0.6, 0.9), P(0.5, 0.95), root),
  ]
}

function boat(): Line[] {
  return [...path('M-2 1 L-1.45 1 L0 1 L1.6 1 L2 1 C1.8 1.6 1.4 1.9 1 1.9 L-1.1 1.9 C-1.5 1.85 -1.85 1.5 -2 1'), ...path('M0 -2.1 L0 1'), ...path('M0 -2.1 C.9 -1.2 1.5 -.1 1.6 1'), ...path('M0 -2.1 C-.3 -.9 -.8 .2 -1.45 1')]
}

const tree = () => twice('M0 -2.3 L.85 -.95 L0 -.95 M.85 -.95 L1.25 .2 L0 .2 M1.25 .2 L1.65 1.4 L.3 1.4 L0 1.4 M.3 1.4 L.3 2.1 L0 2.1')

const fleur = () => twice('M0 -2.3 C.85 -1.4 .75 -.4 .4 .5 L0 .5 M.4 .5 C.55 -.5 1 -1.15 1.7 -1.05 C2.35 -.9 2.3 .05 1.6 .1 C1.6 -.35 1.25 -.4 1.1 0 C1 .25 .95 .35 .95 .5 L.4 .5 M.95 .5 L.95 .95 L.4 .95 L0 .95 M.4 .95 C.5 1.5 .3 1.9 0 2.3 M.95 .95 C1.05 1.25 1.2 1.4 1.5 1.45 C1.25 1.95 .65 1.75 .42 1.3')

const stroke = (width: number, ...pts: number[]): Omit<PaintStroke, 'id'> => ({ width, pts: Array.from({ length: pts.length / 2 }, (_, i) => P(pts[2 * i], pts[2 * i + 1])) })
const pair = (width: number, ...pts: number[]) => [stroke(width, ...pts), stroke(width, ...pts.map((v, i) => (i % 2 ? v : -v)))]

const moon = (): Line[] => {
  const tips = [P(0.75, -1.85), P(0.75, 1.85)]
  return [curve(tips[0], P(-2.35, -2.1), P(-2.35, 2.1), tips[1]), curve(tips[1], P(-0.75, 1.15), P(-0.75, -1.15), tips[0])].flatMap((l) => {
    // in two halves, so the crescent isn't one long curl
    const m = from(l, 0.5)
    const k = 0.5
    const lerp = (a: Pt, b: Pt) => P(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)
    const [ab, bc, cd] = [lerp(l.p0, l.c1!), lerp(l.c1!, l.c2!), lerp(l.c2!, l.p1)]
    return [curve(l.p0, ab, lerp(ab, bc), m), curve(m, lerp(bc, cd), cd, l.p1)]
  })
}
const moonHalves = (): Line[] => {
  const m = moon()
  return [...m, { p0: m[0].p1, p1: m[2].p1 }]
}

const mushroom = (): Line[] => [...path(`M-1.9 0 C-1.8 ${-1.9 * KAPPA * 1.6} -.9 -1.9 0 -1.9 C.9 -1.9 1.8 ${-1.9 * KAPPA * 1.6} 1.9 0`), ...path('M-1.9 0 L-.5 0 L.5 0 L1.9 0 M-.5 0 C-.45 .8 -.6 1.4 -.7 1.8 L.7 1.8 C.6 1.4 .45 .8 .5 0'), ...path('M-.5 0 C-.7 -.7 -.5 -1.4 0 -1.9 M.5 0 C.7 -.7 .5 -1.4 0 -1.9')]

const list: [string, string, string, Line[], Omit<PaintStroke, 'id'>[]?][] = [
  ['leaf', 'Leaf', 'plant nature', [...twice('M0 -2 C1.35 -1.1 1.3 .8 0 2'), ...path('M0 -2 L0 2')], [...pair(0.05, 0.08, -0.7, 0.35, -0.95, 0.52, -1.15), ...pair(0.05, 0.08, 0.05, 0.45, -0.25, 0.7, -0.5), ...pair(0.05, 0.08, 0.8, 0.45, 0.45, 0.72, 0.15)]],
  ['tulip', 'Tulip', 'flower plant', tulip()],
  ['daisy', 'Daisy', 'flower plant', daisy()],
  ['rose', 'Rose', 'flower plant', rose()],
  ['lotus', 'Lotus', 'flower water lily plant', lotus()],
  ['heart', 'Heart', 'love valentine', [...twice('M0 -1.1 C.35 -2.1 2.1 -2 2 -.5 C1.9 .6 .8 1.3 0 2'), ...path('M0 -1.1 L0 2')]],
  ['butterfly', 'Butterfly', 'insect animal', butterfly(), [...pair(0.06, 1.7, -1.4, 1.95, -1.55, 2.1, -1.35, 1.9, -1.15, 1.7, -1.4), ...pair(0.05, 0.6, 0.5, 1, 0.85, 1.3, 1.2)]],
  ['bird', 'Bird', 'songbird animal', bird(), [stroke(0.16, -1.3, -0.8), stroke(0.05, -0.1, -0.1, 0.35, 0.1, 0.9, 0.25), stroke(0.05, -0.2, 0.25, 0.25, 0.4, 0.8, 0.45)]],
  ['fish', 'Fish', 'sea animal', fish(), [stroke(0.16, -1.5, -0.15), stroke(0.05, -0.55, -0.4, -0.35, -0.2, -0.55, 0), stroke(0.05, -0.2, 0, 0, 0.2, -0.2, 0.4)]],
  ['dragonfly', 'Dragonfly', 'insect animal', dragonfly(), [...pair(0.04, 0.5, -1.05, 1.4, -1.25, 2.4, -1.35), ...pair(0.04, 0.5, -0.1, 1.3, 0.05, 2, 0.25)]],
  ['fleur', 'Fleur-de-lis', 'lily french heraldic', fleur()],
  ['knot', 'Celtic knot', 'triquetra irish trinity interlace', triquetra()],
  ['sun', 'Sun', 'sky rays', sun()],
  ['moon', 'Moon', 'sky crescent night', moonHalves()],
  ['tree', 'Fir tree', 'christmas pine evergreen plant', tree()],
  ['mushroom', 'Mushroom', 'toadstool plant', mushroom()],
  ['boat', 'Sailing boat', 'ship sea', boat()],
]

export const STARTERS: Starter[] = list.map(([id, name, words, lines, paint]) => ({ id, name, words, lines: lines.map((l, i) => ({ ...l, id: `${id}${i}` })), ...(paint ? { paint } : {}) }))
