/**
 * Dragging lines without pulling the design apart. Whatever is joined to a
 * dragged line stretches to stay joined, and an end on the edge, or resting on
 * the middle of another line, slides along it.
 */
import type { LeadLine, PieceAssignment, Pt } from '../model/types'
import { cubicAt, isCurve, lineLength, nearestOnLine } from './bezier'
import { pointInShape } from './polygon'
import { labelPoint, pieceAt, type Piece } from './regions'
import { add, dist, dot, lerp, norm, scale, sub } from './vec'

/** Ends this close are one joint, and an end this close to a line rests on it (in). */
const JOINED = 1e-3

/** Where one or more ends meet. */
type Joint = {
  at: Pt
  /** lines with an end here, once for each end */
  ends: LeadLine[]
  /** the parts of the edge it is on */
  edge: LeadLine[]
  /** the lines it rests on part of the way along, and how far along */
  rests: { on: LeadLine; t: number }[]
}

export type Joins = { lines: LeadLine[]; edges: LeadLine[]; joints: Joint[]; of: Map<string, [Joint, Joint]>; stiff: Set<string> }

/** What joins what, worked out once when a drag starts. `stiff` lines keep their shape: they are never stretched. */
export function joinsOf(lines: LeadLine[], edges: LeadLine[], stiff = new Set<string>()): Joins {
  const joints: Joint[] = []
  const of: Joins['of'] = new Map()
  const joint = (l: LeadLine, q: Pt): Joint => {
    let j = joints.find((x) => dist(x.at, q) < JOINED)
    if (!j) joints.push((j = { at: q, ends: [], edge: [], rests: [] }))
    j.ends.push(l)
    return j
  }
  for (const l of lines) if (!stiff.has(l.id)) of.set(l.id, [joint(l, l.p0), joint(l, l.p1)])
  for (const j of joints) {
    j.edge = edges.filter((e) => near(e, j.at))
    // on the edge, that is what holds it
    if (!j.edge.length) j.rests = lines.filter((l) => !j.ends.includes(l) && near(l, j.at)).map((on) => ({ on, t: nearestOnLine(on, j.at).t }))
  }
  return { lines, edges, joints, of, stiff }
}

function near(l: LeadLine, q: Pt): boolean {
  const xs = [l.p0.x, l.p1.x, l.c1?.x ?? l.p0.x, l.c2?.x ?? l.p1.x]
  const ys = [l.p0.y, l.p1.y, l.c1?.y ?? l.p0.y, l.c2?.y ?? l.p1.y]
  if (q.x < Math.min(...xs) - JOINED || q.x > Math.max(...xs) + JOINED || q.y < Math.min(...ys) - JOINED || q.y > Math.max(...ys) + JOINED) return false
  return nearestOnLine(l, q).d < JOINED
}

/** Move these lines by an amount. Gives every line that changes, the ones they pull along included. */
export function dragLines(j: Joins, picked: Set<string>, by: Pt): Map<string, LeadLine> {
  const to = new Map<Joint, Pt>()
  const held = new Set<Joint>()
  for (const x of j.joints) {
    const own = x.ends.filter((l) => picked.has(l.id))
    if (!own.length) continue
    held.add(x)
    const aim = add(x.at, by)
    to.set(x, x.edge.length ? slide(x.edge, j.edges, aim, along(own)) : aim)
  }
  ease(j, to, picked)
  return settle(j, to, (x, now) => {
    if (!held.has(x) || x.rests.some((r) => picked.has(r.on.id))) return null
    const own = x.ends.filter((l) => picked.has(l.id))
    return slide(x.rests.map((r) => now(r.on)), j.lines.filter((l) => !picked.has(l.id) && !x.ends.includes(l)).map(now), add(x.at, by), along(own))
  }, (l) => (picked.has(l.id) ? by : null))
}

