/** Simple shapes to place in a design, from straight lines and arcs. Every one is closed, and made of pieces that can be cut. */
import { pointAt } from '../geometry/shapes'
import type { LeadLine, Pt } from './types'

type Line = Omit<LeadLine, 'id'>
export type Starter = { id: string; name: string; words: string; lines: LeadLine[] }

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
const twice = (d: string) => [...path(d), ...mirror(path(d).filter((l) => l.p0.x || l.p1.x || l.c1))]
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

/** A round flower: petals side by side, each ending in a half circle. */
function daisy(): Line[] {
  const [n, r] = [6, 1.35]
  const half = r * Math.sin(Math.PI / n)
  return around(n, (a) => [...arc(0.7, a - 30, a + 30), ...arc(half, a - 90, a + 90, polar(r * Math.cos(Math.PI / n), a)), { p0: polar(0.7, a + 30), p1: polar(r, a + 30) }])
}

/** A circle of five petals turning round a small one. */
const rose = () => around(5, (a) => [...arc(0.6, a, a + 72), ...arc(1.9, a + 50, a + 122), curve(polar(0.6, a), polar(1.1, a), polar(1.6, a + 20), polar(1.9, a + 50))])

const sun = () => around(8, (a) => [...arc(1, a - 22.5, a + 22.5), { p0: polar(1, a - 22.5), p1: polar(2.1, a) }, { p0: polar(2.1, a), p1: polar(1, a + 22.5) }])

const star = () => around(5, (a) => [{ p0: polar(0.85, a - 36), p1: polar(2.1, a) }, { p0: polar(2.1, a), p1: polar(0.85, a + 36) }, { p0: P(0, 0), p1: polar(0.85, a + 36) }])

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

const tulip = () => twice('M0 -1.9 L.65 -1 L1.3 -1.9 L1.3 -.4 C1.3 .4 .8 .9 .2 .9 L0 .9 M.65 -1 L.2 .9 L.2 2.4 L0 2.4')

function lotus(): Line[] {
  const middle = path('M0 1.1 C1 .4 1 -.8 0 -1.5')[0]
  const a = from(middle, 0.5)
  const right = [middle, curve(a, P(a.x + 0.4, a.y - 0.3), P(1.4, -0.7), P(2, -0.7)), curve(P(2, -0.7), P(2, 0.4), P(1.2, 1.1), P(0, 1.1))]
  return [...right, ...mirror(right)]
}

const butterfly = () => twice('M0 -1.2 L.2 -.8 L1.7 -1.7 C2.4 -1.2 2.4 -.4 1.8 0 L.2 0 M.2 -.8 L.2 0 L.2 .8 L0 1.2 M1.8 0 C2 .8 1.6 1.5 1.1 1.5 L.2 .8')

function fish(): Line[] {
  const back = path('M-2 0 C-1.2 -1.4 .5 -1.4 1.3 0')[0]
  const belly = path('M-2 0 C-1.2 1.4 .5 1.4 1.3 0')[0]
  return [back, belly, { p0: from(back, 0.35), p1: from(belly, 0.35) }, ...path('M1.3 0 L2.3 -1 L2.3 1 Z')]
}

const dragonfly = () => twice('M0 -1.8 C.25 -1.8 .35 -1.6 .25 -1.3 L0 -1.3 M.25 -1.3 L.25 -.7 L.25 -.5 L.25 .1 L0 2.3 M.25 -1.3 L2 -1.7 C2.7 -1.6 2.7 -1 2 -.9 L.25 -.7 M.25 -.5 L1.7 -.4 C2.3 -.2 2.3 .3 1.7 .4 L.25 .1')

/** A half circle for the body, an arch for the head, a beak and a tail. */
const bird = (): Line[] => [
  ...arc(1.4, 0, 180),
  ...arc(0.55, 180, 360, P(-0.85, -0.6)),
  ...path('M-1.4 0 L-.3 0 L.4 0 L1.4 0 M-1.4 -.6 L-1.4 -.15 L-1.4 0 M-.3 -.6 L-.3 0 M-1.4 -.6 L-2.1 -.35 L-1.4 -.15 M.4 0 L1.6 -1 L2.5 -1 L1.4 0'),
]

const boat = () => path('M0 -2 L0 .8 M0 -2 L1.7 .8 M0 -1.3 L-1.3 .8 M-2 .8 L-1.3 .8 L0 .8 L1.7 .8 L2 .8 L1.3 1.8 L-1.3 1.8 Z')

const tree = () => twice('M0 -2.3 L.85 -.95 L0 -.95 M.85 -.95 L1.25 .2 L0 .2 M1.25 .2 L1.65 1.4 L.3 1.4 L0 1.4 M.3 1.4 L.3 2.1 L0 2.1')

const fleur = () => twice('M0 -2.2 C.9 -1.3 .8 -.4 .4 .5 L0 .5 M.4 .5 L.6 .5 C.8 -.4 1.2 -1 1.9 -.9 C1.4 -.6 1.2 0 1.1 .5 L.6 .5 M1.1 .5 L1.1 1 L.5 1 L0 1 M.5 1 L0 2.1')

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

const mushroom = (): Line[] => [...arc(1.8, 180, 360), ...path('M-1.8 0 L-.5 0 L.5 0 L1.8 0 M-.5 0 L-.7 1.7 L.7 1.7 L.5 0')]

const gem = () => twice('M0 -1.3 L.8 -1.3 L1.9 -.3 L.7 -.3 L0 -.3 M.8 -1.3 L.7 -.3 L0 1.9 L1.9 -.3')

const list: [string, string, string, Line[]][] = [
  ['heart', 'Heart', 'love valentine', twice('M0 -.9 C0 -1.45 .45 -1.9 1 -1.9 C1.55 -1.9 2 -1.45 2 -.9 C2 -.6 1.9 -.4 1.7 -.15 L0 1.9 M0 -.9 L0 1.9')],
  ['star', 'Star', 'sky christmas', star()],
  ['gem', 'Diamond', 'jewel gem facets', gem()],
  ['drop', 'Raindrop', 'water tear', [...twice('M0 -2 C.4 -1 1.2 -.2 1.2 .6 C1.2 1.3 .7 1.8 0 1.8')]],
  ['leaf', 'Leaf', 'plant nature', [...twice('M0 -2 C1.4 -1 1.4 1 0 2'), ...path('M0 -2 L0 2')]],
  ['tulip', 'Tulip', 'flower plant', tulip()],
  ['daisy', 'Daisy', 'flower plant', daisy()],
  ['rose', 'Rose', 'flower plant', rose()],
  ['lotus', 'Lotus', 'flower water lily plant', lotus()],
  ['tree', 'Fir tree', 'christmas pine evergreen plant', tree()],
  ['mushroom', 'Mushroom', 'toadstool plant', mushroom()],
  ['butterfly', 'Butterfly', 'insect animal', butterfly()],
  ['dragonfly', 'Dragonfly', 'insect animal', dragonfly()],
  ['bird', 'Bird', 'songbird animal', bird()],
  ['fish', 'Fish', 'sea animal', fish()],
  ['sun', 'Sun', 'sky rays', sun()],
  ['moon', 'Moon', 'sky crescent night', moonHalves()],
  ['boat', 'Sailing boat', 'ship sea', boat()],
  ['fleur', 'Fleur-de-lis', 'lily french heraldic', fleur()],
  ['knot', 'Celtic knot', 'triquetra irish trinity interlace', triquetra()],
]

export const STARTERS: Starter[] = list.map(([id, name, words, lines]) => ({ id, name, words, lines: lines.map((l, i) => ({ ...l, id: `${id}${i}` })) }))
