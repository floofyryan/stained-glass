/**
 * Turns the edges between areas into lead lines. Each edge is walked once and
 * shared by the areas on both sides, and edges that meet end at the very same
 * point, so there are no gaps to close.
 */
import { cubicAt, type Cubic } from '../geometry/bezier'
import { add, closestOnSegment, dist, dot, lerp, lineIntersection, norm, scale, sub } from '../geometry/vec'
import type { LeadLine, Pt } from '../model/types'

type Line = Omit<LeadLine, 'id'>

export type TraceInput = {
  label: Int32Array
  zone: Uint8Array
  w: number
  h: number
  /** size of a cell (in) */
  cell: { x: number; y: number }
  /** puts the end of a line exactly on the panel's edge or a fold */
  toEdge: (p: Pt) => Pt
  /** ends closer than this are brought together (in) */
  join: number
  /** runs to smooth more than the rest, and how much more */
  softer?: Map<number, number>
}

/** A lead line, and which run of edge it follows. */
export type Traced = { line: Line; run: number }

/** A run of edge between two places where edges meet. */
type Run = { a: number; b: number; pts: Pt[] }

export function traceLines(input: TraceInput): Traced[] {
  const { w, h, cell } = input
  const { runs, at, onEdge } = walk(input)
  const size = (cell.x + cell.y) / 2

  // two meeting places next to each other become one
  const into = new Map<number, number>()
  const root = (n: number) => {
    while (into.has(n)) n = into.get(n)!
    return n
  }
  const runLength = (r: Run) => r.pts.reduce((s, p, i) => (i ? s + dist(p, r.pts[i - 1]) : 0), 0)
  let kept: Run[] = []
  for (const r of [...runs].sort((a, b) => runLength(a) - runLength(b))) {
    const [a, b] = [root(r.a), root(r.b)]
    if (a !== b && dist(r.pts[0], r.pts.at(-1)!) < input.join && runLength(r) < 1.6 * input.join && !(onEdge.has(a) && onEdge.has(b))) {
      const [keep, gone] = onEdge.has(b) ? [b, a] : [a, b]
      if (!onEdge.has(keep)) at.set(keep, lerp(at.get(a)!, at.get(b)!, 0.5))
      into.set(gone, keep)
    } else kept.push(r)
  }
  kept = kept.map((r) => ({ ...r, a: root(r.a), b: root(r.b) })).filter((r) => r.a !== r.b || runLength(r) > 4 * input.join)

  // each run as sections between its corners
  type Section = { pts: Pt[]; straight: boolean; from?: Pt; to?: Pt }
  const parts = kept.map((r, i) => {
    const pts = [at.get(r.a)!, ...r.pts.slice(1, -1), at.get(r.b)!]
    return sections(dropNear(pts, size), size, SMOOTH * (input.softer?.get(i) ?? 1)).map((s): Section => ({ pts: s, straight: isStraight(s, size) }))
  })

  // where two of the lines that meet carry on from one another, make them one flowing line
  const meets = new Map<number, { s: Section; start: boolean; way: Pt }[]>()
  kept.forEach((r, i) => {
    const [first, last] = [parts[i][0], parts[i].at(-1)!]
    for (const [n, s, start] of [[r.a, first, true], [r.b, last, false]] as [number, Section, boolean][])
      meets.set(n, [...(meets.get(n) ?? []), { s, start, way: heading(start ? s.pts : [...s.pts].reverse(), size, s.straight) }])
  })
  for (const [n, ends] of meets) {
    if (onEdge.has(n) || ends.length < 2) continue
    // even a fair bend: a corner poking into a piece can't be scored
    let best = -0.45
    let pair: typeof ends = []
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const c = dot(ends[i].way, ends[j].way)
        if (c < best && ends[i].s !== ends[j].s) [best, pair] = [c, [ends[i], ends[j]]]
      }
    if (!pair.length || (pair[0].s.straight && pair[1].s.straight)) continue
    const way = pair[0].s.straight ? pair[0].way : pair[1].s.straight ? scale(pair[1].way, -1) : norm(sub(pair[0].way, pair[1].way))
    const set = (e: (typeof ends)[0], v: Pt) => (e.start ? (e.s.from = v) : (e.s.to = v))
    set(pair[0], way)
    set(pair[1], scale(way, -1))
  }

  const out: Traced[] = []
  parts.forEach((list, run) => {
    for (const s of list) {
      if (s.straight) out.push({ run, line: { p0: s.pts[0], p1: s.pts.at(-1)! } })
      else {
        const from = s.from ?? heading(s.pts, size)
        const to = s.to ?? heading([...s.pts].reverse(), size)
        out.push(...fit(s.pts, from, to, Math.max(0.9 * size, 0.04)).map((line) => ({ run, line })))
      }
    }
  })
  const [W, H] = [w * cell.x, h * cell.y]
  // handles may swing out past the panel; the line itself doesn't
  const inside = (p: Pt) => ({ x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) })
  return out.map(({ run, line: l }) => ({ run, line: l.c1 && l.c2 ? { ...l, c1: inside(l.c1), c2: inside(l.c2) } : l }))
}

