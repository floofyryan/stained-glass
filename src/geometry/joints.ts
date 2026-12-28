/**
 * What is joined to what, and keeping it joined while lines are dragged. Ends that
 * share a point are one joint. A joint can also rest partway along another line or
 * the panel's edge (its host), and then it slides along the host instead of coming off.
 */
import type { LeadLine, PieceAssignment, Pt } from '../model/types'
import { cubicAt, flattenLine, isCurve, nearestOnLine, splitLine } from './bezier'
import { pointInShape } from './polygon'
import type { Piece } from './regions'
import { add, cross, dist, dot, norm, scale, segmentIntersection, sub } from './vec'

/** in: closer than this is joined (the piece finder joins within 0.01) */
const JOIN = 0.011

type End = { id: string; end: 'p0' | 'p1' }
export type Joint = { p: Pt; ends: End[]; /** the line it rests on, or the panel's edge */ host?: LeadLine | 'edge'; /** how far along that line */ t: number }
export type Network = { lines: LeadLine[]; edge: LeadLine[]; byId: Map<string, LeadLine>; joints: Joint[]; at: Map<string, number> }

const endKey = (id: string, end: 'p0' | 'p1') => `${id} ${end}`
const pointOn = (l: LeadLine, t: number): Pt => (isCurve(l) ? cubicAt([l.p0, l.c1!, l.c2!, l.p1], t) : add(l.p0, scale(sub(l.p1, l.p0), t)))
const mayTouch = (l: LeadLine, p: Pt) => {
  const q = [l.p0, l.p1, l.c1 ?? l.p0, l.c2 ?? l.p1]
  return p.x > Math.min(...q.map((a) => a.x)) - JOIN && p.x < Math.max(...q.map((a) => a.x)) + JOIN && p.y > Math.min(...q.map((a) => a.y)) - JOIN && p.y < Math.max(...q.map((a) => a.y)) + JOIN
}
const nearestOf = (ls: LeadLine[], p: Pt) => ls.map((l) => nearestOnLine(l, p)).reduce((a, b) => (b.d < a.d ? b : a), { point: p, t: 0, d: Infinity })

export function networkOf(lines: LeadLine[], edge: LeadLine[]): Network {
  const joints: Joint[] = []
  const at = new Map<string, number>()
  for (const l of lines)
    for (const end of ['p0', 'p1'] as const) {
      let k = joints.findIndex((j) => dist(j.p, l[end]) < JOIN)
      if (k < 0) k = joints.push({ p: l[end], ends: [], t: 0 }) - 1
      joints[k].ends.push({ id: l.id, end })
      at.set(endKey(l.id, end), k)
    }
  for (const j of joints) {
    for (const l of lines) {
      if (j.ends.some((e) => e.id === l.id) || !mayTouch(l, j.p)) continue
      const n = nearestOnLine(l, j.p)
      if (n.d < JOIN) {
        j.host = l
        j.t = n.t
        break
      }
    }
    if (!j.host && nearestOf(edge, j.p).d < JOIN) j.host = 'edge'
  }
  return { lines, edge, byId: new Map(lines.map((l) => [l.id, l])), joints, at }
}

/** Lines that would be pulled along if these were changed: their ends rest on them. */
export const restingOn = (net: Network, ids: Iterable<string>) => {
  const s = new Set(ids)
  return new Set(net.joints.flatMap((j) => (j.host && j.host !== 'edge' && s.has(j.host.id) ? j.ends.map((e) => e.id) : [])))
}

/** Where a straight run through `from` along `dir` meets a path, nearest to `want`. */
function meet(from: Pt, dir: Pt, path: Pt[], want: Pt, ok: (p: Pt) => boolean = () => true): Pt | null {
  const a = add(from, scale(dir, -1e4))
  const b = add(from, scale(dir, 1e4))
  let best: Pt | null = null
  for (let i = 0; i + 1 < path.length; i++) {
    if (Math.abs(cross(dir, norm(sub(path[i + 1], path[i])))) < 0.05) continue // as good as parallel
    const x = segmentIntersection(a, b, path[i], path[i + 1])
    if (x && ok(x.p) && (!best || dist(x.p, want) < dist(best, want))) best = x.p
  }
  return best
}

