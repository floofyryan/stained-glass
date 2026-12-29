/** Copies of lines an even distance to one side, for borders, stems and ribbons. */
import type { LeadLine, Pt } from '../model/types'
import { flattenLine, isCurve, nearestOnLine, splitCubic, splitLine } from './bezier'
import { leaving } from './corners'
import { signedArea } from './polygon'
import { pointAt } from './shapes'
import { add, closestOnSegment, dist, dot, lerp, lineIntersection, norm, perp, scale, segmentIntersection, sub } from './vec'

const JOIN = 0.011

/** Lines joined end to end, all running the same way. */
export type Run = { lines: LeadLine[]; closed: boolean }

const reverse = (l: LeadLine): LeadLine => ({ ...l, p0: l.p1, p1: l.p0, ...(isCurve(l) ? { c1: l.c2, c2: l.c1 } : {}) })

/** Sort lines into runs. Where three or more meet, a run stops. */
export function runsOf(lines: LeadLine[]): Run[] {
  const left = new Set(lines)
  const meeting = (p: Pt) => lines.filter((l) => dist(l.p0, p) < JOIN || dist(l.p1, p) < JOIN)
  const next = (p: Pt) => {
    const at = meeting(p)
    return at.length === 2 ? at.find((l) => left.has(l)) : undefined
  }
  const out: Run[] = []
  while (left.size) {
    const first = [...left][0]
    left.delete(first)
    const run = [first]
    for (let l = next(run[run.length - 1].p1); l; l = next(run[run.length - 1].p1)) {
      left.delete(l)
      run.push(dist(l.p0, run[run.length - 1].p1) < JOIN ? l : reverse(l))
    }
    for (let l = next(run[0].p0); l; l = next(run[0].p0)) {
      left.delete(l)
      run.unshift(dist(l.p1, run[0].p0) < JOIN ? l : reverse(l))
    }
    out.push({ lines: run, closed: run.length > 1 && dist(run[0].p0, run[run.length - 1].p1) < JOIN })
  }
  return out
}

/** Which way a line runs at its start or end. */
const heading = (l: LeadLine, end: 'p0' | 'p1') => (end === 'p0' ? leaving(l, 'p0') : scale(leaving(l, 'p1'), -1))

/** One line moved d along its normal, bends included; cut finer until it is true to about 1/200". */
function beside(l: LeadLine, d: number, id: () => string, depth = 0): LeadLine[] {
  const [a, b] = [heading(l, 'p0'), heading(l, 'p1')]
  const p0 = add(l.p0, scale(perp(a), d))
  const p1 = add(l.p1, scale(perp(b), d))
  if (!isCurve(l)) return [{ id: id(), p0, p1 }]
  // handles grow or shrink with the length of the curve
  const chord = dist(l.p0, l.p1)
  const k = chord > 1e-6 ? dist(p0, p1) / chord : 1
  const o: LeadLine = { id: id(), p0, p1, c1: add(p0, scale(a, dist(l.p0, l.c1!) * k)), c2: sub(p1, scale(b, dist(l.p1, l.c2!) * k)) }
  const off = Math.max(...[0.2, 0.35, 0.5, 0.65, 0.8].map((t) => Math.abs(nearestOnLine(l, pointAt(o, t)).d - Math.abs(d))))
  if (off < 0.005 || depth >= 4) return [o]
  const [x, y] = splitLine(l, 0.5, l.id, l.id)
  return [...beside(x, d, id, depth + 1), ...beside(y, d, id, depth + 1)]
}

/** Where two copies cross near the ends that should meet, if they do. */
function crossing(a: LeadLine, b: LeadLine): Pt | null {
  const [p, q] = [flattenLine(a, 0.002), flattenLine(b, 0.002)]
  let best: Pt | null = null
  for (let i = 1; i < p.length; i++)
    for (let j = 1; j < q.length; j++) {
      const x = segmentIntersection(p[i - 1], p[i], q[j - 1], q[j])
      if (x && (!best || dist(x.p, a.p1) < dist(best, a.p1))) best = x.p
    }
  return best
}