// ---------------------------------------------------------------------------
// walking the edges

function walk({ label, zone, w, h, cell, toEdge }: TraceInput) {
  const W = w + 1
  const cellAt = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x)
  const between = (i: number, j: number) => {
    const [a, b] = [i < 0 ? -1 : label[i], j < 0 ? -1 : label[j]]
    if (a === b) return 0
    // the panel's own edge and the folds of a 3D shape are already lines
    return a < 0 || b < 0 || zone[i] !== zone[j] ? 2 : 1
  }
  /** What runs from a corner of the cells to the next: right, down, left, up. */
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]]
  const edge = (x: number, y: number, d: number) =>
    d === 0 ? between(cellAt(x, y - 1), cellAt(x, y)) : d === 1 ? between(cellAt(x - 1, y), cellAt(x, y)) : d === 2 ? between(cellAt(x - 1, y - 1), cellAt(x - 1, y)) : between(cellAt(x - 1, y - 1), cellAt(x, y - 1))
  const inches = (x: number, y: number): Pt => ({ x: x * cell.x, y: y * cell.y })
  const at = new Map<number, Pt>()
  const onEdge = new Set<number>()
  const leads: [number, number][] = []
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++) {
      const kinds = [0, 1, 2, 3].map((d) => edge(x, y, d))
      const inner = kinds.filter((k) => k === 1).length
      if (!inner) continue
      const rim = kinds.includes(2)
      if (inner === 2 && !rim) continue
      const n = y * W + x
      at.set(n, rim ? toEdge(inches(x, y)) : inches(x, y))
      if (rim) onEdge.add(n)
      kinds.forEach((k, d) => k === 1 && leads.push([n, d]))
    }
  const used = new Set<number>()
  const follow = (start: number, d: number): Run | null => {
    if (used.has(start * 4 + d)) return null
    let [x, y] = [start % W, Math.floor(start / W)]
    const pts = [at.get(start) ?? inches(x, y)]
    for (;;) {
      used.add((y * W + x) * 4 + d)
      pts.push(inches(x + STEP[d][0] / 2, y + STEP[d][1] / 2))
      x += STEP[d][0]
      y += STEP[d][1]
      const n = y * W + x
      used.add(n * 4 + ((d + 2) % 4))
      if (at.has(n)) {
        pts.push(at.get(n)!)
        return { a: start, b: n, pts }
      }
      if (n === start) {
        pts.push(inches(x, y))
        at.set(n, inches(x, y))
        return { a: n, b: n, pts }
      }
      const back = (d + 2) % 4
      d = [0, 1, 2, 3].find((k) => k !== back && edge(x, y, k) === 1)!
    }
  }
  const runs: Run[] = []
  for (const [n, d] of leads) {
    const r = follow(n, d)
    if (r) runs.push(r)
  }
  // what's left goes round and round with nothing meeting it
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++)
      for (const d of [0, 1]) if (edge(x, y, d) === 1 && !used.has((y * W + x) * 4 + d)) {
        const r = follow(y * W + x, d)
        if (r) runs.push(r)
      }
  return { runs, at, onEdge }
}

