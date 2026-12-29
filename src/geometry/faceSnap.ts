/** Where things snap to on a face: corners, middles, centres, lines, and in line with them. */
import type { LeadLine, Pt } from '../model/types'
import { nearestOnLine } from './bezier'
import { centroid, pointInPolygon } from './polygon'
import { shapeMiddle } from './adjust'
import { pointAt, type Affine } from './shapes'
import { closestOnSegment, dist } from './vec'

export type Mark = { p: Pt; label: string; /** other things can line up with it */ line?: boolean }
export type FaceMarks = { net: Pt[]; axes: Affine; middle: Pt; marks: Mark[]; lines: LeadLine[] }
export type FaceSnap = { p: Pt; kind: 'end' | 'line' | 'border' | 'grid' | 'none'; label?: string; /** dashed lines to what it's in line with */ guides: [Pt, Pt][] }

const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** Everything on a face worth snapping to. `lines` are those on the face. */
export function faceMarks(net: Pt[], axes: Affine, lines: LeadLine[]): FaceMarks {
  const middle = centroid(net)
  const marks: Mark[] = net.map((p) => ({ p, label: 'corner' }))
  net.forEach((p, i) => {
    const q = net[(i + 1) % net.length]
    if (dist(p, q) > 0.3) marks.push({ p: mid(p, q), label: 'middle of the edge' })
  })
  if (pointInPolygon(middle, net)) marks.push({ p: middle, label: 'centre of the face', line: true })
  const shapes = new Map<string, LeadLine[]>()
  for (const l of lines) {
    marks.push({ p: l.p0, label: 'end' }, { p: l.p1, label: 'end' })
    if (l.part && !l.part.join) shapes.set(l.part.of, [...(shapes.get(l.part.of) ?? []), l])
    else if (dist(l.p0, l.p1) > 0.3) marks.push({ p: pointAt(l, 0.5), label: 'middle of the line' })
  }
  for (const ls of shapes.values()) marks.push({ p: shapeMiddle(ls), label: 'centre of a shape', line: true })
  return { net, axes, middle, marks, lines }
}

