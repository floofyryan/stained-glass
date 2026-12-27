import { nearestOnLine } from '../geometry/bezier'
import { dist } from '../geometry/vec'
import type { LeadLine, Pt } from '../model/types'

export type SnapKind = 'end' | 'line' | 'border' | 'grid' | 'none'
export type SnapResult = { p: Pt; kind: SnapKind; lineId?: string; label?: string; guides?: [Pt, Pt][] }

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
  // 2. points on lines and border
  bestD = o.radius * 0.8
  for (const l of o.lines) {
    if (o.excludeLines?.has(l.id)) continue
    const n = nearestOnLine(l, p)
    if (n.d <= bestD) {
      bestD = n.d
      best = { p: n.point, kind: 'line', lineId: l.id }
    }
  }
  for (const l of border) {
    const n = nearestOnLine(l, p)
    if (n.d <= bestD) {
      bestD = n.d
      best = { p: n.point, kind: 'border' }
    }
  }
  if (best) return best
  // 3. grid
  if (o.grid && o.grid > 0) {
    const g = o.grid
    return { p: { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }, kind: 'grid' }
  }
  return { p, kind: 'none' }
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