/** The steps right beside an end that has moved would put a kink in the line. */
function dropNear(pts: Pt[], size: number): Pt[] {
  const [a, b] = [pts[0], pts.at(-1)!]
  const mid = pts.slice(1, -1).filter((p) => dist(p, a) > 1.2 * size && dist(p, b) > 1.2 * size)
  return [a, ...mid, b]
}

// ---------------------------------------------------------------------------
// smoothing

/** How far smoothing reaches (in): takes out the steps and any wobble too tight for glass, and leaves the shape. */
const SMOOTH = 0.16

/** Cut a run at its real corners, and take the steps of the cells out of what is between. */
function sections(pts: Pt[], size: number, reachIn: number): Pt[][] {
  const reach = 6
  // each round spreads a point by about 0.7 of a step, and steps are most of a cell
  const rounds = Math.min(240, Math.round(2 * (reachIn / (0.85 * size)) ** 2))
  const turn = pts.map((p, i) => {
    if (i < 3 || i > pts.length - 4) return 0
    const a = norm(sub(p, pts[Math.max(0, i - reach)]))
    const b = norm(sub(pts[Math.min(pts.length - 1, i + reach)], p))
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b))))
  })
  // a corner that was drawn has a straight side each way; anything else is a wobble to smooth out
  const arm = 9
  const plain = (i: number, j: number) => {
    if (j < 0 || j >= pts.length) return false
    const [a, b] = [pts[i], pts[j]]
    for (let k = Math.min(i, j); k <= Math.max(i, j); k++) if (Math.abs(k - i) > 2 && closestOnSegment(pts[k], a, b).d > size) return false
    return true
  }
  const cuts: number[] = []
  const strongest = turn.map((_, i) => i).sort((a, b) => turn[b] - turn[a])
  for (const i of strongest) {
    if (turn[i] < 1.35) break
    if (cuts.every((c) => Math.abs(c - i) > reach) && plain(i, i - arm) && plain(i, i + arm)) cuts.push(i)
  }
  cuts.sort((a, b) => a - b)
  const out: Pt[][] = []
  let from = 0
  let start = pts[0]
  for (const c of [...cuts, pts.length - 1]) {
    let end = pts[c]
    if (c < pts.length - 1) {
      // the corner itself, squared off by the cells, is where the two sides would meet
      const [a, b] = [pts[Math.max(0, c - reach)], pts[Math.max(0, c - 2)]]
      const [p, q] = [pts[Math.min(pts.length - 1, c + 2)], pts[Math.min(pts.length - 1, c + reach)]]
      const x = lineIntersection(a, sub(b, a), p, sub(q, p))
      if (x && dist(x, end) < 2.5 * size) end = x
    }
    out.push(smooth([start, ...pts.slice(from + 1, c).filter((p) => dist(p, start) > size && dist(p, end) > size), end], rounds))
    from = c
    start = end
  }
  return out
}

function smooth(pts: Pt[], rounds: number): Pt[] {
  let p = pts
  for (let r = 0; r < rounds; r++) p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : { x: (p[i - 1].x + 2 * q.x + p[i + 1].x) / 4, y: (p[i - 1].y + 2 * q.y + p[i + 1].y) / 4 }))
  return p
}

function isStraight(pts: Pt[], size: number): boolean {
  const [a, b] = [pts[0], pts.at(-1)!]
  const most = Math.min(1.4 * size, 0.7 * size + 0.012 * dist(a, b))
  return dist(a, b) > 1e-9 && pts.every((p) => closestOnSegment(p, a, b).d <= most)
}