/** Move the joint at a point somewhere else. Gives every line that changes. */
export function dragJoint(j: Joins, at: Pt, end: Pt): Map<string, LeadLine> {
  const x = j.joints.find((q) => dist(q.at, at) < JOINED)
  if (!x) return new Map()
  const to = new Map([[x, end]])
  ease(j, to, new Set())
  return settle(j, to, (q) => (q === x ? end : null), () => null)
}

/**
 * A curve is often many short ones joined smoothly. Rather than fold up the
 * first of them, the pull fades out along the curve, up to the next real joint.
 */
function ease(j: Joins, to: Map<Joint, Pt>, picked: Set<string>) {
  const pulls = new Map<Joint, Pt>()
  for (const [x, q] of to) {
    const by = sub(q, x.at)
    const pull = Math.hypot(by.x, by.y)
    if (pull < 1e-9) continue
    for (const first of x.ends) {
      if (picked.has(first.id) || !isCurve(first)) continue
      const passed: { x: Joint; s: number }[] = []
      let l = first
      let here = x
      let s = 0
      for (;;) {
        const [a, b] = j.of.get(l.id)!
        here = here === a ? b : a
        s += lineLength(l)
        const next = smooth(here, l)
        if (!next || to.has(here) || here === x || s > 3 * pull) break
        passed.push({ x: here, s })
        l = next
      }
      const reach = Math.min(s, 3 * pull)
      for (const p of passed) pulls.set(p.x, add(pulls.get(p.x) ?? { x: 0, y: 0 }, scale(by, 1 - p.s / reach)))
    }
  }
  for (const [x, by] of pulls) to.set(x, add(x.at, by))
}

/** The curve that carries on smoothly from this one, where only the two of them meet. */
function smooth(x: Joint, l: LeadLine): LeadLine | null {
  if (x.ends.length !== 2 || x.edge.length || x.rests.length) return null
  const next = x.ends[0] === l ? x.ends[1] : x.ends[0]
  const leaving = (m: LeadLine) => heading(m, dist(m.p0, x.at) < dist(m.p1, x.at) ? 'p0' : 'p1')
  return next !== l && isCurve(next) && dot(leaving(l), leaving(next)) < -0.94 ? next : null
}

/** A single straight line keeps its direction as it slides. */
const along = (own: LeadLine[]): Pt | undefined => (own.length === 1 && !isCurve(own[0]) ? norm(sub(own[0].p1, own[0].p0)) : undefined)

/**
 * Bring along the ends that rest on lines that changed, and whatever rests on
 * those in turn. `place` says where a joint with a mind of its own goes.
 */
function settle(j: Joins, to: Map<Joint, Pt>, place: (x: Joint, now: (l: LeadLine) => LeadLine) => Pt | null, whole: (l: LeadLine) => Pt | null): Map<string, LeadLine> {
  const now = (l: LeadLine): LeadLine => {
    const ends = j.of.get(l.id)
    if (!ends) {
      const by = whole(l)
      return by ? moveLine(l, by) : l
    }
    return stretch(l, to.get(ends[0]) ?? l.p0, to.get(ends[1]) ?? l.p1)
  }
  const resting = j.joints.filter((x) => x.rests.length)
  // nearly always done in two rounds: more only when lines rest on lines that rest on lines
  for (let round = 0; round < 12; round++) {
    let moved = 0
    for (const x of resting) {
      const q = place(x, now) ?? follow(x, now)
      if (!q) continue
      moved = Math.max(moved, dist(q, to.get(x) ?? x.at))
      to.set(x, q)
    }
    if (moved < 1e-7) break
  }
  const out = new Map<string, LeadLine>()
  for (const l of j.lines) {
    const n = now(l)
    if (n !== l) out.set(l.id, n)
  }
  return out
}

/**
 * Glass is kept as a point inside its piece, and a dragged line can pass over
 * it. Moves those points back into their own pieces.
 */
