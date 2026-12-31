/**
 * What is joined to what, and keeping it joined while lines are dragged. Ends that
 * share a point are one joint. A joint can also rest partway along another line or
 * the panel's edge (its host), and then it slides along the host instead of coming off.
 */
import type { LeadLine, PaintStroke, PieceAssignment, Pt } from '../model/types'
import { cubicAt, flattenLine, isCurve, lineLength, nearestOnLine, splitLine } from './bezier'
import { pointInShape } from './polygon'
import { wholly } from './paint'
import { labelPoint, pieceAt, type Piece } from './regions'
import { applyAffine, invert, multiply, transformLine, type Affine } from './shapes'
import { add, cross, dist, dot, norm, scale, segmentIntersection, sub } from './vec'

/** in: closer than this is joined (the piece finder joins within 0.01) */
const JOIN = 0.011

type End = { id: string; end: 'p0' | 'p1' }
export type Joint = { p: Pt; ends: End[]; /** the line it rests on, or the panel's edge */ host?: LeadLine | 'edge'; /** how far along that line */ t: number }
export type Network = { lines: LeadLine[]; edge: LeadLine[]; byId: Map<string, LeadLine>; joints: Joint[]; at: Map<string, number>; /** joints with a locked line in them, which never move */ pinned: Set<number>; locked: Set<string>; /** lines that keep their shape: moved whole, never stretched (copper lettering) */ stiff: Set<string> }

const endKey = (id: string, end: 'p0' | 'p1') => `${id} ${end}`
const pointOn = (l: LeadLine, t: number): Pt => (isCurve(l) ? cubicAt([l.p0, l.c1!, l.c2!, l.p1], t) : add(l.p0, scale(sub(l.p1, l.p0), t)))
const mayTouch = (l: LeadLine, p: Pt) => {
  const q = [l.p0, l.p1, l.c1 ?? l.p0, l.c2 ?? l.p1]
  return p.x > Math.min(...q.map((a) => a.x)) - JOIN && p.x < Math.max(...q.map((a) => a.x)) + JOIN && p.y > Math.min(...q.map((a) => a.y)) - JOIN && p.y < Math.max(...q.map((a) => a.y)) + JOIN
}
const nearestOf = (ls: LeadLine[], p: Pt) => ls.map((l) => nearestOnLine(l, p)).reduce((a, b) => (b.d < a.d ? b : a), { point: p, t: 0, d: Infinity })