/** Which way a line sets off from its first point. */
function heading(pts: Pt[], size: number, straight = false): Pt {
  const far = straight ? pts.at(-1)! : (pts.find((p) => dist(p, pts[0]) >= 4 * size) ?? pts.at(-1)!)
  return norm(sub(far, pts[0]))
}

// ---------------------------------------------------------------------------
// curves (Schneider's method)

function fit(pts: Pt[], from: Pt, to: Pt, error: number, depth = 0): Line[] {
  const [a, b] = [pts[0], pts.at(-1)!]
  const span = dist(a, b)
  const simple = (): Line => ({ p0: a, c1: add(a, scale(from, span / 3)), c2: add(b, scale(to, span / 3)), p1: b })
  if (pts.length < 4) return [simple()]
  const u = [0]
  for (let i = 1; i < pts.length; i++) u.push(u[i - 1] + dist(pts[i], pts[i - 1]))
  let t = u.map((v) => v / u.at(-1)!)
  let worst = 0
  let where = pts.length >> 1
  for (let round = 0; round < 5; round++) {
    const c = shape(pts, t, from, to) ?? toCubic(simple())
    worst = 0
    pts.forEach((p, i) => {
      const d = dist(cubicAt(c, t[i]), p)
      if (d > worst) [worst, where] = [d, i]
    })
    if (worst <= error) return [{ p0: a, c1: c[1], c2: c[2], p1: b }]
    if (worst > 4 * error) break
    t = t.map((v, i) => better(c, pts[i], v))
  }
  if (depth > 6 || pts.length < 8) return [simple()]
  where = Math.max(3, Math.min(pts.length - 4, where))
  const k = Math.min(3, where, pts.length - 1 - where)
  const way = norm(sub(pts[where - k], pts[where + k]))
  return [...fit(pts.slice(0, where + 1), from, way, error, depth + 1), ...fit(pts.slice(where), scale(way, -1), to, error, depth + 1)]
}

const toCubic = (l: Line): Cubic => [l.p0, l.c1!, l.c2!, l.p1]

/** The curve with these ends and directions that comes closest to the points. */
function shape(pts: Pt[], t: number[], from: Pt, to: Pt): Cubic | null {
  const [a, b] = [pts[0], pts.at(-1)!]
  let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0]
  t.forEach((u, i) => {
    const v = 1 - u
    const [b0, b1, b2, b3] = [v ** 3, 3 * u * v * v, 3 * u * u * v, u ** 3]
    const [p, q] = [scale(from, b1), scale(to, b2)]
    const rest = sub(pts[i], add(scale(a, b0 + b1), scale(b, b2 + b3)))
    c00 += dot(p, p)
    c01 += dot(p, q)
    c11 += dot(q, q)
    x0 += dot(p, rest)
    x1 += dot(q, rest)
  })
  const det = c00 * c11 - c01 * c01
  if (Math.abs(det) < 1e-12) return null
  const [l, r] = [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det]
  const span = dist(a, b)
  if (l < 0.05 * span || r < 0.05 * span || l > 3 * span || r > 3 * span) return null
  return [a, add(a, scale(from, l)), add(b, scale(to, r)), b]
}

/** A better guess at where on the curve this point belongs (one Newton step). */
function better(c: Cubic, p: Pt, u: number): number {
  const v = 1 - u
  const d = sub(cubicAt(c, u), p)
  const d1 = add(add(scale(sub(c[1], c[0]), 3 * v * v), scale(sub(c[2], c[1]), 6 * v * u)), scale(sub(c[3], c[2]), 3 * u * u))
  const d2 = add(scale(add(sub(c[2], scale(c[1], 2)), c[0]), 6 * v), scale(add(sub(c[3], scale(c[2], 2)), c[1]), 6 * u))
  const below = dot(d1, d1) + dot(d, d2)
  return Math.abs(below) < 1e-12 ? u : Math.max(0, Math.min(1, u - dot(d, d1) / below))
}
