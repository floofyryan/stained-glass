import type { BBox } from '../geometry/polygon'
import { flattenLine, isCurve, nearestOnLine } from '../geometry/bezier'
import type { Network } from '../geometry/joints'
import { add, dist, segmentIntersection, sub } from '../geometry/vec'
import type { LeadLine, Pt } from '../model/types'

export type SnapKind = 'end' | 'cross' | 'mid' | 'line' | 'border' | 'centre' | 'align' | 'grid' | 'none'
export type SnapResult = { p: Pt; kind: SnapKind; lineId?: string; /** what it caught on, to point out */ line?: LeadLine; /** what it is in line with */ guides?: [Pt, Pt][]; /** what to call it, if its kind doesn't say enough */ label?: string }

/** What a snap is called on the canvas. */
export const SNAP_NAME: Partial<Record<SnapKind, string>> = { end: 'Corner', cross: 'Crossing', mid: 'Middle', line: 'On the line', border: 'Panel edge', centre: 'Centre', align: 'In line' }
/** The snaps that join a line to something, so drawing can stop there. */
export const joins = (k: SnapKind) => k === 'end' || k === 'cross' || k === 'mid' || k === 'line' || k === 'border'

export type SnapOptions = {
  lines: LeadLine[]
  width: number
  height: number
  /** the panel's outline (default: the width × height rectangle) */
  border?: LeadLine[]
  radius: number
  grid?: number
  /** endpoint positions to ignore (e.g. the ones being dragged) */
  exclude?: Pt[]
  excludeLines?: Set<string>
  /** also catch where lines cross, their middles and the middle of the panel, and line up with these points */
  fine?: { align: Pt[]; /** false: the middle of the sheet means nothing (an object laid flat) */ middle?: boolean }
}

export function snapPoint(p: Pt, o: SnapOptions): SnapResult {
  const excluded = (q: Pt) => o.exclude?.some((e) => dist(e, q) < 1e-9)
  // 1. endpoints and panel corners
  let best: SnapResult | null = null
  let bestD = o.radius
  const border = o.border ?? rectBorder(o.width, o.height)
  const corners = border.map((l) => l.p0)
  for (const c of corners) {
    const d = dist(c, p)
    if (d <= bestD) {
      bestD = d
      best = { p: c, kind: 'end' }
    }
  }
  for (const l of o.lines) {
    if (o.excludeLines?.has(l.id)) continue
    for (const q of [l.p0, l.p1]) {
      if (excluded(q)) continue
      const d = dist(q, p)
      if (d <= bestD) {
        bestD = d
        best = { p: q, kind: 'end', lineId: l.id }
      }
    }
  }
  if (best) return best
  if (o.fine) {
    const near = [...o.lines.filter((l) => !o.excludeLines?.has(l.id)), ...border].filter((l) => nearestOnLine(l, p).d <= o.radius)
    bestD = o.radius
    for (let i = 0; i < near.length; i++)
      for (let k = i + 1; k < near.length; k++)
        for (const q of crossings(near[i], near[k])) {
          const d = dist(q, p)
          if (d <= bestD) {
            bestD = d
            best = { p: q, kind: 'cross', lineId: near[i].id }
          }
        }
    if (best) return best
    bestD = o.radius * 0.9
    for (const l of near) {
      // the middle of a short line is as good as its ends
      if (isCurve(l) || dist(l.p0, l.p1) < o.radius * 5) continue
      const q = { x: (l.p0.x + l.p1.x) / 2, y: (l.p0.y + l.p1.y) / 2 }
      const d = dist(q, p)
      if (d <= bestD) {
        bestD = d
        best = { p: q, kind: 'mid', lineId: l.id, line: l }
      }
    }
    if (best) return best
  }
  // 2. points on lines and border
  bestD = o.radius * 0.8
  for (const l of o.lines) {
    if (o.excludeLines?.has(l.id)) continue
    const n = nearestOnLine(l, p)
    if (n.d <= bestD) {
      bestD = n.d
      best = { p: n.point, kind: 'line', lineId: l.id, line: l }
    }
  }
  for (const l of border) {
    const n = nearestOnLine(l, p)
    if (n.d <= bestD) {
      bestD = n.d
      best = { p: n.point, kind: 'border', line: l }
    }
  }
  if (best) return best
  if (o.fine && o.fine.middle !== false) {
    const c = { x: o.width / 2, y: o.height / 2 }
    if (dist(c, p) <= o.radius * 0.9) return { p: c, kind: 'centre' }
  }
  // 3. grid
  if (o.grid && o.grid > 0) {
    const g = o.grid
    return { p: { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }, kind: 'grid' }
  }
  // 4. level with, or straight above or below, something else
  if (o.fine) {
    const { by, guides } = lineUp({ minX: p.x, maxX: p.x, minY: p.y, maxY: p.y }, [...o.fine.align, ...(o.fine.middle === false ? [] : [{ x: o.width / 2, y: o.height / 2 }])], o.radius)
    if (guides.length) return { p: add(p, by), kind: 'align', guides }
  }
  return { p, kind: 'none' }
}

