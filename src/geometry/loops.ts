/** Outlines made of several closed loops (a 3D object laid out in separate parts). */
import type { LeadLine, Pt } from '../model/types'
import { flattenLine } from './bezier'

/** Split an outline into its closed loops: a new loop starts wherever a segment doesn't continue from the last. */
export function outlineLoops<L extends { p0: Pt; p1: Pt }>(lines: L[]): L[][] {
  const out: L[][] = []
  for (const l of lines) {
    const cur = out[out.length - 1]
    const last = cur?.[cur.length - 1]
    if (cur && last && Math.hypot(last.p1.x - l.p0.x, last.p1.y - l.p0.y) < 1e-6 && Math.hypot(cur[0].p0.x - last.p1.x, cur[0].p0.y - last.p1.y) > 1e-6) cur.push(l)
    else out.push([l])
  }
  return out
}

export function flattenLoops(lines: Omit<LeadLine, 'id'>[], tol = 2e-4): Pt[][] {
  return outlineLoops(lines).map((loop) => {
    const poly: Pt[] = []
    for (const l of loop) poly.push(...flattenLine({ ...l, id: '' }, tol).slice(0, -1))
    return poly
  })
}

