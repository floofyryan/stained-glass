/**
 * Where a design breaks its own symmetry: lines with no copy where symmetry
 * says there should be one, and pairs that are meant to match but don't quite.
 */
import type { LeadLine, Pt } from '../model/types'
import { isCurve, lineLength, nearestOnLine } from './bezier'
import { repeatCopies } from './object3d'
import type { Panel } from './outline'
import { pointAt, sameLine, type Symmetry } from './shapes'
import { dist } from './vec'

/** How far out a line is from where it should be, and where it shows most. */
export type Apart = { by: number; from: Pt; to: Pt }

export type SymmetryBreak =
  /** nothing at the places in `copies` (out of `of` in all) */
  | { kind: 'missing'; line: LeadLine; copies: LeadLine[]; of: number }
  /** `other` is nearly where this line's copy should be */
  | ({ kind: 'off'; line: LeadLine; other: LeadLine; copy: LeadLine } & Apart)
  /** the line lies across or along the mirror line, but isn't the same on both sides of it */
  | ({ kind: 'uneven'; line: LeadLine; copy: LeadLine } & Apart)

/** Ends this close count as joined (as when finding pieces). */
const JOINED = 0.01

const reversed = (a: LeadLine, b: LeadLine) => dist(a.p0, b.p1) + dist(a.p1, b.p0) < dist(a.p0, b.p0) + dist(a.p1, b.p1)

/** How far `line` is from `copy`; null when further than `limit` (they aren't a pair). */
export function apart(line: LeadLine, copy: LeadLine, limit: number): Apart | null {
  const [q0, q1] = reversed(line, copy) ? [copy.p1, copy.p0] : [copy.p0, copy.p1]
  let worst: Apart = { by: dist(line.p0, q0), from: line.p0, to: q0 }
  const e = dist(line.p1, q1)
  if (e > worst.by) worst = { by: e, from: line.p1, to: q1 }
  if (worst.by > limit) return null
  if (isCurve(line) || isCurve(copy))
    for (let i = 1; i < 10; i++) {
      const p = pointAt(line, i / 10)
      const n = nearestOnLine(copy, p)
      if (n.d > worst.by + 1e-6) worst = { by: n.d, from: p, to: n.point }
    }
  return worst.by > limit ? null : worst
}

/** Lines closer than this to where a copy belongs are taken as meant to be that copy: a second line there would only make slivers. */
const reach = (l: LeadLine) => Math.min(1.5, 0.5 * lineLength(l))

/** Everything that breaks the symmetry, in drawing order. */
export function symmetryBreaks(lines: LeadLine[], s: Symmetry, panel: Panel): SymmetryBreak[] {
  if (s.mode === 'off') return []
  let n = 0
  const id = () => `~${n++}`
  const all = repeatCopies(lines, s, panel, lines, id)
  if (!all.length) return []
  // whose copies they are
  const broken: { line: LeadLine; copies: LeadLine[]; limit: number }[] = []
  const spot = (p: Pt) => `${Math.round(p.x * 50)},${Math.round(p.y * 50)}`
  const ends = new Set(all.flatMap((c) => [spot(c.p0), spot(c.p1)]))
  for (const line of lines) {
    const copies = repeatCopies([line], s, panel, [], id).filter((c) => (ends.has(spot(c.p0)) || ends.has(spot(c.p1))) && all.some((x) => sameLine(x, c)))
    if (copies.length) broken.push({ line, copies, limit: reach(line) })
  }

  // the line nearest to each missing copy, itself included
  type Near = { b: number; d: number }
  const nearest = broken.map((l) =>
    l.copies.map((c) => {
      let best: Near | null = null
      broken.forEach((x, b) => {
        const d = apart(x.line, c, best ? Math.min(best.d, l.limit) : l.limit)
        if (d && (!best || d.by < best.d - 1e-9)) best = { b, d: d.by }
      })
      return best as Near | null
    }),
  )
  // two lines are a pair when each is the nearest to one of the other's copies
  const group = broken.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])))
  nearest.forEach((ns, a) => {
    for (const x of ns) if (x && x.b !== a && nearest[x.b].some((y) => y?.b === a)) group[Math.max(root(a), root(x.b))] = Math.min(root(a), root(x.b))
  })

  const out: SymmetryBreak[] = []
  broken.forEach((l, i) => {
    if (root(i) !== i) return
    const left = new Set(l.copies)
    // lines across or along the mirror line are their own copy
    l.copies.forEach((c, k) => {
      if (nearest[i][k]?.b !== i) return
      left.delete(c)
      const d = apart(l.line, c, l.limit)
      if (d && !out.some((o) => o.kind === 'uneven' && o.line === l.line)) out.push({ kind: 'uneven', line: l.line, copy: c, ...d })
    })
    // the rest of its group, each against the copy it is nearest to
    broken.forEach((x, j) => {
      if (j === i || root(j) !== i) return
      let best: { c: LeadLine; d: Apart } | null = null
      for (const c of left) {
        const d = apart(x.line, c, l.limit)
        if (d && (!best || d.by < best.d.by)) best = { c, d }
      }
      if (!best) return
      left.delete(best.c)
      out.push({ kind: 'off', line: l.line, other: x.line, copy: best.c, ...best.d })
    })
    if (left.size) {
      const of = Math.max(left.size, repeatCopies([l.line], s, panel, [], id).length)
      out.push({ kind: 'missing', line: l.line, copies: [...left], of })
    }
  })
  return out
}

