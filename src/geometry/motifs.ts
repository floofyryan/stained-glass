/**
 * Shapes made of curves: flowers, leaves, hearts and the like. Each is worked
 * out a unit from its middle to its tip, pointing up (y down), and every curve
 * can be bent afterwards. Lines carry which petal or side they are, so changing
 * one can change them all.
 */
import type { LeadLine, Pt, ShapePart } from '../model/types'
import { applyAffine, type Affine } from './shapes'

type IdFn = () => string
export type MotifKind = 'flower' | 'tulip' | 'leaf' | 'heart' | 'drop' | 'moon' | 'butterfly'
export type PetalKind = 'round' | 'pointed' | 'notched'
export type MotifOptions = {
  /** flower: how many petals */
  petals: number
  petal: PetalKind
  /** how full it is, 0.2–1 */
  full: number
  /** flower: the middle, as a part of the whole */
  eye: number
}
export const MOTIFS: { id: MotifKind; label: string }[] = [
  { id: 'flower', label: 'Flower' },
  { id: 'tulip', label: 'Tulip' },
  { id: 'leaf', label: 'Leaf' },
  { id: 'heart', label: 'Heart' },
  { id: 'drop', label: 'Drop' },
  { id: 'moon', label: 'Moon' },
  { id: 'butterfly', label: 'Butterfly' },
]
export const isMotif = (k: string): k is MotifKind => MOTIFS.some((m) => m.id === k)
export const DEFAULT_MOTIF: MotifOptions = { petals: 6, petal: 'round', full: 0.8, eye: 0.25 }

/** A shape's lines, and the points its lead runs on from to the edge. */
export type Motif = { lines: LeadLine[]; tips: Pt[] }

const P = (x: number, y: number): Pt => ({ x, y })
type Curve = [Pt, Pt, Pt, Pt] | [Pt, Pt]
const flip = (p: Pt) => P(-p.x, p.y)

export function motif(kind: MotifKind, o: MotifOptions, id: IdFn): Motif {
  const of = id()
  const make = (c: Curve, part: Omit<ShapePart, 'of'>): LeadLine => (c.length === 2 ? { id: id(), p0: c[0], p1: c[1], part: { of, ...part } } : { id: id(), p0: c[0], c1: c[1], c2: c[2], p1: c[3], part: { of, ...part } })
  if (kind === 'flower') return flower(o, make)
  // the rest are two matching sides, and lines down the middle
  const f = 0.45 + 0.55 * Math.max(0.2, Math.min(1, o.full))
  const w = (c: Curve): Curve => c.map((p) => P(p.x * f, p.y)) as Curve
  const { side, middle, tips } = HALVES[kind]
  const lines: LeadLine[] = []
  side.forEach((c, k) => {
    lines.push(make(w(c), { k, turn: 0, n: 2, mirror: true }), make(w(c.map(flip) as Curve), { k, turn: 1, n: 2, mirror: true }))
  })
  middle.forEach((c, i) => lines.push(make(w(c), { k: side.length + i, turn: 0, n: 1 })))
  return { lines, tips: tips.flatMap((t) => (t.x ? [t, flip(t)] : [t])).map((t) => P(t.x * f, t.y)) }
}

const HALVES: Record<Exclude<MotifKind, 'flower'>, { side: Curve[]; middle: Curve[]; tips: Pt[] }> = {
  leaf: {
    side: [[P(0, -1), P(0.3, -0.62), P(0.75, 0.25), P(0, 1)]],
    middle: [[P(0, -1), P(0.09, -0.35), P(-0.09, 0.35), P(0, 1)]],
    tips: [P(0, -1), P(0, 1)],
  },
  heart: {
    side: [
      [P(0, -0.5), P(0.12, -1.02), P(0.95, -1.05), P(0.95, -0.3)],
      [P(0.95, -0.3), P(0.95, 0.25), P(0.3, 0.55), P(0, 1)],
    ],
    middle: [],
    tips: [P(0, -0.5), P(0.95, -0.3), P(0, 1)],
  },
  drop: {
    side: [
      [P(0, -1), P(0.07, -0.5), P(0.6, -0.05), P(0.6, 0.4)],
      [P(0.6, 0.4), P(0.6, 0.73), P(0.33, 1), P(0, 1)],
    ],
    middle: [],
    tips: [P(0, -1), P(0.6, 0.4), P(0, 1)],
  },
  moon: {
    // on its back, the horns up
    side: [
      [P(0, 1), P(0.55, 1), P(1, 0.55), P(0.94, -0.34)],
      [P(0, 0.35), P(0.42, 0.35), P(0.75, 0.1), P(0.94, -0.34)],
    ],
    middle: [[P(0, 0.35), P(0, 1)]],
    tips: [P(0.94, -0.34), P(0, 1)],
  },
  tulip: {
    side: [
      [P(0, 0.35), P(0.72, 0.38), P(0.72, -0.25), P(0.6, -0.8)],
      [P(0.6, -0.8), P(0.45, -0.7), P(0.32, -0.5), P(0.27, -0.32)],
      [P(0.27, -0.32), P(0.28, -0.6), P(0.12, -0.85), P(0, -1)],
      [P(0.27, -0.32), P(0.22, -0.05), P(0.12, 0.2), P(0, 0.35)],
    ],
    middle: [[P(0, 0.35), P(0.05, 0.55), P(-0.05, 0.8), P(0, 1)]],
    tips: [P(0, -1), P(0.6, -0.8), P(0, 1)],
  },
  butterfly: {
    side: [
      [P(0, -0.4), P(0.05, -0.3), P(0.08, -0.12), P(0.08, 0.02)],
      [P(0.08, 0.02), P(0.08, 0.25), P(0.04, 0.42), P(0, 0.55)],
      [P(0, -0.4), P(0.2, -0.82), P(0.75, -1), P(0.95, -0.7)],
      [P(0.95, -0.7), P(1.08, -0.3), P(0.55, 0), P(0.08, 0.02)],
      [P(0.08, 0.02), P(0.5, 0.05), P(0.95, 0.35), P(0.72, 0.74)],
      [P(0.72, 0.74), P(0.5, 1.02), P(0.12, 0.85), P(0, 0.55)],
    ],
    middle: [],
    tips: [P(0.95, -0.7), P(0.72, 0.74), P(0, -0.4), P(0, 0.55)],
  },
}

