/**
 * Changing lead that's already drawn: bend a curve, move a joint, or move, turn
 * and size a whole shape. What touches the changed lines follows them, and the
 * other petals of a flower (or the same line on matching faces) can change too.
 */
import type { LeadLine, Object3D, Pt } from '../model/types'
import { isCurve, nearestOnLine } from './bezier'
import { mapLine, matchingFaceMaps } from './object3d'
import { pointAt, sameLine } from './shapes'
import { dist } from './vec'

const FIELDS = ['p0', 'p1', 'c1', 'c2'] as const
type Field = (typeof FIELDS)[number]
const P = (x: number, y: number): Pt => ({ x, y })
const moved = (a?: Pt, b?: Pt) => !!a && !!b && dist(a, b) > 1e-9

/** The lines of the shape `l` is part of (not the lead running on from it), or just itself. */
export const shapeOf = (lines: LeadLine[], l: LeadLine): LeadLine[] => (l.part && !l.part.join ? lines.filter((x) => x.part?.of === l.part!.of && !x.part.join) : [l])

/** The middle of a shape: what its petals turn round, or the average of its points (which moves and turns with it). */
export function shapeMiddle(ls: LeadLine[]): Pt {
  const turns = ls.filter((l) => l.part && l.part.n > 2)
  const ps = turns.length ? turns.flatMap((l) => [l.p0, l.p1]) : ls.flatMap((l) => [l.p0, l.p1, ...(l.c1 ? [l.c1, l.c2!] : [])])
  return P(ps.reduce((a, p) => a + p.x, 0) / ps.length, ps.reduce((a, p) => a + p.y, 0) / ps.length)
}

/** Which other line each line of a shape matches, and how to carry a point there. */
function twins(ls: LeadLine[]): ((l: LeadLine) => { to: LeadLine; of: (p: Pt) => Pt }[]) | null {
  const parts = ls.filter((l) => l.part && l.part.n > 1)
  if (!parts.length) return null
  const { n, mirror } = parts[0].part!
  const byKey = new Map(parts.map((l) => [`${l.part!.k}:${l.part!.turn}`, l]))
  // a shape that's been cut at an edge, or had a line taken out, changes a line at a time
  if (byKey.size !== parts.length || parts.length % n || parts.some((l) => !byKey.has(`${l.part!.k}:${(l.part!.turn + 1) % n}`))) return null
  if (mirror) {
    let axis: { m: Pt; u: Pt } | null = null
    for (const l of parts) {
      const o = byKey.get(`${l.part!.k}:${1 - l.part!.turn}`)!
      for (const f of ['p0', 'p1'] as const) {
        const d = dist(l[f], o[f])
        if (d > 1e-4 && (!axis || d > dist(axis.u, P(0, 0)))) axis = { m: P((l[f].x + o[f].x) / 2, (l[f].y + o[f].y) / 2), u: P(o[f].x - l[f].x, o[f].y - l[f].y) }
      }
      if (l.c1) {
        const d = dist(l.c1, o.c1!)
        if (d > 1e-4 && (!axis || d > dist(axis.u, P(0, 0)))) axis = { m: P((l.c1.x + o.c1!.x) / 2, (l.c1.y + o.c1!.y) / 2), u: P(o.c1!.x - l.c1.x, o.c1!.y - l.c1.y) }
      }
    }
    if (!axis) return null
    const { m, u } = axis, q = u.x ** 2 + u.y ** 2
    const of = (p: Pt) => {
      const k = (2 * ((p.x - m.x) * u.x + (p.y - m.y) * u.y)) / q
      return P(p.x - k * u.x, p.y - k * u.y)
    }
    return (l) => (l.part && l.part.n > 1 ? [{ to: byKey.get(`${l.part.k}:${1 - l.part.turn}`)!, of }] : [])
  }
  const c = shapeMiddle(parts)
  // which way round the turns run (a copy may have been mirrored)
  const a = byKey.get(`${parts[0].part!.k}:0`)!, b = byKey.get(`${parts[0].part!.k}:1`)!
  const way = (a.p0.x - c.x) * (b.p0.y - c.y) - (a.p0.y - c.y) * (b.p0.x - c.x) >= 0 ? 1 : -1
  return (l) =>
    l.part && l.part.n > 1
      ? Array.from({ length: n - 1 }, (_, i) => {
          const t = (way * 2 * Math.PI * (i + 1)) / n, cs = Math.cos(t), sn = Math.sin(t)
          return { to: byKey.get(`${l.part!.k}:${(l.part!.turn + i + 1) % n}`)!, of: (p: Pt) => P(c.x + (p.x - c.x) * cs - (p.y - c.y) * sn, c.y + (p.x - c.x) * sn + (p.y - c.y) * cs) }
        })
      : []
}