/** Where two lines cross, away from their shared ends. */
function crossings(a: LeadLine, b: LeadLine): Pt[] {
  const [p, q] = [flattenLine(a), flattenLine(b)]
  const out: Pt[] = []
  for (let i = 1; i < p.length; i++)
    for (let k = 1; k < q.length; k++) {
      const x = segmentIntersection(p[i - 1], p[i], q[k - 1], q[k])
      if (x) out.push(x.p)
    }
  return out
}

/** The small step that brings a box's sides or middle level with a point nearby, each way by itself. */
function lineUp(b: BBox, pts: Pt[], radius: number, ways = { x: true, y: true }): { by: Pt; guides: [Pt, Pt][] } {
  const reach = radius * 30
  const mid = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
  const find = (k: 'x' | 'y', own: number[], lo: number, hi: number) => {
    const o = k === 'x' ? 'y' : 'x'
    let best: { by: number; at: Pt } | null = null
    let cost = Infinity
    for (const q of pts) {
      const away = Math.max(lo - q[o], q[o] - hi, 0)
      if (away > reach) continue
      for (const v of own) {
        const d = Math.abs(q[k] - v)
        // of several as good as level, the nearest one is pointed out
        const c = d + away * 0.002
        if (d <= radius * 0.5 && c < cost) [best, cost] = [{ by: q[k] - v, at: q }, c]
      }
    }
    return best as { by: number; at: Pt } | null
  }
  const x = ways.x ? find('x', [b.minX, mid.x, b.maxX], b.minY, b.maxY) : null
  const y = ways.y ? find('y', [b.minY, mid.y, b.maxY], b.minX, b.maxX) : null
  const by = { x: x?.by ?? 0, y: y?.by ?? 0 }
  const guides: [Pt, Pt][] = []
  const far = (v: number, lo: number, hi: number) => (Math.abs(v - lo) > Math.abs(v - hi) ? lo : hi)
  if (x) guides.push([x.at, { x: x.at.x, y: far(x.at.y, b.minY + by.y, b.maxY + by.y) }])
  if (y) guides.push([y.at, { x: far(y.at.x, b.minX + by.x, b.maxX + by.x), y: y.at.y }])
  return { by, guides }
}

/** What lines being dragged can catch on, worked out once as the drag starts. */
export type Catch = { /** their ends that are free to land anywhere */ ends: Pt[]; box: BBox; /** nothing holds them, so they can line up both ways */ free: boolean; pts: Pt[]; lines: LeadLine[]; border: LeadLine[]; middle: Pt }

