/** Rounding the corners where two lines meet. */
import type { LeadLine, Pt } from '../model/types'
import { flattenLine, isCurve, nearestOnLine, splitLine } from './bezier'
import type { Network, Twin } from './joints'
import { add, dist, dot, norm, scale, segmentIntersection, sub } from './vec'

type End = { id: string; end: 'p0' | 'p1' }
export type Corner = { joint: number; a: End; b: End; /** how far the lead turns there, radians */ turn: number }

const JOIN = 0.011
/** Less than this is as good as smooth already. */
const LEAST_TURN = (10 * Math.PI) / 180

/** Which way a line leaves one of its ends. */
export function leaving(l: LeadLine, end: 'p0' | 'p1'): Pt {
  const from = l[end]
  const order = end === 'p0' ? [l.c1, l.c2, l.p1] : [l.c2, l.c1, l.p0]
  return norm(sub(order.find((q) => q && dist(q, from) > 1e-6) ?? from, from))
}

const lengthOf = (l: LeadLine) => {
  const pts = flattenLine(l, 0.002)
  return pts.reduce((t, p, i) => (i ? t + dist(pts[i - 1], p) : 0), 0)
}

/** Where on a line (0 to 1) you are after going some way along it from one end. */
function along(l: LeadLine, end: 'p0' | 'p1', far: number): number {
  const pts = flattenLine(l, 0.002)
  if (end === 'p1') pts.reverse()
  let left = far
  for (let i = 1; i < pts.length; i++) {
    const step = dist(pts[i - 1], pts[i])
    if (step >= left && step > 0) return nearestOnLine(l, add(pts[i - 1], scale(sub(pts[i], pts[i - 1]), left / step))).t
    left -= step
  }
  return end === 'p0' ? 1 : 0
}

/** Corners made by just two of these lines. One that sits on other lead or the panel's edge has to stay there. */
export function cornersOf(net: Network, ids: string[]): Corner[] {
  const set = new Set(ids)
  return net.joints.flatMap((j, joint) => {
    const mine = j.ends.filter((e) => set.has(e.id))
    if (j.host || net.pinned.has(joint) || mine.length !== 2 || mine[0].id === mine[1].id) return []
    const [u, v] = mine.map((e) => leaving(net.byId.get(e.id)!, e.end))
    const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(u, v))))
    return turn < LEAST_TURN || turn > Math.PI - 0.02 ? [] : [{ joint, a: mine[0], b: mine[1], turn }]
  })
}

/** An arc-like curve from a to b, leaving a along u and arriving at b against v. */
function bend(a: Pt, u: Pt, b: Pt, v: Pt): Pick<LeadLine, 'c1' | 'c2'> {
  const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot(u, v))))
  const h = turn < 1e-3 ? dist(a, b) / 3 : (dist(a, b) * (4 / 3) * Math.tan(turn / 4)) / (2 * Math.sin(turn / 2))
  return { c1: add(a, scale(u, -h)), c2: add(b, scale(v, -h)) }
}

/**
 * Round the corners where the chosen lines meet, and the matching ones. Short lines get a
 * smaller curve, so there is always some of each line left. Other lead that met at the
 * corner is taken on to the curve.
 */
export function roundCorners(net: Network, ids: string[], radius: number, id: () => string, twins: Twin[] = []): { lines: LeadLine[]; made: string[] } {
  const groups = new Map<number, Set<string>>([[0, new Set(ids)]])
  for (const t of twins) groups.set(t.copy, (groups.get(t.copy) ?? new Set()).add(t.id))
  const corners = new Map<string, Corner>()
  for (const g of groups.values()) for (const c of cornersOf(net, [...g])) corners.set(`${c.joint} ${[c.a.id, c.b.id].sort().join()}`, c)

  const key = (e: End) => `${e.id} ${e.end}`
  const cornered = new Set([...corners.values()].flatMap((c) => [key(c.a), key(c.b)]))
  const room = (e: End) => lengthOf(net.byId.get(e.id)!) * (cornered.has(key({ id: e.id, end: e.end === 'p0' ? 'p1' : 'p0' })) ? 0.45 : 0.85)
  /** how far each end is cut back */
  const cut = new Map<string, number>()
  for (const c of corners.values()) {
    const d = Math.min(radius * Math.tan(c.turn / 2), room(c.a), room(c.b))
    for (const e of [c.a, c.b]) cut.set(key(e), Math.min(cut.get(key(e)) ?? Infinity, d))
  }
  const short = new Map<string, LeadLine>()
  for (const l of net.lines) {
    const [a, b] = [cut.get(`${l.id} p0`), cut.get(`${l.id} p1`)]
    if (a === undefined && b === undefined) continue
    const t0 = a === undefined ? 0 : along(l, 'p0', a)
    const t1 = b === undefined ? 1 : along(l, 'p1', b)
    let out = l
    if (t1 < 1) out = splitLine(out, t1, l.id, l.id)[0]
    if (t0 > 0) out = splitLine(out, t0 / t1, l.id, l.id)[1]
    short.set(l.id, out)
  }
  const curves: { joint: number; line: LeadLine }[] = [...corners.values()].map((c) => {
    const [a, b] = [c.a, c.b].map((e) => ({ p: short.get(e.id)![e.end], out: leaving(short.get(e.id)!, e.end) }))
    return { joint: c.joint, line: { id: id(), p0: a.p, p1: b.p, ...bend(a.p, a.out, b.p, b.out) } }
  })
  // whatever ended at a corner, or on a part that was cut away, goes on to the curve
  const reach = (l: LeadLine, end: 'p0' | 'p1', to: LeadLine): LeadLine => {
    let p = nearestOnLine(to, l[end]).point
    if (!isCurve(l)) {
      const far = end === 'p0' ? l.p1 : l.p0
      const d = norm(sub(l[end], far))
      const pts = flattenLine(to, 0.001)
      const hits = pts.flatMap((q, i) => (i ? (segmentIntersection(far, add(l[end], scale(d, 2 * radius + 1)), pts[i - 1], q)?.p ?? []) : []))
      if (hits.length) p = nearestOnLine(to, hits.sort((x, y) => dist(x, l[end]) - dist(y, l[end]))[0]).point
    }
    const by = sub(p, l[end])
    const c = end === 'p0' ? 'c1' : 'c2'
    return { ...l, [end]: p, ...(isCurve(l) ? { [c]: add(l[c]!, by) } : {}) }
  }
  net.joints.forEach((j, k) => {
    if (net.pinned.has(k)) return
    const host = j.host && j.host !== 'edge' ? j.host : null
    const lost = host && short.has(host.id) && nearestOnLine(short.get(host.id)!, j.p).d > JOIN
    const here = curves.filter((c) => c.joint === k || (lost && nearestOnLine(c.line, j.p).d < 2 * radius + 1))
    if (!here.length) return
    const to = here.map((c) => c.line).sort((a, b) => nearestOnLine(a, j.p).d - nearestOnLine(b, j.p).d)[0]
    for (const e of j.ends) if (!cut.has(key(e))) short.set(e.id, reach(short.get(e.id) ?? net.byId.get(e.id)!, e.end, to))
  })
  return { lines: [...net.lines.map((l) => short.get(l.id) ?? l), ...curves.map((c) => c.line)], made: curves.map((c) => c.line.id) }
}