const shiftEnd = (l: LeadLine, end: 'p0' | 'p1', p: Pt): LeadLine => {
  const c = end === 'p0' ? 'c1' : 'c2'
  return { ...l, [end]: p, ...(isCurve(l) ? { [c]: add(l[c]!, sub(p, l[end])) } : {}) }
}
const cutAt = (l: LeadLine, p: Pt, keep: 'start' | 'end'): LeadLine | null => {
  const n = nearestOnLine(l, p)
  if (keep === 'start' ? n.t < 1e-4 : n.t > 1 - 1e-4) return null
  if (keep === 'start' ? n.t > 1 - 1e-6 : n.t < 1e-6) return l
  return shiftEnd(splitLine(l, n.t, l.id, l.id)[keep === 'start' ? 0 : 1], keep === 'start' ? 'p1' : 'p0', p)
}

/**
 * A copy of a run, d to the right of the way it runs (left if d is below 0), its corners
 * kept sharp. Ends that sat on other lead or the panel's edge (`rests`) still reach it.
 */
export function offsetRun(run: Run, d: number, rests: LeadLine[], id: () => string): LeadLine[] {
  const parts = run.lines.map((l) => beside(l, d, id))
  const out: LeadLine[] = []
  const join = (a: LeadLine, b: LeadLine): [LeadLine | null, LeadLine[]] => {
    if (dist(a.p1, b.p0) < 0.02) {
      const m = lerp(a.p1, b.p0, 0.5)
      return [shiftEnd(a, 'p1', m), [shiftEnd(b, 'p0', m)]]
    }
    const x = crossing(a, b)
    if (x) {
      const [l, r] = [cutAt(a, x, 'start'), cutAt(b, x, 'end')]
      if (l && r) return [l, [r]]
    }
    // outside a corner: carry both on until they meet, if that isn't absurdly far
    const [u, v] = [heading(a, 'p1'), heading(b, 'p0')]
    const m = lineIntersection(a.p1, u, b.p0, v)
    if (m && dot(sub(m, a.p1), u) > -1e-6 && dot(sub(m, b.p0), v) < 1e-6 && dist(m, a.p1) < Math.abs(d) * 4) {
      const extra: LeadLine[] = []
      let left = a
      let right = b
      if (isCurve(a)) extra.push({ id: id(), p0: a.p1, p1: m })
      else left = { ...a, p1: m }
      if (isCurve(b)) extra.push({ id: id(), p0: m, p1: b.p0 })
      else right = { ...b, p0: m }
      return [left, [...extra, right]]
    }
    return [a, [{ id: id(), p0: a.p1, p1: b.p0 }, b]]
  }
  parts.flat().forEach((l, i) => {
    if (!i) return void out.push(l)
    const [prev, more] = join(out[out.length - 1], l)
    out.splice(-1, 1, ...(prev ? [prev] : []), ...more)
  })
  if (run.closed && out.length > 1) {
    const [last, more] = join(out[out.length - 1], out[0])
    // the first line comes back as the last of `more`
    const first = more[more.length - 1]
    out[0] = first
    out.splice(-1, 1, ...(last ? [last] : []), ...more.slice(0, -1))
  } else if (!run.closed) {
    const [start, end] = [run.lines[0], run.lines[run.lines.length - 1]]
    out[0] = reach(out[0], 'p0', start.p0, d, rests)
    out[out.length - 1] = reach(out[out.length - 1], 'p1', end.p1, d, rests)
  }
  return out.filter((l) => isCurve(l) || dist(l.p0, l.p1) > 1e-4)
}