/** `alone`: they come away from whatever they touch. */
export function catchFor(net: Network, ids: string[], twins: string[], border: LeadLine[], size: { w: number; h: number }, box: BBox, alone: boolean, /** more lines to catch on, that nothing here is joined to */ under: LeadLine[] = []): Catch {
  const mine = new Set(ids)
  const going = new Set([...ids, ...twins])
  const ends: Pt[] = []
  // lines joined to these stretch to follow, so they are not something to land on
  const follow = new Set(going)
  for (const j of net.joints) {
    const host = j.host && j.host !== 'edge' ? j.host.id : null
    const moves = j.ends.some((e) => going.has(e.id))
    if (j.ends.some((e) => mine.has(e.id)) && (alone || !j.host || (host && going.has(host)))) ends.push(j.p)
    if (moves || (host && going.has(host))) for (const e of j.ends) follow.add(e.id)
  }
  const lines = [...net.lines.filter((l) => !follow.has(l.id)), ...under]
  return { ends, box, free: ids.some((id) => net.stiff.has(id)), lines, border, pts: [...lines.flatMap((l) => [l.p0, l.p1]), ...border.map((l) => l.p0)], middle: { x: size.w / 2, y: size.h / 2 } }
}

/** Dragging whole lines or pieces: the drag, nudged so a corner lands on another, on a line, or level with something. */
export function snapMove(by: Pt, c: Catch, radius: number, grid?: number): { by: Pt; snap: SnapResult | null } {
  let best: SnapResult | null = null
  let bestD = radius
  let from: Pt | null = null
  const take = (q: Pt, s: SnapResult, d: number) => {
    bestD = d
    best = s
    from = q
  }
  const box: BBox = { minX: c.box.minX + by.x, maxX: c.box.maxX + by.x, minY: c.box.minY + by.y, maxY: c.box.maxY + by.y }
  const near = (p: Pt) => p.x > box.minX - radius && p.x < box.maxX + radius && p.y > box.minY - radius && p.y < box.maxY + radius
  const pts = c.pts.filter(near)
  for (const e of c.ends) {
    const q = add(e, by)
    for (const p of pts) {
      const d = dist(p, q)
      if (d <= bestD) take(q, { p, kind: 'end' }, d)
    }
  }
  if (!best) {
    bestD = radius * 0.8
    const inReach = (l: LeadLine) => {
      const q = [l.p0, l.p1, l.c1 ?? l.p0, l.c2 ?? l.p1]
      return Math.min(...q.map((p) => p.x)) < box.maxX + radius && Math.max(...q.map((p) => p.x)) > box.minX - radius && Math.min(...q.map((p) => p.y)) < box.maxY + radius && Math.max(...q.map((p) => p.y)) > box.minY - radius
    }
    for (const [ls, kind] of [[c.lines, 'line'], [c.border, 'border']] as const)
      for (const l of ls.filter(inReach))
        for (const e of c.ends) {
          const q = add(e, by)
          const n = nearestOnLine(l, q)
          if (n.d <= bestD) take(q, { p: n.point, kind, line: l }, n.d)
        }
  }
  if (best) return { by: add(by, sub((best as SnapResult).p, from!)), snap: best }
  if (grid && c.ends.length) {
    const q = add(c.ends[0], by)
    const p = { x: Math.round(q.x / grid) * grid, y: Math.round(q.y / grid) * grid }
    return { by: add(by, sub(p, q)), snap: { p, kind: 'grid' } }
  }
  // lines held at both ends only go sideways, so only that way is worth lining up
  const wide = Math.abs(by.x) >= Math.abs(by.y)
  const up = lineUp(box, [...c.pts, c.middle], radius, c.ends.length || c.free ? undefined : { x: wide, y: !wide })
  if (!up.guides.length) return { by, snap: null }
  return { by: add(by, up.by), snap: { p: up.guides[0][0], kind: 'align', guides: up.guides } }
}

function rectBorder(w: number, h: number): LeadLine[] {
  const c = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ]
  return c.map((p, i) => ({ id: `__border${i}`, p0: p, p1: c[(i + 1) % 4] }))
}

/** Constrain b relative to a to multiples of 15°. */
export function constrainAngle(a: Pt, b: Pt): Pt {
  const ang = Math.atan2(b.y - a.y, b.x - a.x)
  const step = Math.PI / 12
  const s = Math.round(ang / step) * step
  const r = dist(a, b)
  return { x: a.x + Math.cos(s) * r, y: a.y + Math.sin(s) * r }
}
