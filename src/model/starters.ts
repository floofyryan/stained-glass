/** Basic geometric shapes to place in a design. Every one is closed, and made of pieces that can be cut. */
import { boxOf, middleOf, moveBy } from '../geometry/arrange'
import { ellipseLines, transformLine } from '../geometry/shapes'
import type { LeadLine, Pt } from './types'

type Line = Omit<LeadLine, 'id'>
export type Starter = { id: string; name: string; words: string; lines: LeadLine[] }

const P = (x: number, y: number): Pt => ({ x, y })
const polar = (r: number, deg: number): Pt => P(r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180))

/** Straight lines from corner to corner and back to the start: x, y, x, y... */
const corners = (...n: number[]): Line[] => {
  const pts = Array.from({ length: n.length / 2 }, (_, i) => P(n[2 * i], n[2 * i + 1]))
  return pts.map((p0, i) => ({ p0, p1: pts[(i + 1) % pts.length] }))
}
const line = (x0: number, y0: number, x1: number, y1: number): Line => ({ p0: P(x0, y0), p1: P(x1, y1) })
const curve = (p0: Pt, c1: Pt, c2: Pt, p1: Pt): Line => ({ p0, c1, c2, p1 })

/** Every side the same, standing on a flat one. */
const regular = (n: number): Line[] => corners(...Array.from({ length: n }, (_, i) => polar(2, 90 + 180 / n + (360 / n) * i)).flatMap((p) => [p.x, p.y]))
/** A quarter of a circle, clockwise from this angle. */
const quarter = (r: number, from: number): Line => {
  const k = (4 / 3) * Math.tan(Math.PI / 8) * r
  const [p0, p1, t0, t1] = [polar(r, from), polar(r, from + 90), polar(k, from + 90), polar(k, from)]
  return curve(p0, P(p0.x + t0.x, p0.y + t0.y), P(p1.x + t1.x, p1.y + t1.y), p1)
}
const oval = (rx: number, ry: number): Line[] => ellipseLines(P(0, 0), rx, ry, () => '')

/** Five kites meeting in the middle: in one piece its inside corners couldn't be cut. */
const star = (): Line[] =>
  [0, 1, 2, 3, 4].flatMap((i) => {
    const a = i * 72 - 90
    const [before, tip, after] = [polar(0.85, a - 36), polar(2.1, a), polar(0.85, a + 36)]
    return [{ p0: before, p1: tip }, { p0: tip, p1: after }, { p0: P(0, 0), p1: after }]
  })

const list: [string, string, string, Line[]][] = [
  ['square', 'Square', 'box', corners(-1.6, -1.6, 1.6, -1.6, 1.6, 1.6, -1.6, 1.6)],
  ['rectangle', 'Rectangle', 'oblong box', corners(-2, -1.2, 2, -1.2, 2, 1.2, -2, 1.2)],
  ['circle', 'Circle', 'round', oval(1.8, 1.8)],
  ['oval', 'Oval', 'ellipse round', oval(2, 1.3)],
  ['triangle', 'Triangle', 'three sides', regular(3)],
  ['right', 'Right triangle', 'corner three sides', corners(-1.6, -1.6, 1.6, 1.6, -1.6, 1.6)],
  ['diamond', 'Diamond', 'rhombus lozenge', corners(0, -2, 1.3, 0, 0, 2, -1.3, 0)],
  ['kite', 'Kite', 'four sides', corners(0, -2, 1.3, -0.7, 0, 2, -1.3, -0.7)],
  ['parallelogram', 'Parallelogram', 'slanted four sides', corners(-1.1, -1.1, 2, -1.1, 1.1, 1.1, -2, 1.1)],
  ['trapezoid', 'Trapezoid', 'trapezium four sides', corners(-1.1, -1.1, 1.1, -1.1, 2, 1.1, -2, 1.1)],
  ['pentagon', 'Pentagon', 'five sides', regular(5)],
  ['hexagon', 'Hexagon', 'six sides', regular(6)],
  ['octagon', 'Octagon', 'eight sides', regular(8)],
  ['half', 'Half circle', 'semicircle round', [quarter(1.9, 180), quarter(1.9, 270), line(1.9, 0, -1.9, 0)]],
  ['quarter', 'Quarter circle', 'fan wedge', [quarter(3, 270), line(3, 0, 0, 0), line(0, 0, 0, -3)]],
  ['arch', 'Arch', 'window door round top', [quarter(1.3, 180), quarter(1.3, 270), line(1.3, 0, 1.3, 2), line(1.3, 2, -1.3, 2), line(-1.3, 2, -1.3, 0)]],
  ['pointed', 'Pointed oval', 'vesica almond', [curve(P(0, -2), P(1.5, -1), P(1.5, 1), P(0, 2)), curve(P(0, 2), P(-1.5, 1), P(-1.5, -1), P(0, -2))]],
  ['teardrop', 'Teardrop', 'drop', [curve(P(0, -2), P(0.4, -1), P(1.2, -0.2), P(1.2, 0.6)), curve(P(1.2, 0.6), P(1.2, 1.3), P(0.7, 1.8), P(0, 1.8)), curve(P(0, 1.8), P(-0.7, 1.8), P(-1.2, 1.3), P(-1.2, 0.6)), curve(P(-1.2, 0.6), P(-1.2, -0.2), P(-0.4, -1), P(0, -2))]],
  ['star', 'Star', 'five points', star()],
  ['cross', 'Cross', 'plus', [...corners(-0.6, -1.8, 0.6, -1.8, 0.6, -0.6, 1.8, -0.6, 1.8, 0.6, 0.6, 0.6, 0.6, 1.8, -0.6, 1.8, -0.6, 0.6, -1.8, 0.6, -1.8, -0.6, -0.6, -0.6), line(-0.6, -0.6, 0.6, -0.6), line(-0.6, 0.6, 0.6, 0.6)]],
]

export const STARTERS: Starter[] = list.map(([id, name, words, drawn]) => {
  const lines = drawn.map((l, i) => ({ ...l, id: `${id}${i}` }))
  // about its own middle, which is where it is placed by
  const c = middleOf(boxOf(lines))
  return { id, name, words, lines: lines.map((l) => transformLine(l, moveBy(P(-c.x, -c.y)), l.id)) }
})