/** Trim or lengthen an end so it sits on whatever the original's end sat on. */
function reach(l: LeadLine, end: 'p0' | 'p1', was: Pt, d: number, rests: LeadLine[]): LeadLine {
  const hosts = rests.filter((h) => nearestOnLine(h, was).d < JOIN)
  if (!hosts.length) return l
  const near = Math.abs(d) * 6 + 0.05
  const hits: Pt[] = []
  const pts = flattenLine(l, 0.002)
  const out = scale(leaving(l, end), -1)
  // past its end a straight copy carries straight on, and a curved one keeps curving
  const ts = Array.from({ length: isCurve(l) ? 60 : 0 }, (_, i) => (end === 'p1' ? 1 + (i + 1) / 60 : -(i + 1) / 60))
  const on = isCurve(l) ? ts.map((t) => pointAt(l, t)) : [add(l[end], scale(out, near))]
  const path = end === 'p1' ? [...pts, ...on] : [...on.reverse(), ...pts]
  // the edge can turn a corner within reach
  const all = rests.filter((h) => hosts.includes(h) || hosts.some((g) => [g.p0, g.p1].some((q) => dist(q, h.p0) < JOIN || dist(q, h.p1) < JOIN)))
  for (const h of all) {
    const q = flattenLine(h, 0.002)
    for (let i = 1; i < path.length; i++)
      for (let j = 1; j < q.length; j++) {
        const x = segmentIntersection(path[i - 1], path[i], q[j - 1], q[j])
        if (x && dist(x.p, l[end]) < near) hits.push(nearestOnLine(h, x.p).point)
      }
  }
  const p = hits.sort((a, b) => dist(a, l[end]) - dist(b, l[end]))[0]
  if (!p) return l
  if (nearestOnLine(l, p).d < 1e-3) return cutAt(l, p, end === 'p1' ? 'start' : 'end') ?? l
  if (!isCurve(l)) return shiftEnd(l, end, p)
  const from = [l[end], ...ts.map((t) => pointAt(l, t))]
  const t = [end === 'p1' ? 1 : 0, ...ts]
  const i = from.findIndex((q, k) => k > 0 && closestOnSegment(p, from[k - 1], q).d < 0.003)
  if (i < 0) return shiftEnd(l, end, p)
  const far = t[i - 1] + (t[i] - t[i - 1]) * closestOnSegment(p, from[i - 1], from[i]).t
  const [a, b] = splitCubic([l.p0, l.c1!, l.c2!, l.p1], far)
  const [p0, c1, c2, p1] = end === 'p1' ? a : b
  return shiftEnd({ ...l, p0, c1, c2, p1 }, end, p)
}

/** The two sides of what is selected, named as you see them: inside and outside, or above and below, left and right. */
export function sidesOf(runs: Run[]): { label: string; /** which way each run is offset */ signs: number[] }[] {
  if (runs.every((r) => r.closed)) {
    const signs = runs.map((r) => (signedArea(r.lines.flatMap((l) => flattenLine(l).slice(0, -1))) > 0 ? 1 : -1))
    return [
      { label: 'Inside', signs },
      { label: 'Outside', signs: signs.map((s) => -s) },
    ]
  }
  const ways = runs.map((r) => norm(sub(r.lines[r.lines.length - 1].p1, r.lines[0].p0)))
  const main = ways.reduce((a, w) => add(a, dot(a, w) < 0 ? scale(w, -1) : w), { x: 0, y: 0 })
  const flat = Math.abs(main.x) >= Math.abs(main.y)
  // the side whose normal points down (or right)
  const plus = ways.map((w) => ((flat ? perp(w).y : perp(w).x) >= 0 ? 1 : -1))
  return [
    { label: flat ? 'Above' : 'Left', signs: plus.map((s) => -s) },
    { label: flat ? 'Below' : 'Right', signs: plus },
  ]
}

/** Copies of the lines on one side, d away. */
export const offsetLines = (runs: Run[], signs: number[], d: number, rests: LeadLine[], id: () => string): LeadLine[] => runs.flatMap((r, i) => offsetRun(r, signs[i] * d, rests, id))

/** Angle of a direction as people say it: 0 to the right, 90 straight up. */
export const angleOf = (v: Pt) => (Math.round((((Math.atan2(-v.y, v.x) * 180) / Math.PI + 360) % 360) * 10) % 3600) / 10
export const atAngle = (deg: number): Pt => ({ x: Math.cos((deg * Math.PI) / 180), y: -Math.sin((deg * Math.PI) / 180) })
