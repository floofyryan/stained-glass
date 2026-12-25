import type { LeadLine, Pt } from '../../model/types'

let n = 0
export const L = (x0: number, y0: number, x1: number, y1: number): LeadLine => ({
  id: `l${n++}`,
  p0: { x: x0, y: y0 },
  p1: { x: x1, y: y1 },
})

/** Circle approximated by four cubic Béziers. */
export function circle(cx: number, cy: number, r: number): LeadLine[] {
  const k = 0.5522847498 * r
  const P = (x: number, y: number): Pt => ({ x: cx + x, y: cy + y })
  return [
    { id: `c${n++}`, p0: P(r, 0), c1: P(r, k), c2: P(k, r), p1: P(0, r) },
    { id: `c${n++}`, p0: P(0, r), c1: P(-k, r), c2: P(-r, k), p1: P(-r, 0) },
    { id: `c${n++}`, p0: P(-r, 0), c1: P(-r, -k), c2: P(-k, -r), p1: P(0, -r) },
    { id: `c${n++}`, p0: P(0, -r), c1: P(k, -r), c2: P(r, -k), p1: P(r, 0) },
  ]
}

/** Deterministic PRNG. */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}