/** The same change made to the matching lines of the shape. */
function alike(lines: LeadLine[], edits: Map<string, LeadLine>): Map<string, LeadLine> {
  const out = new Map(edits)
  const by = new Map(lines.map((l) => [l.id, l]))
  const done = new Set<string>()
  for (const id of edits.keys()) {
    const l = by.get(id)
    if (!l?.part || l.part.join || done.has(l.part.of)) continue
    done.add(l.part.of)
    const ls = shapeOf(lines, l), to = twins(ls)
    if (!to) continue
    const touched: { l: LeadLine; f: Field; p: Pt }[] = []
    for (const x of ls) {
      const e = edits.get(x.id)
      if (e) for (const f of FIELDS) if (moved(x[f], e[f]) || (e[f] && !x[f])) touched.push({ l: x, f, p: e[f]! })
    }
    const count = new Map<string, number>()
    for (const t of touched) count.set(`${t.l.part!.k}${t.f}`, (count.get(`${t.l.part!.k}${t.f}`) ?? 0) + 1)
    for (const t of touched) {
      // a point every petal shares moves on its own
      if (count.get(`${t.l.part!.k}${t.f}`)! > 1) continue
      for (const w of to(t.l)) out.set(w.to.id, { ...(out.get(w.to.id) ?? w.to), [t.f]: w.of(t.p) })
    }
  }
  return out
}

/** Pairs of lines that are the same drawing on matching faces. */
export function facePairs(lines: LeadLine[], o: Object3D, face: number, ids: Set<string>): { from: string; to: string; carry: (l: LeadLine) => LeadLine }[] {
  const out: { from: string; to: string; carry: (l: LeadLine) => LeadLine }[] = []
  for (const { m } of matchingFaceMaps(o, face))
    for (const l of lines) {
      if (!ids.has(l.id)) continue
      const want = mapLine(l, m, l.id)
      const same = lines.find((x) => x.id !== l.id && isCurve(x) === isCurve(want) && sameLine(x, want, 1e-3))
      if (!same) continue
      const back = dist(same.p0, want.p0) > 1e-2
      out.push({
        from: l.id,
        to: same.id,
        carry: (e) => {
          const c = mapLine(e, m, same.id)
          return { ...same, p0: back ? c.p1 : c.p0, p1: back ? c.p0 : c.p1, ...(c.c1 ? { c1: back ? c.c2 : c.c1, c2: back ? c.c1 : c.c2 } : { c1: undefined, c2: undefined }) }
        },
      })
    }
  return out
}

/** Ends that met a changed line go with it. */
function follow(lines: LeadLine[], edits: Map<string, LeadLine>): LeadLine[] {
  const by = lines.filter((l) => edits.has(l.id))
  const at = (p: Pt): Pt | null => {
    for (const l of by) {
      const e = edits.get(l.id)!
      for (const f of ['p0', 'p1'] as const) if (dist(l[f], p) < 1e-3) return moved(l[f], e[f]) ? e[f] : p
    }
    for (const l of by) {
      const n = nearestOnLine(l, p)
      if (n.d < 0.012) return pointAt(edits.get(l.id)!, n.t)
    }
    return null
  }
  return lines.map((l) => {
    const e = edits.get(l.id)
    if (e) return e
    const a = at(l.p0), b = at(l.p1)
    if (!moved(l.p0, a ?? undefined) && !moved(l.p1, b ?? undefined)) return l
    const shift = (c: Pt | undefined, p: Pt, q: Pt | null) => (c && q ? P(c.x + q.x - p.x, c.y + q.y - p.y) : c)
    return { ...l, p0: a ?? l.p0, p1: b ?? l.p1, ...(l.c1 ? { c1: shift(l.c1, l.p0, a), c2: shift(l.c2, l.p1, b) } : {}) }
  })
}

export type FacePairs = ReturnType<typeof facePairs>

