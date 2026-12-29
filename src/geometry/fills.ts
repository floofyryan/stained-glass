/** Filling a piece with a regular background: diamonds, squares, bricks or rays. */
import type { LeadLine, Pt } from '../model/types'
import { nearestOnLine } from './bezier'
import { bbox, distToPolyBoundary, pointInShape, type Poly } from './polygon'
import { add, cross, dist, dot, lerp, norm, perp, scale, sub } from './vec'

export type FillKind = 'diamond' | 'square' | 'brick' | 'ray'
export type FillOptions = { kind: FillKind; /** of each piece (in) */ width: number; height: number; /** rays all the way round */ count: number }
export const FILL_SIZES: Record<FillKind, { width: number; height: number }> = {
  diamond: { width: 1.5, height: 2 },
  square: { width: 1.5, height: 1.5 },
  brick: { width: 2.5, height: 1.25 },
  ray: { width: 1.5, height: 1.5 },
}
/** More lines than this is a mistake in the size, not a design. */
export const MAX_FILL = 1500

type Area = { outer: Poly; holes: Poly[] }
type Run = [Pt, Pt]

/** The parts of a straight line (through p along d) that lie inside the area, from t = from onwards. */
function inside(area: Area, p: Pt, d: Pt, from = -Infinity): Run[] {
  const ts: number[] = Number.isFinite(from) ? [from] : []
  for (const ring of [area.outer, ...area.holes])
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const s = sub(b, a)
      const k = cross(d, s)
      if (Math.abs(k) < 1e-12) return
      const u = cross(sub(a, p), d) / k
      const t = cross(sub(a, p), s) / k
      if (u >= -1e-9 && u <= 1 + 1e-9 && t >= from) ts.push(t)
    })
  ts.sort((a, b) => a - b)
  const at = (t: number) => add(p, scale(d, t))
  const out: Run[] = []
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - ts[i - 1] < 1e-6) continue
    const m = at((ts[i] + ts[i - 1]) / 2)
    // running along the area's own edge is not inside it
    if (pointInShape(m, area.outer, area.holes) && clear(area, m) > 1e-3) out.push([at(ts[i - 1]), at(ts[i])])
  }
  return out
}
const clear = (area: Area, p: Pt) => Math.min(...[area.outer, ...area.holes].map((r) => distToPolyBoundary(p, r)))

/** Would only shave a sliver off: a short cut across a corner, or a line hugging the edge. */
const shaves = (area: Area, [a, b]: Run, size: number) => dist(a, b) < size * 0.4 || [0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9].every((t) => clear(area, lerp(a, b, t)) < size * 0.2)

/** Parallel lines through the area, `step` apart, one of them through `at`. */
function family(area: Area, at: Pt, d: Pt, step: number): Run[] {
  const n = perp(d)
  const ks = area.outer.map((p) => dot(sub(p, at), n) / step)
  const [lo, hi] = [Math.ceil(Math.min(...ks)), Math.floor(Math.max(...ks))]
  if (hi - lo > MAX_FILL) return []
  return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => inside(area, add(at, scale(n, (lo + i) * step)), d)).flat()
}

/** Lines that fill the area. Patterns line up with `at` (the panel's middle), so neighbouring areas match; rays start from it. */
export function fillRuns(area: Area, o: FillOptions, at: Pt): Run[] {
  const { width: w, height: h } = o
  const size = Math.min(w, h)
  if (o.kind === 'diamond' || o.kind === 'square') {
    const dirs = o.kind === 'square' ? [{ d: { x: 1, y: 0 }, step: h }, { d: { x: 0, y: 1 }, step: w }] : [1, -1].map((s) => ({ d: norm({ x: w, y: s * h }), step: (w * h) / Math.hypot(w, h) }))
    return dirs.flatMap(({ d, step }) => family(area, at, d, step).filter((r) => !shaves(area, r, size)))
  }
  if (o.kind === 'brick') {
    const courses = family(area, at, { x: 1, y: 0 }, h)
    const b = bbox(area.outer)
    const [r0, r1] = [Math.floor((b.minY - at.y) / h), Math.ceil((b.maxY - at.y) / h)]
    const joints: Run[] = []
    if ((r1 - r0) * ((b.maxX - b.minX) / w) > MAX_FILL * 4) return []
    for (let r = r0; r < r1; r++) {
      const [y0, y1] = [at.y + r * h, at.y + (r + 1) * h]
      const shift = r % 2 ? w / 2 : 0
      for (let i = Math.floor((b.minX - at.x - shift) / w); at.x + shift + i * w <= b.maxX; i++)
        for (const [p, q] of inside(area, { x: at.x + shift + i * w, y: 0 }, { x: 0, y: 1 })) {
          const run: Run = [{ x: p.x, y: Math.max(p.y, y0) }, { x: q.x, y: Math.min(q.y, y1) }]
          if (run[1].y - run[0].y > 1e-6 && !shaves(area, run, size)) joints.push(run)
        }
    }
    return [...courses, ...joints]
  }
  const n = Math.max(2, Math.round(o.count))
  return Array.from({ length: n }, (_, k) => {
    const a = -Math.PI / 2 + (2 * Math.PI * k) / n
    return inside(area, at, { x: Math.cos(a), y: Math.sin(a) }, 0)
  })
    .flat()
    .filter((r) => dist(...r) > 0.25)
}

/** The same runs as lead lines, their ends set exactly on the lead they reach (or null if one reaches none). */
export function seatRuns(runs: Run[], lead: LeadLine[], free: Pt | null, id: () => string): LeadLine[] | null {
  const out: LeadLine[] = []
  for (const run of runs) {
    const ends = run.map((p) => {
      if (free && dist(p, free) < 1e-6) return free
      let best = { point: p, d: 0.03 }
      for (const l of lead) {
        const n = nearestOnLine(l, p)
        if (n.d < best.d) best = n
      }
      return best.d < 0.03 ? best.point : null
    })
    // a brick's joint ends on a course, which is one of the runs
    const at = run.map((p, i) => ends[i] ?? (runs.some((r) => r !== run && Math.abs(cross(norm(sub(r[1], r[0])), sub(p, r[0]))) < 1e-6 && dot(sub(p, r[0]), sub(p, r[1])) <= 1e-9) ? p : null))
    if (!at[0] || !at[1]) return null
    out.push({ id: id(), p0: at[0], p1: at[1] })
  }
  return out
}