/** The lines after some joints have moved, with everything resting on them brought along. */
function settle(net: Network, place: (k: number, now: (id: string) => LeadLine) => Pt | null, held: Set<number>): LeadLine[] {
  const pos = new Map<number, Pt>()
  const shift = (id: string, end: 'p0' | 'p1'): Pt | null => {
    const k = net.at.get(endKey(id, end))!
    const p = pos.get(k)
    return p ? sub(p, net.joints[k].p) : null
  }
  const now = (id: string): LeadLine => {
    const l = net.byId.get(id)!
    const a = shift(id, 'p0')
    const b = shift(id, 'p1')
    if (!a && !b) return l
    const o = { x: 0, y: 0 }
    return { ...l, p0: add(l.p0, a ?? o), p1: add(l.p1, b ?? o), ...(isCurve(l) ? { c1: add(l.c1!, a ?? o), c2: add(l.c2!, b ?? o) } : {}) }
  }
  // what rests on a line that moved moves too, and so on along the chain
  for (let round = 0; round < 8; round++) {
    let changed = false
    net.joints.forEach((j, k) => {
      let p: Pt | null = null
      if (held.has(k)) p = place(k, now)
      else if (j.host && j.host !== 'edge') {
        const host = now(j.host.id)
        if (host !== j.host) p = ride(net, j, host, now)
      }
      if (!p) return
      const was = pos.get(k) ?? j.p
      if (dist(was, p) > 1e-7) {
        pos.set(k, p)
        changed = true
      }
    })
    if (!changed) break
  }
  return net.lines.map((l) => now(l.id))
}

/** A joint resting on a line that moved: straight lines keep their direction and get longer or shorter. */
function ride(net: Network, j: Joint, host: LeadLine, now: (id: string) => LeadLine): Pt {
  const along = pointOn(host, j.t)
  const ls = j.ends.map((e) => ({ l: net.byId.get(e.id)!, far: now(e.id)[e.end === 'p0' ? 'p1' : 'p0'], e }))
  if (ls.some(({ l }) => isCurve(l))) return along
  const dirs = ls.map(({ l, e }) => norm(e.end === 'p0' ? sub(l.p0, l.p1) : sub(l.p1, l.p0)))
  if (dirs.some((d) => Math.abs(cross(d, dirs[0])) > 0.01)) return along
  const p = meet(ls[0].far, dirs[0], flattenLine(host), along, (q) => ls.every(({ far }, i) => dot(sub(q, far), dirs[i]) > 0.05))
  return p ?? along
}

/** Drag whole lines. Lines joined to them stretch, and their own ends slide along whatever they rest on. */
export function dragLines(net: Network, ids: string[], by: Pt): LeadLine[] {
  const set = new Set(ids)
  const all = net.lines.every((l) => set.has(l.id))
  const held = new Set(ids.flatMap((id) => [net.at.get(endKey(id, 'p0'))!, net.at.get(endKey(id, 'p1'))!]))
  return settle(
    net,
    (k, now) => {
      const j = net.joints[k]
      const want = add(j.p, by)
      if (all || !j.host || (j.host !== 'edge' && set.has(j.host.id))) return want
      const paths = j.host === 'edge' ? net.edge : [now(j.host.id)]
      const mine = j.ends.filter((e) => set.has(e.id)).map((e) => net.byId.get(e.id)!)
      if (mine.length === 1 && !isCurve(mine[0])) {
        const d = norm(sub(mine[0].p1, mine[0].p0))
        const hits = paths.flatMap((l) => meet(want, d, flattenLine(l), want) ?? [])
        const p = hits.sort((a, b) => dist(a, want) - dist(b, want))[0]
        if (p && dist(p, want) < 3 * Math.hypot(by.x, by.y) + 0.01) return p
      }
      return nearestOf(paths, want).point
    },
    held,
  )
}

/** Drag one joint: every end there goes along, and so do lines resting on the ones it changes. */
export const dragJoint = (net: Network, k: number, to: Pt): LeadLine[] => settle(net, () => to, new Set([k]))

/** Move one line's end by itself, out of its joint. */
export function pullEnd(lines: LeadLine[], id: string, end: 'p0' | 'p1', to: Pt): LeadLine[] {
  return lines.map((l) => {
    if (l.id !== id) return l
    const c = end === 'p0' ? 'c1' : 'c2'
    return { ...l, [end]: to, ...(isCurve(l) ? { [c]: add(l[c]!, sub(to, l[end])) } : {}) }
  })
}