/** Make changes to lines, with everything that goes with them. `pairs` come from the lines before the change. */
export function adjust(lines: LeadLine[], edits: Map<string, LeadLine>, o: { alike: boolean; pairs?: FacePairs }): LeadLine[] {
  const all = o.alike ? alike(lines, edits) : new Map(edits)
  for (const p of o.pairs ?? []) {
    const e = all.get(p.from)
    if (e && !edits.has(p.to)) all.set(p.to, p.carry(e))
  }
  return follow(lines, all)
}

/** Move a joint: every line that ends there goes too, handles and all. */
export function moveJoint(lines: LeadLine[], at: Pt, to: Pt): Map<string, LeadLine> {
  const out = new Map<string, LeadLine>()
  for (const l of lines) {
    const a = dist(l.p0, at) < 1e-3, b = dist(l.p1, at) < 1e-3
    if (!a && !b) continue
    const d = P(to.x - at.x, to.y - at.y)
    const go = (p?: Pt) => p && P(p.x + d.x, p.y + d.y)
    out.set(l.id, { ...l, ...(a ? { p0: to } : {}), ...(b ? { p1: to } : {}), ...(l.c1 ? { c1: a ? go(l.c1) : l.c1, c2: b ? go(l.c2) : l.c2 } : {}) })
  }
  return out
}

/** Move a curve's handle; a curve that runs smoothly on from it stays smooth. */
export function moveHandle(lines: LeadLine[], l: LeadLine, which: 'c1' | 'c2', to: Pt, smooth = true): Map<string, LeadLine> {
  const out = new Map([[l.id, { ...l, [which]: to }]])
  if (!smooth) return out
  const a = which === 'c1' ? l.p0 : l.p1, v = P(l[which]!.x - a.x, l[which]!.y - a.y), w = P(to.x - a.x, to.y - a.y)
  const lv = Math.hypot(v.x, v.y), lw = Math.hypot(w.x, w.y)
  if (lv < 1e-9 || lw < 1e-9) return out
  for (const x of lines) {
    if (x.id === l.id || !isCurve(x)) continue
    for (const [e, c] of [['p0', 'c1'], ['p1', 'c2']] as const) {
      if (dist(x[e], a) > 1e-3) continue
      const u = P(x[c]!.x - a.x, x[c]!.y - a.y), lu = Math.hypot(u.x, u.y)
      if (lu > 1e-9 && (u.x * v.x + u.y * v.y) / (lu * lv) < -0.995) out.set(x.id, { ...x, [c]: P(a.x - (w.x / lw) * lu, a.y - (w.y / lw) * lu) })
    }
  }
  return out
}

/** Bend a line by dragging the point at `t` along it; a straight line becomes a curve. */
export function bendLine(l: LeadLine, t: number, to: Pt): LeadLine {
  const third = (k: number) => P(l.p0.x + ((l.p1.x - l.p0.x) * k) / 3, l.p0.y + ((l.p1.y - l.p0.y) * k) / 3)
  const c1 = l.c1 ?? third(1), c2 = l.c2 ?? third(2)
  const k = Math.max(0.15, Math.min(0.85, t))
  const at = pointAt({ ...l, c1, c2 }, k), d = P(to.x - at.x, to.y - at.y)
  // both handles take a share, the nearer one more; together they carry the point all the way
  const b1 = 3 * k * (1 - k) ** 2, b2 = 3 * k ** 2 * (1 - k), w1 = 1 - k, w2 = k, s = b1 * w1 + b2 * w2
  return { ...l, c1: P(c1.x + (d.x * w1) / s, c1.y + (d.y * w1) / s), c2: P(c2.x + (d.x * w2) / s, c2.y + (d.y * w2) / s) }
}

/** Move, turn and size lines about a point. */
export function carryLines(ls: LeadLine[], about: Pt, by: Pt, scale = 1, turn = 0): Map<string, LeadLine> {
  const c = Math.cos(turn) * scale, s = Math.sin(turn) * scale
  const of = (p: Pt) => P(about.x + by.x + (p.x - about.x) * c - (p.y - about.y) * s, about.y + by.y + (p.x - about.x) * s + (p.y - about.y) * c)
  return new Map(ls.map((l) => [l.id, { ...l, p0: of(l.p0), p1: of(l.p1), ...(l.c1 ? { c1: of(l.c1), c2: of(l.c2!) } : {}) }]))
}