export function keepGlass(glass: PieceAssignment[], pieces: Piece[], was: LeadLine[], lines: LeadLine[], after: Piece[]): PieceAssignment[] {
  // a piece has been opened into its neighbour: there's no telling which is which
  if (after.length < pieces.length) return glass
  const now = new Map(lines.map((l) => [l.id, l]))
  const moved = was.flatMap((l) => {
    const n = now.get(l.id)
    return n && (n.p0 !== l.p0 || n.p1 !== l.p1 || n.c1 !== l.c1 || n.c2 !== l.c2) ? [[l, n] as const] : []
  })
  const carry = (q: Pt): Pt => {
    for (const [l, n] of moved) {
      const at = nearestOnLine(l, q)
      if (at.d < JOINED) return pointOn(n, at.t)
    }
    return q
  }
  const lost = new Map<PieceAssignment, Pt>()
  const taken = new Set<Piece | undefined>()
  for (const a of glass) {
    const own = pieceAt(pieces, a.seed)
    if (!own) continue
    const outer = own.outer.map(carry)
    const holes = own.holes.map((h) => h.map(carry))
    if (pointInShape(a.seed, outer, holes)) taken.add(pieceAt(after, a.seed))
    else lost.set(a, labelPoint(outer, holes))
  }
  return glass.map((a) => {
    const seed = lost.get(a)
    const to = seed && pieceAt(after, seed)
    return to && !taken.has(to) ? { ...a, seed } : a
  })
}

const pointOn = (l: LeadLine, t: number): Pt => (isCurve(l) ? cubicAt([l.p0, l.c1!, l.c2!, l.p1], t) : lerp(l.p0, l.p1, t))

function follow(x: Joint, now: (l: LeadLine) => LeadLine): Pt | null {
  for (const { on, t } of x.rests) {
    const n = now(on)
    if (n !== on) return pointOn(n, t)
  }
  return null
}

/** The whole line somewhere else, joined to nothing. */
export const moveLine = (l: LeadLine, by: Pt): LeadLine => stretch(l, add(l.p0, by), add(l.p1, by))

/** The line with its ends moved, each handle going with its end. */
function stretch(l: LeadLine, p0: Pt, p1: Pt): LeadLine {
  if (p0 === l.p0 && p1 === l.p1) return l
  return isCurve(l) ? { ...l, p0, p1, c1: add(l.c1!, sub(p0, l.p0)), c2: add(l.c2!, sub(p1, l.p1)) } : { ...l, p0, p1 }
}

/** Slide along `on` to be as near as it gets to `aim`; for a line with a direction, to where that line would cross it. */
function slide(on: LeadLine[], all: LeadLine[], aim: Pt, dir?: Pt): Pt {
  let q = walk(on, all, aim)
  for (let i = 0; dir && i < 60; i++) {
    const next = walk(on, all, add(aim, { x: dir.x * dot(sub(q, aim), dir), y: dir.y * dot(sub(q, aim), dir) }))
    const step = dist(next, q)
    q = next
    if (step < 1e-7) break
  }
  return q
}

/** The nearest point on a line, going on along the next one where they join smoothly, but never round a corner. */
function walk(on: LeadLine[], all: LeadLine[], aim: Pt): Pt {
  let best = { point: aim, d: Infinity }
  for (const start of on) {
    let l = start
    let n = nearestOnLine(l, aim)
    const seen = new Set([l])
    while (n.t < 1e-6 || n.t > 1 - 1e-6) {
      const end = n.t < 0.5 ? 'p0' : 'p1'
      const out = heading(l, end)
      const on = all.find((m) => !seen.has(m) && (['p0', 'p1'] as const).some((e) => dist(m[e], l[end]) < JOINED && dot(heading(m, e), out) < -0.94))
      const next = on && nearestOnLine(on, aim)
      if (!on || !next || next.d >= n.d) break
      seen.add(on)
      ;[l, n] = [on, next]
    }
    if (n.d < best.d) best = n
  }
  return best.point
}

/** Which way a line points as it leaves one of its ends. */
function heading(l: LeadLine, end: 'p0' | 'p1'): Pt {
  const [from, handle, far] = end === 'p1' ? [l.p1, l.c2, l.p0] : [l.p0, l.c1, l.p1]
  return norm(sub(from, handle && dist(handle, from) > 1e-6 ? handle : far))
}