/** Of the ends at a joint, the one whose line lies most nearly the way it is being pulled. */
export function endTowards(net: Network, k: number, dir: Pt): End {
  const d = norm(dir)
  const pull = (e: End) => {
    const l = net.byId.get(e.id)!
    const q = e.end === 'p0' ? (l.c1 && dist(l.c1, l.p0) > 1e-6 ? l.c1 : l.p1) : l.c2 && dist(l.c2, l.p1) > 1e-6 ? l.c2 : l.p0
    return dot(norm(sub(q, l[e.end])), d)
  }
  return net.joints[k].ends.reduce((a, b) => (pull(b) > pull(a) ? b : a))
}

/** The one joint all of these lines share, when there are two or more. */
export function sharedJoint(net: Network, ids: string[]): number | null {
  if (ids.length < 2) return null
  const k = net.joints.findIndex((j) => ids.every((id) => j.ends.some((e) => e.id === id)))
  return k < 0 ? null : k
}

/** The ends to pull back so the chosen lines come apart from each other (at a joint they share) or from the rest. */
export function endsToFree(net: Network, ids: string[]): End[] {
  const shared = sharedJoint(net, ids)
  if (shared !== null) return net.joints[shared].ends.filter((e) => ids.includes(e.id))
  const set = new Set(ids)
  return net.joints.flatMap((j) => {
    const mine = j.ends.filter((e) => set.has(e.id))
    if (mine.length) return mine.length < j.ends.length || (j.host && j.host !== 'edge' && !set.has(j.host.id)) ? mine : []
    // others resting on a chosen line
    return j.host && j.host !== 'edge' && set.has(j.host.id) ? j.ends : []
  })
}

/** Shorten those ends a little, so the joint is plainly open and each end can be picked up by itself. */
export function disconnect(net: Network, ids: string[]): LeadLine[] {
  const free = new Set(endsToFree(net, ids).map((e) => endKey(e.id, e.end)))
  return net.lines.map((l) => {
    const pts = flattenLine(l)
    let len = 0
    for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i])
    const cut = Math.min(0.25 / len, 0.2)
    const a = free.has(endKey(l.id, 'p0')) ? cut : 0
    const b = free.has(endKey(l.id, 'p1')) ? cut : 0
    let out = l
    if (b) out = { ...splitLine(out, 1 - b, l.id, l.id)[0] }
    if (a) out = { ...splitLine(out, a / (1 - b), l.id, l.id)[1] }
    return out
  })
}

/**
 * Keep each piece's glass when its outline was dragged: a glass choice is held at a
 * point, which a line may have passed over. Pieces are matched by the lines round them.
 */
export function keepGlass(assignments: PieceAssignment[], before: { pieces: Piece[]; lines: LeadLine[] }, after: { pieces: Piece[]; lines: LeadLine[] }): PieceAssignment[] {
  if (!assignments.length || before.pieces.length !== after.pieces.length) return assignments
  const key = (p: Piece) => `${p.area.toFixed(4)} ${p.label.x.toFixed(3)} ${p.label.y.toFixed(3)}`
  const [olds, news] = [new Set(before.pieces.map(key)), new Set(after.pieces.map(key))]
  const was = before.pieces.filter((p) => !news.has(key(p)))
  const now = after.pieces.filter((p) => !olds.has(key(p)))
  if (was.length !== now.length) return assignments
  const sides = (p: Piece, lines: LeadLine[]) => {
    const s = new Set<string>()
    for (const ring of [p.outer, ...p.holes])
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length]
        const m = scale(add(a, b), 0.5)
        for (const l of lines) if (!s.has(l.id) && mayTouch(l, m) && nearestOnLine(l, m).d < 0.02) s.add(l.id)
      })
    return s
  }
  const a = was.map((p) => sides(p, before.lines))
  const b = now.map((p) => sides(p, after.lines))
  const pairs = was.flatMap((p, i) =>
    now.map((q, k) => {
      const same = [...a[i]].filter((id) => b[k].has(id)).length
      return { i, k, cost: (a[i].size + b[k].size - 2 * same) * 1000 + dist(p.label, q.label) }
    }),
  )
  pairs.sort((x, y) => x.cost - y.cost)
  const to = new Map<number, number>()
  const taken = new Set<number>()
  for (const { i, k } of pairs) {
    if (to.has(i) || taken.has(k)) continue
    to.set(i, k)
    taken.add(k)
  }
  return assignments.map((g) => {
    const i = was.findIndex((p) => pointInShape(g.seed, p.outer, p.holes))
    if (i < 0) return g
    const q = now[to.get(i)!]
    return pointInShape(g.seed, q.outer, q.holes) ? g : { ...g, seed: q.label }
  })
}