function flower(o: MotifOptions, make: (c: Curve, part: Omit<ShapePart, 'of'>) => LeadLine): Motif {
  const n = Math.max(3, Math.min(16, Math.round(o.petals)))
  const full = 0.35 + 0.65 * Math.max(0.2, Math.min(1, o.full)), r = Math.max(0.1, Math.min(0.6, o.eye))
  const half = Math.PI / n
  /** at a distance out, an angle from the petal's middle */
  const at = (d: number, a: number) => P(d * Math.sin(a), -d * Math.cos(a))
  const b = at(r, half)
  // each petal stays inside its own share of the round, so they never cross
  const lean = half * (0.3 + 0.45 * full)
  // and sets off outside the middle's edge, never back across it
  const reach = (d: number, a: number) => at(Math.max(d / Math.max(0.45, Math.cos(a)), (r * 1.12) / Math.cos(half - a)), a)
  const wide = Math.min(Math.tan(half) * 0.88, 0.55) * full
  const sides: Curve[] =
    o.petal === 'pointed'
      ? [[b, reach(r + (0.65 - r) * 0.6, lean), P(wide * 0.55, -0.78), P(0, -1)]]
      : o.petal === 'round'
        ? [[b, reach(r + (1 - r) * 0.55, lean), P(wide, -1), P(0, -1)]]
        : [
            [b, reach(r + (1 - r) * 0.4, lean), P(wide * 1.02, -0.8), P(wide * 0.62, -0.95)],
            [P(wide * 0.62, -0.95), P(wide * 0.35, -1.03), P(wide * 0.06, -0.98), P(0, -0.84)],
          ]
  const h = (4 / 3) * Math.tan(half / 2) * r
  const ring: Curve = [at(r, -half), P(at(r, -half).x + h * Math.cos(half), at(r, -half).y - h * Math.sin(half)), P(b.x - h * Math.cos(half), b.y - h * Math.sin(half)), b]
  const petal: Curve[] = [ring, ...sides, ...sides.map((c) => [...c].reverse().map(flip) as Curve)]
  const lines: LeadLine[] = [], tips: Pt[] = []
  for (let t = 0; t < n; t++) {
    const a = 2 * half * t, c = Math.cos(a), s = Math.sin(a)
    const turn = (p: Pt) => P(p.x * c - p.y * s, p.x * s + p.y * c)
    petal.forEach((q, k) => lines.push(make(q.map(turn) as Curve, { k, turn: t, n })))
    tips.push(turn(P(0, o.petal === 'notched' ? -0.84 : -1)))
  }
  // corners shared by two petals are the same point exactly
  const seen: Pt[] = []
  const same = (p: Pt) => {
    const q = seen.find((x) => Math.hypot(x.x - p.x, x.y - p.y) < 1e-9)
    if (!q) seen.push(p)
    return q ?? p
  }
  return { lines: lines.map((l) => ({ ...l, p0: same(l.p0), p1: same(l.p1) })), tips }
}

/** Put a shape somewhere: its middle at `c`, its tip a distance `r` towards `angle` (as Math.atan2 gives it). */
export function placeMotif(m: Motif, c: Pt, r: number, angle: number): Motif {
  const a = angle + Math.PI / 2, cs = Math.cos(a) * r, sn = Math.sin(a) * r
  const t: Affine = [cs, sn, -sn, cs, c.x, c.y]
  const of = (p: Pt) => applyAffine(t, p)
  return { lines: m.lines.map((l) => ({ ...l, p0: of(l.p0), p1: of(l.p1), ...(l.c1 ? { c1: of(l.c1), c2: of(l.c2!) } : {}) })), tips: m.tips.map(of) }
}

/** A flower or the like drawn from its middle to its tip. */
export function motifFromDrag(kind: MotifKind, a: Pt, b: Pt, o: MotifOptions, even: boolean, id: IdFn): LeadLine[] {
  const r = Math.hypot(b.x - a.x, b.y - a.y)
  if (r < 1e-3) return []
  let t = Math.atan2(b.y - a.y, b.x - a.x)
  if (even) t = Math.round(t / (Math.PI / 12)) * (Math.PI / 12)
  return placeMotif(motif(kind, o, id), a, r, t).lines
}