export function networkOf(lines: LeadLine[], edge: LeadLine[], locked: string[] = [], stiff: string[] = []): Network {
  const still = new Set(stiff)
  const joints: Joint[] = []
  const at = new Map<string, number>()
  for (const l of lines) {
    if (still.has(l.id)) continue
    for (const end of ['p0', 'p1'] as const) {
      let k = joints.findIndex((j) => dist(j.p, l[end]) < JOIN)
      if (k < 0) k = joints.push({ p: l[end], ends: [], t: 0 }) - 1
      joints[k].ends.push({ id: l.id, end })
      at.set(endKey(l.id, end), k)
    }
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
  return { lines, edge, byId: new Map(lines.map((l) => [l.id, l])), joints, at, locked: new Set(locked), stiff: still, pinned: new Set(joints.flatMap((j, k) => (j.ends.some((e) => locked.includes(e.id)) ? [k] : []))) }
}

/** Lines that would be pulled along if these were changed: their ends rest on them. */
export const restingOn = (net: Network, ids: Iterable<string>) => {
  const s = new Set(ids)
  return new Set(net.joints.flatMap((j) => (j.host && j.host !== 'edge' && s.has(j.host.id) ? j.ends.map((e) => e.id) : [])))
}

const mean = (ps: Pt[]): Pt => scale(ps.reduce(add), 1 / ps.length)
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => void (m.get(k)?.push(v) ?? m.set(k, [v]))
/** Where a map sends a direction. */
export const turn = (m: Affine, v: Pt): Pt => sub(applyAffine(m, v), applyAffine(m, { x: 0, y: 0 }))

/** Symmetric positions of whatever is at a point, itself first (see symmetryMaps). */
export type Maps = (at: Pt) => Affine[]
/** Line `id` is where symmetry puts line `from`; flip: it runs the other way. Copy says which of the symmetric positions. */
export type Twin = { from: string; id: string; flip: boolean; copy: number; m: Affine }

/** The lines that match these by symmetry. A line that is its own mirror image is its own twin. */
export function twinsOf(net: Network, ids: string[], maps: Maps): Twin[] {
  const near = 0.03
  const onEdge = (p: Pt) => nearestOf(net.edge, p).d < JOIN
  const twins: Twin[] = []
  for (const from of ids) {
    const l = net.byId.get(from)
    if (!l) continue
    maps(pointOn(l, 0.5)).forEach((m, copy) => {
      if (!copy) return
      const c = transformLine(l, m, from)
      const dir = norm(sub(c.p1, c.p0))
      // a copy may have been cut off, or run on, to end at the panel's edge
      const end = (want: Pt, got: Pt, straight: boolean) => dist(want, got) < near || (straight && Math.abs(cross(dir, sub(got, c.p0))) < near && onEdge(got))
      for (const flip of [false, true]) {
        const hit = net.lines.find((o) => {
          if (isCurve(o) !== isCurve(l)) return false
          const [a, b] = flip ? [o.p1, o.p0] : [o.p0, o.p1]
          const straight = !isCurve(o)
          if (!end(c.p0, a, straight) || !end(c.p1, b, straight)) return false
          return straight ? dot(sub(b, a), dir) > 0 && (dist(c.p0, a) < near || dist(c.p1, b) < near || dist(pointOn(o, 0.5), pointOn(c, 0.5)) < dist(c.p0, c.p1) / 2) : dist(pointOn(o, 0.5), pointOn(c, 0.5)) < near
        })
        if (hit) {
          twins.push({ from, id: hit.id, flip, copy, m })
          break
        }
      }
    })
  }
  return twins
}

/** How far each line goes when some are dragged. Lines chosen together with their own twins just move as asked. */
function movesOf(ids: string[], by: Pt, twins: Twin[]): Map<string, Pt> {
  const own = new Set(ids)
  const mirrored = !twins.some((t) => t.id !== t.from && own.has(t.id))
  const all = new Map<string, Pt[]>(ids.map((id) => [id, [by]]))
  if (mirrored) for (const t of twins) push(all, t.id, turn(t.m, by))
  return new Map([...all].map(([id, v]) => [id, mean(v)]))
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

/** Which way a line points as it leaves one of its ends. */
function heading(l: LeadLine, end: 'p0' | 'p1'): Pt {
  const [from, handle, far] = end === 'p1' ? [l.p1, l.c2, l.p0] : [l.p0, l.c1, l.p1]
  return norm(sub(from, handle && dist(handle, from) > 1e-6 ? handle : far))
}
/** They meet head on, near enough: one carries on where the other stops. */
const carriesOn = (a: Pt, b: Pt) => dot(a, b) < -0.94

/** The curve that carries on smoothly from this one, where only the two of them meet. */
function smooth(net: Network, k: number, l: LeadLine): LeadLine | null {
  const { ends, host } = net.joints[k]
  if (ends.length !== 2 || host || net.pinned.has(k)) return null
  const [own, other] = ends[0].id === l.id ? ends : [ends[1], ends[0]]
  const next = net.byId.get(other.id)!
  return next !== l && isCurve(next) && carriesOn(heading(l, own.end), heading(next, other.end)) ? next : null
}

/**
 * A curve is often many short ones joined smoothly. Rather than fold up the
 * first of them, a pull fades out along the curve, up to the next real joint.
 * Gives where the joints passed on the way go.
 */
function ease(net: Network, pulls: Map<number, Pt>, picked: Set<string>): Map<number, Pt> {
  const go = new Map<number, Pt>()
  for (const [k, by] of pulls) {
    const pull = Math.hypot(by.x, by.y)
    if (pull < 1e-9) continue
    for (const { id } of net.joints[k].ends) {
      let l = net.byId.get(id)!
      if (picked.has(id) || !isCurve(l)) continue
      const passed: { k: number; s: number }[] = []
      let here = k
      let s = 0
      for (;;) {
        const [a, b] = [net.at.get(endKey(l.id, 'p0'))!, net.at.get(endKey(l.id, 'p1'))!]
        here = here === a ? b : a
        s += lineLength(l)
        const next = smooth(net, here, l)
        if (!next || pulls.has(here) || here === k || s > 3 * pull) break
        passed.push({ k: here, s })
        l = next
      }
      const reach = Math.min(s, 3 * pull)
      for (const q of passed) go.set(q.k, add(go.get(q.k) ?? { x: 0, y: 0 }, scale(by, 1 - q.s / reach)))
    }
  }
  return new Map([...go].map(([k, by]) => [k, add(net.joints[k].p, by)]))
}

/** A line and the ones that carry on smoothly from it, for an end that slides along them. */
function runOf(net: Network, host: LeadLine): LeadLine[] {
  const out = [host]
  for (const start of ['p0', 'p1'] as const) {
    let l = host
    let end: 'p0' | 'p1' = start
    for (;;) {
      const k = net.at.get(endKey(l.id, end))
      const leaving = heading(l, end)
      const next: End | undefined = k === undefined ? undefined : net.joints[k].ends.find((e) => !out.some((o) => o.id === e.id) && carriesOn(heading(net.byId.get(e.id)!, e.end), leaving))
      if (!next) break
      l = net.byId.get(next.id)!
      end = next.end === 'p0' ? 'p1' : 'p0'
      out.push(l)
    }
  }
  return out
}

/**
 * The lines after some joints have moved, with everything resting on them brought along.
 * `held` joints go where `place` says; `moving` lines are being moved or changed themselves,
 * and `whole` says what becomes of the stiff ones.
 */
function settle(net: Network, place: (k: number, now: (id: string) => LeadLine) => Pt | null, held: Set<number>, moving = new Set<string>(), o: { shaped?: Map<string, Affine>; whole?: Map<string, LeadLine> } = {}): LeadLine[] {
  const { shaped, whole } = o
  const pos = new Map<number, Pt>()
  const pulls = new Map([...held].flatMap((k) => {
    const p = net.pinned.has(k) ? null : place(k, (id) => net.byId.get(id)!)
    return p ? [[k, sub(p, net.joints[k].p)] as const] : []
  }))
  const eased = ease(net, pulls, moving)
  const shift = (id: string, end: 'p0' | 'p1'): Pt | null => {
    const k = net.at.get(endKey(id, end))
    const p = k === undefined ? undefined : pos.get(k)
    return p ? sub(p, net.joints[k!].p) : null
  }
  const now = (id: string): LeadLine => {
    const l = whole?.get(id) ?? net.byId.get(id)!
    const a = shift(id, 'p0')
    const b = shift(id, 'p1')
    const o = { x: 0, y: 0 }
    const m = isCurve(l) ? shaped?.get(id) : undefined
    if (m) {
      // turned, flipped or resized: the bend goes with it
      const [p0, p1] = [add(l.p0, a ?? o), add(l.p1, b ?? o)]
      return { ...l, p0, p1, c1: add(applyAffine(m, l.c1!), sub(p0, applyAffine(m, l.p0))), c2: add(applyAffine(m, l.c2!), sub(p1, applyAffine(m, l.p1))) }
    }
    if (!a && !b) return l
    return { ...l, p0: add(l.p0, a ?? o), p1: add(l.p1, b ?? o), ...(isCurve(l) ? { c1: add(l.c1!, a ?? o), c2: add(l.c2!, b ?? o) } : {}) }
  }
  // what rests on a line that moved moves too, and so on along the chain
  for (let round = 0; round < 8; round++) {
    let changed = false
    net.joints.forEach((j, k) => {
      if (net.pinned.has(k)) return
      let p: Pt | null = null
      if (held.has(k)) p = place(k, now)
      else if (eased.has(k)) p = eased.get(k)!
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

/** Drag whole lines. Lines joined to them stretch, their own ends slide along whatever they rest on, and twins move to match. */
export function dragLines(net: Network, ids: string[], by: Pt, twins: Twin[] = []): LeadLine[] {
  const moves = movesOf(ids, by, twins)
  const set = new Set(moves.keys())
  // the whole design goes as it is, past the edge if need be
  const all = net.lines.length > 1 && net.lines.every((l) => ids.includes(l.id))
  return settle(
    net,
    (k, now) => {
      const j = net.joints[k]
      const go = mean(j.ends.flatMap((e) => moves.get(e.id) ?? []))
      const want = add(j.p, go)
      if (all || !j.host || (j.host !== 'edge' && set.has(j.host.id))) return want
      const paths = j.host === 'edge' ? net.edge : runOf(net, j.host).filter((l) => l === j.host || (!set.has(l.id) && !j.ends.some((e) => e.id === l.id))).map((l) => now(l.id))
      const mine = j.ends.filter((e) => set.has(e.id)).map((e) => net.byId.get(e.id)!)
      if (mine.length === 1 && !isCurve(mine[0])) {
        const d = norm(sub(mine[0].p1, mine[0].p0))
        const hits = paths.flatMap((l) => meet(want, d, flattenLine(l), want) ?? [])
        const p = hits.sort((a, b) => dist(a, want) - dist(b, want))[0]
        if (p && dist(p, want) < 3 * Math.hypot(by.x, by.y) + 0.01) return p
      }
      return nearestOf(paths, want).point
    },
    endsOf(net, set),
    set,
    { whole: new Map([...moves].flatMap(([id, d]) => (net.stiff.has(id) ? [[id, movedBy(net.byId.get(id)!, d)] as const] : []))) },
  )
}

/** The joints these lines end at. */
const endsOf = (net: Network, ids: Iterable<string>) => new Set([...ids].flatMap((id) => [net.at.get(endKey(id, 'p0')), net.at.get(endKey(id, 'p1'))].flatMap((k) => k ?? [])))
const movedBy = (l: LeadLine, d: Pt): LeadLine => ({ ...l, p0: add(l.p0, d), p1: add(l.p1, d), ...(isCurve(l) ? { c1: add(l.c1!, d), c2: add(l.c2!, d) } : {}) })

/** What happens to each line when some are moved, turned, flipped or resized by a map: twins get the matching change. */
export function changeOf(ids: string[], m: Affine, twins: Twin[] = []): Map<string, Affine> {
  const own = new Set(ids)
  const out = new Map(ids.map((id) => [id, m]))
  if (!twins.some((t) => own.has(t.id))) for (const t of twins) if (!out.has(t.id)) out.set(t.id, multiply(t.m, multiply(m, invert(t.m))))
  return out
}

/** Turn, flip or resize lines. Lines joined to them stretch to follow, unless they are changed alone. */
export function reshapeLines(net: Network, change: Map<string, Affine>, alone = false): LeadLine[] {
  if (alone)
    return net.lines.map((l) => {
      const m = change.get(l.id)
      return m ? { ...l, ...transformLine(l, m, l.id) } : l
    })
  return settle(
    net,
    (k) => {
      const j = net.joints[k]
      return mean(j.ends.flatMap((e) => (change.has(e.id) ? [applyAffine(change.get(e.id)!, j.p)] : [])))
    },
    endsOf(net, change.keys()),
    new Set(change.keys()),
    { shaped: change, whole: new Map([...change].flatMap(([id, m]) => (net.stiff.has(id) ? [[id, { ...net.byId.get(id)!, ...transformLine(net.byId.get(id)!, m, id) }] as const] : []))) },
  )
}

/** Drag one joint: every end there goes along, and so do lines resting on the ones it changes. */
export function dragJoint(net: Network, k: number, to: Pt, maps: Maps = () => []): LeadLine[] {
  const go = new Map<number, Pt[]>([[k, [to]]])
  maps(net.joints[k].p).forEach((m, copy) => {
    const p = applyAffine(m, net.joints[k].p)
    const twin = copy ? net.joints.findIndex((j) => dist(j.p, p) < 0.03) : -1
    if (twin >= 0) push(go, twin, applyAffine(m, to))
  })
  return settle(net, (i) => mean(go.get(i)!), new Set(go.keys()))
}

/** Drag lines away from whatever they touch. */
export function dragAlone(lines: LeadLine[], ids: string[], by: Pt, twins: Twin[] = []): LeadLine[] {
  const moves = movesOf(ids, by, twins)
  return lines.map((l) => {
    const d = moves.get(l.id)
    return d ? movedBy(l, d) : l
  })
}

/** After curve handles were dragged on some lines, bend their twins to match. */
export function bendTwins(lines: LeadLine[], twins: Twin[]): LeadLine[] {
  const byId = new Map(lines.map((l) => [l.id, l]))
  const bent = new Map<string, LeadLine>()
  for (const t of twins) {
    const l = byId.get(t.from)!
    const own = byId.get(t.id)!
    if (t.id === t.from || !isCurve(l) || !isCurve(own)) continue
    const [a, b] = [applyAffine(t.m, l.c1!), applyAffine(t.m, l.c2!)]
    bent.set(t.id, { ...own, c1: t.flip ? b : a, c2: t.flip ? a : b })
  }
  return lines.map((l) => bent.get(l.id) ?? l)
}

/** Move one line's end by itself, out of its joint, and its twins' ends out of theirs. */
export function pullEnd(lines: LeadLine[], id: string, end: 'p0' | 'p1', to: Pt, twins: Twin[] = []): LeadLine[] {
  const go = new Map<string, Pt[]>([[endKey(id, end), [to]]])
  const other = end === 'p0' ? 'p1' : 'p0'
  for (const t of twins) if (t.from === id) push(go, endKey(t.id, t.flip ? other : end), applyAffine(t.m, to))
  return lines.map((l) => {
    const out = { ...l }
    let moved = false
    for (const e of ['p0', 'p1'] as const) {
      const ps = go.get(endKey(l.id, e))
      if (!ps) continue
      const p = mean(ps)
      const c = e === 'p0' ? 'c1' : 'c2'
      out[e] = p
      if (isCurve(l)) out[c] = add(l[c]!, sub(p, l[e]))
      moved = true
    }
    return moved ? out : l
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

/** Shorten those ends a little, so the joint is plainly open and each end can be picked up by itself. The same is done to twins. */
export function disconnect(net: Network, ids: string[], twins: Twin[] = []): LeadLine[] {
  const groups = new Map<number, string[]>([[0, ids]])
  for (const t of twins) push(groups, t.copy, t.id)
  const free = new Set([...groups.values()].flatMap((g) => endsToFree(net, [...new Set(g)])).map((e) => endKey(e.id, e.end)))
  return net.lines.map((l) => {
    if (net.locked.has(l.id)) return l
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

/** The lines round a piece. */
export function sidesOf(p: Piece, lines: LeadLine[]): Set<string> {
  const s = new Set<string>()
  for (const ring of [p.outer, ...p.holes])
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const m = scale(add(a, b), 0.5)
      for (const l of lines) if (!s.has(l.id) && mayTouch(l, m) && nearestOnLine(l, m).d < 0.02) s.add(l.id)
    })
  return s
}

/** Pieces with nothing but these lines round them: they belong to the lines, wherever those go. */
export function ownPieces(pieces: Piece[], lines: LeadLine[], ids: { has: (id: string) => boolean }): Piece[] {
  const mine = lines.filter((l) => ids.has(l.id))
  if (!mine.length) return []
  return pieces.filter((p) => {
    if (p.edgeKinds.includes('border') || p.holeEdgeKinds.some((h) => h.includes('border'))) return false
    return [p.outer, ...p.holes].every((ring) =>
      ring.every((a, i) => {
        const m = scale(add(a, ring[(i + 1) % ring.length]), 0.5)
        return mine.some((l) => mayTouch(l, m) && nearestOnLine(l, m).d < 0.02)
      }),
    )
  })
}

export type Design = { pieces: Piece[]; lines: LeadLine[] }

/**
 * Glass after lines were moved, turned or resized (`change`), or added (with nothing in `before`).
 * Pieces made only of those lines take their glass along; what they land on keeps its own.
 */
export function carryGlass(assignments: PieceAssignment[], before: Design, after: Design, change: Map<string, Affine>): PieceAssignment[] {
  if (!assignments.length) return assignments
  if (before.pieces.length === after.pieces.length) return keepGlass(assignments, before, after)
  const holds = (ps: Piece[], q: Pt) => ps.find((p) => pointInShape(q, p.outer, p.holes))
  const taken = ownPieces(before.pieces, before.lines, change)
  const landed = ownPieces(after.pieces, after.lines, change)
  return assignments.map((g) => {
    const from = holds(taken, g.seed)
    if (from) return { ...g, seed: applyAffine(change.get([...sidesOf(from, before.lines)].find((id) => change.has(id))!)!, g.seed) }
    if (!holds(landed, g.seed)) return g
    // covered up: move to the biggest part of the piece it was in that is left
    const was = holds(before.pieces, g.seed)
    const left = was && after.pieces.filter((p) => !landed.includes(p) && pointInShape(p.label, was.outer, was.holes)).sort((a, b) => b.area - a.area)[0]
    return left ? { ...g, seed: left.label } : g
  })
}

/**
 * Keep each piece's glass when its outline was dragged: a glass choice is held at a
 * point, which a line may have passed over. Pieces are matched by the lines round them.
 */
export function keepGlass(assignments: PieceAssignment[], before: Design, after: Design): PieceAssignment[] {
  // a piece opened into its neighbour: there's no telling which is which
  if (!assignments.length || after.pieces.length < before.pieces.length) return assignments
  if (after.pieces.length > before.pieces.length) return followOutline(assignments, before, after)
  const key = (p: Piece) => `${p.area.toFixed(4)} ${p.label.x.toFixed(3)} ${p.label.y.toFixed(3)}`
  const [olds, news] = [new Set(before.pieces.map(key)), new Set(after.pieces.map(key))]
  const was = before.pieces.filter((p) => !news.has(key(p)))
  const now = after.pieces.filter((p) => !olds.has(key(p)))
  if (was.length !== now.length) return assignments
  // the lines round a piece and those round a hole in it count apart: a shape on its own shares every line with what is behind it
  const rings = (p: Piece, lines: LeadLine[]) => new Set([...sidesOf({ ...p, holes: [] }, lines), ...p.holes.flatMap((h) => [...sidesOf({ ...p, outer: h, holes: [] }, lines)].map((id) => `hole ${id}`))])
  const a = was.map((p) => rings(p, before.lines))
  const b = now.map((p) => rings(p, after.lines))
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

/** The same where lines now cross and cut new pieces: a choice whose spot has left its piece goes to the middle of where that piece has gone. */
function followOutline(assignments: PieceAssignment[], before: Design, after: Design): PieceAssignment[] {
  const now = new Map(after.lines.map((l) => [l.id, l]))
  const moved = before.lines.flatMap((l) => {
    const n = now.get(l.id)
    return n && (['p0', 'p1', 'c1', 'c2'] as const).some((k) => n[k] !== l[k] && !(n[k] && l[k] && dist(n[k], l[k]) < 1e-9)) ? [[l, n] as const] : []
  })
  const carry = (q: Pt): Pt => {
    for (const [l, n] of moved) {
      const at = nearestOnLine(l, q)
      if (at.d < 1e-3) return pointOn(n, at.t)
    }
    return q
  }
  const lost = new Map<PieceAssignment, Pt>()
  const taken = new Set<Piece | undefined>()
  for (const a of assignments) {
    const own = pieceAt(before.pieces, a.seed)
    if (!own) continue
    const outer = own.outer.map(carry)
    const holes = own.holes.map((h) => h.map(carry))
    if (pointInShape(a.seed, outer, holes)) taken.add(pieceAt(after.pieces, a.seed))
    else lost.set(a, labelPoint(outer, holes))
  }
  return assignments.map((a) => {
    const seed = lost.get(a)
    const to = seed && pieceAt(after.pieces, seed)
    return to && !taken.has(to) ? { ...a, seed } : a
  })
}

/** Painted details drawn wholly on a piece that was moved, turned or resized go along with it. */
export function carryPaint(paint: PaintStroke[] | undefined, before: Design, change: Map<string, Affine>): PaintStroke[] | undefined {
  if (!paint?.length) return paint
  const own = ownPieces(before.pieces, before.lines, change)
  if (!own.length) return paint
  return paint.map((s) => {
    const on = wholly(s, own)
    if (!on) return s
    const m = change.get([...sidesOf(on, before.lines)].find((id) => change.has(id))!)!
    return { ...s, pts: s.pts.map((p) => applyAffine(m, p)) }
  })
}
