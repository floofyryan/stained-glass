/** Painted details: thin strokes on the face of the glass. They print, but never cut it. */
import type { PaintStroke, Pt } from '../model/types'
import { pointInShape, type Poly } from './polygon'
import { closestOnSegment, dist, lerp, segmentDistance } from './vec'

/** Leave out points that a smooth line through the others passes anyway. */
export function thinOut(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const [a, b] = [pts[0], pts[pts.length - 1]]
  let far = 0
  let at = 0
  pts.forEach((p, i) => {
    const d = i && i < pts.length - 1 ? closestOnSegment(p, a, b).d : 0
    if (d > far) [far, at] = [d, i]
  })
  if (far <= tol) return [a, b]
  return [...thinOut(pts.slice(0, at + 1), tol).slice(0, -1), ...thinOut(pts.slice(at), tol)]
}

/** The stroke as drawn: a smooth line through its points. */
export function strokePoints(s: Pick<PaintStroke, 'pts'>, steps = 8): Pt[] {
  const p = s.pts
  if (p.length < 3) return p
  const out: Pt[] = [p[0]]
  const closed = dist(p[0], p[p.length - 1]) < 1e-6
  const at = (i: number) => (closed ? p[(i + p.length - 1) % (p.length - 1)] : p[Math.max(0, Math.min(p.length - 1, i))])
  for (let i = 0; i + 1 < p.length; i++)
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const [a, b, c, d] = [at(i - 1), p[i], p[i + 1], at(i + 2)]
      const f = (u: 'x' | 'y') => 0.5 * (2 * b[u] + (c[u] - a[u]) * t + (2 * a[u] - 5 * b[u] + 4 * c[u] - d[u]) * t * t + (3 * b[u] - a[u] - 3 * c[u] + d[u]) * t * t * t)
      out.push({ x: f('x'), y: f('y') })
    }
  return out
}

/** A single point is drawn as a dot. */
export const strokePath = (s: Pick<PaintStroke, 'pts'>) => {
  const p = strokePoints(s)
  return `M${p.map((q) => `${+q.x.toFixed(4)} ${+q.y.toFixed(4)}`).join('L')}${p.length === 1 ? 'h0' : ''}`
}

export function strokeAt(paint: PaintStroke[], p: Pt, reach: number): PaintStroke | undefined {
  return [...paint].reverse().find((s) => {
    const q = strokePoints(s)
    return q.length === 1 ? dist(q[0], p) < reach + s.width / 2 : q.some((a, i) => i > 0 && segmentDistance(p, q[i - 1], a) < reach + s.width / 2)
  })
}

/** The parts of the strokes that lie on one piece of glass. */
export function paintOn(paint: PaintStroke[], outer: Poly, holes: Poly[]): { pts: Pt[]; width: number }[] {
  const inside = (p: Pt) => pointInShape(p, outer, holes)
  return paint.flatMap((s) => {
    const pts = strokePoints(s)
    if (pts.length === 1) return inside(pts[0]) ? [{ pts, width: s.width }] : []
    const runs: Pt[][] = []
    let run: Pt[] = []
    let last: Pt | null = null
    const close = () => {
      if (run.length && last && last !== run[run.length - 1]) run.push(last)
      if (run.length > 1) runs.push(run)
      run = []
    }
    pts.forEach((p, i) => {
      if (i) {
        const a = pts[i - 1]
        const n = Math.max(1, Math.ceil(dist(a, p) / 0.02))
        for (let k = 1; k <= n; k++) {
          const q = lerp(a, p, k / n)
          if (!inside(q)) close()
          else {
            if (k === n || !run.length) run.push(q)
            last = q
          }
        }
      } else if (inside(p)) run.push((last = p))
    })
    close()
    return runs.map((r) => ({ pts: r, width: s.width }))
  })
}

/** Strokes drawn wholly on one of these pieces. */
export const wholly = <T extends { outer: Poly; holes: Poly[] }>(s: PaintStroke, pieces: T[]) => pieces.find((p) => s.pts.every((q) => pointInShape(q, p.outer, p.holes)))