/** Snap a point on a face. `radius` in inches; `grid` (or 0) is square to the face, from its centre. */
export function snapOnFace(p: Pt, m: FaceMarks, radius: number, grid = 0): FaceSnap {
  let best: Mark | null = null, bd = radius
  for (const k of m.marks) {
    // centres and middles have room round them; corners and ends win a tie
    const d = dist(k.p, p) + (k.label === 'end' || k.label === 'corner' ? 0 : radius * 0.05)
    if (d < bd) {
      bd = d
      best = k
    }
  }
  if (best) return { p: best.p, kind: 'end', label: best.label, guides: [] }
  // square to the face: x across, y down
  const [a, b, c, d] = m.axes
  const to = (q: Pt) => ({ x: (q.x - m.middle.x) * a + (q.y - m.middle.y) * b, y: (q.x - m.middle.x) * c + (q.y - m.middle.y) * d })
  const from = (q: Pt) => ({ x: m.middle.x + q.x * a + q.y * c, y: m.middle.y + q.x * b + q.y * d })
  const u = to(p)
  let vx: Mark | null = null, vy: Mark | null = null, dx = radius * 0.7, dy = radius * 0.7
  for (const k of m.marks) {
    if (!k.line) continue
    const q = to(k.p)
    if (Math.abs(q.x - u.x) < dx) {
      dx = Math.abs(q.x - u.x)
      vx = k
    }
    if (Math.abs(q.y - u.y) < dy) {
      dy = Math.abs(q.y - u.y)
      vy = k
    }
  }
  // on a line or the edge
  let on: { p: Pt; edge: boolean; dir: Pt } | null = null
  bd = radius * 0.8
  for (const l of m.lines) {
    const n = nearestOnLine(l, p)
    if (n.d < bd) {
      bd = n.d
      const t0 = pointAt(l, Math.max(0, n.t - 0.01)), t1 = pointAt(l, Math.min(1, n.t + 0.01))
      on = { p: n.point, edge: false, dir: { x: t1.x - t0.x, y: t1.y - t0.y } }
    }
  }
  m.net.forEach((q, i) => {
    const r = m.net[(i + 1) % m.net.length], n = closestOnSegment(p, q, r)
    if (n.d < bd) {
      bd = n.d
      on = { p: n.point, edge: true, dir: { x: r.x - q.x, y: r.y - q.y } }
    }
  })
  if (on) {
    const hit = on as { p: Pt; edge: boolean; dir: Pt }
    // where the line is level with a centre, take both
    const o = to(hit.p), w = { x: hit.dir.x * a + hit.dir.y * b, y: hit.dir.x * c + hit.dir.y * d }
    for (const [k, ax] of [[vx, 'x'], [vy, 'y']] as const) {
      if (!k || Math.abs(w[ax]) < 0.3 * Math.hypot(w.x, w.y)) continue
      const s = (to(k.p)[ax] - o[ax]) / w[ax]
      const at = { x: hit.p.x + hit.dir.x * s, y: hit.p.y + hit.dir.y * s }
      const near = hit.edge ? { point: at, d: 0 } : m.lines.map((l) => nearestOnLine(l, at)).reduce((x, y) => (y.d < x.d ? y : x))
      if (dist(at, p) < radius * 1.3 && near.d < 0.02) return { p: near.point, kind: hit.edge ? 'border' : 'line', label: hit.edge ? 'on the edge, in line' : 'on the line, in line', guides: [[k.p, near.point]] }
    }
    return { p: hit.p, kind: hit.edge ? 'border' : 'line', label: hit.edge ? 'on the edge' : 'on the line', guides: [] }
  }
  const round = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : v)
  const q = { x: vx ? to(vx.p).x : round(u.x), y: vy ? to(vy.p).y : round(u.y) }
  const at = from(q)
  if (!vx && !vy) return grid > 0 ? { p: at, kind: 'grid', guides: [] } : { p, kind: 'none', guides: [] }
  return { p: at, kind: 'line', label: 'in line', guides: [vx, vy].flatMap((k) => (k ? [[k.p, at] as [Pt, Pt]] : [])) }
}

/** A shape's size being drawn: up to the nearest edge, a size already used, or the grid; and pointing square, unless it's clearly turned. */
export function snapSize(c: Pt, p: Pt, m: FaceMarks, radius: number, grid = 0): FaceSnap {
  const [a, b, cc, d] = m.axes
  const v = { x: p.x - c.x, y: p.y - c.y }
  let r = Math.hypot(v.x, v.y)
  if (r < 1e-9) return { p, kind: 'none', guides: [] }
  let t = Math.atan2(v.x * cc + v.y * d, v.x * a + v.y * b)
  const step = Math.PI / 4, near = Math.round(t / step) * step
  const square = Math.abs(t - near) * r < radius && Math.abs(t - near) < 0.14
  if (square) t = near
  const sizes: { r: number; label: string }[] = m.net.map((q, i) => ({ r: closestOnSegment(c, q, m.net[(i + 1) % m.net.length]).d, label: 'reaches the edge' }))
  const shapes = new Map<string, LeadLine[]>()
  for (const l of m.lines) if (l.part && !l.part.join) shapes.set(l.part.of, [...(shapes.get(l.part.of) ?? []), l])
  for (const ls of shapes.values()) {
    const o = shapeMiddle(ls)
    sizes.push({ r: Math.max(...ls.flatMap((l) => [dist(o, l.p0), dist(o, l.p1)])), label: 'same size' })
  }
  let label: string | undefined, bd = radius
  let to = r
  for (const s of sizes)
    if (s.r > 0.1 && Math.abs(s.r - r) < bd) {
      bd = Math.abs(s.r - r)
      to = s.r
      label = s.label
    }
  if (!label && grid > 0) to = Math.max(grid, Math.round(r / grid) * grid)
  r = to
  const q = { x: r * Math.cos(t), y: r * Math.sin(t) }
  return { p: { x: c.x + q.x * a + q.y * cc, y: c.y + q.x * b + q.y * d }, kind: label ? 'line' : square ? 'grid' : 'none', label, guides: [] }
}