/**
 * Swap a line for another, taking along the lines that end on it, and those that
 * end on them in turn, so nothing comes apart.
 */
export function replaceLine(lines: LeadLine[], old: LeadLine, now: LeadLine): LeadLine[] {
  const turned = reversed(old, now)
  const swapped: LeadLine = turned ? { ...now, id: old.id, p0: now.p1, p1: now.p0, ...(now.c1 && now.c2 ? { c1: now.c2, c2: now.c1 } : {}) } : { ...now, id: old.id }
  // lines that have changed so far, the swapped one first
  const changed = new Map<string, { was: LeadLine; is: LeadLine }>([[old.id, { was: old, is: swapped }]])
  /** Where a point that rested on a changed line goes; lines meeting end to end stay together first. */
  const follow = (p: Pt, self: string): Pt => {
    for (const { was, is } of changed.values()) {
      if (was.id === self) continue
      if (dist(p, was.p0) < JOINED) return is.p0
      if (dist(p, was.p1) < JOINED) return is.p1
    }
    for (const { was, is } of changed.values()) if (was.id !== self && nearestOnLine(was, p).d < JOINED) return nearestOnLine(is, p).point
    return p
  }
  const by = (p: Pt | undefined, a: Pt, b: Pt) => p && { x: p.x + b.x - a.x, y: p.y + b.y - a.y }
  for (let round = 0; round < 8; round++) {
    let more = false
    for (const l of lines) {
      if (l.id === old.id) continue
      const p0 = follow(l.p0, l.id), p1 = follow(l.p1, l.id)
      const last = changed.get(l.id)?.is ?? l
      if (dist(p0, last.p0) < 1e-6 && dist(p1, last.p1) < 1e-6) continue
      // the curve keeps its shape near the end that moves
      changed.set(l.id, { was: l, is: { ...l, p0, p1, ...(l.c1 && l.c2 ? { c1: by(l.c1, l.p0, p0), c2: by(l.c2, l.p1, p1) } : {}) } })
      more = true
    }
    if (!more) break
  }
  return lines.map((l) => changed.get(l.id)?.is ?? l)
}

/** Halfway between a line and its own copy, which is the same on both sides. */
export function evenOut(l: LeadLine, copy: LeadLine): LeadLine {
  const flip = reversed(l, copy)
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const p0 = mid(l.p0, flip ? copy.p1 : copy.p0), p1 = mid(l.p1, flip ? copy.p0 : copy.p1)
  if (!l.c1 || !l.c2 || !copy.c1 || !copy.c2) return { id: l.id, p0, p1 }
  return { ...l, p0, p1, c1: mid(l.c1, flip ? copy.c2 : copy.c1), c2: mid(l.c2, flip ? copy.c1 : copy.c2) }
}

/** The middle of a line, along it. */
export function middleOf(l: LeadLine): Pt {
  if (isCurve(l)) return pointAt(l, 0.5)
  const [a, b] = [l.p0, l.p1]
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

