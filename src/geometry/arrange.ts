/** Choosing lines with a box, and turning, flipping and resizing what is chosen. */
import type { LeadLine, Pt } from '../model/types'
import { flattenLine } from './bezier'
import { bbox, type BBox } from './polygon'
import type { Affine } from './shapes'
import { segmentIntersection } from './vec'

/** The box round some lines, following curves. */
export const boxOf = (lines: LeadLine[]): BBox => bbox(lines.flatMap((l) => flattenLine(l)))
export const middleOf = (b: BBox): Pt => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 })

/** Lines wholly inside a box dragged left to right, or touched at all by one dragged right to left. */
export function linesInBox(lines: LeadLine[], from: Pt, to: Pt): string[] {
  const b = bbox([from, to])
  const inside = (p: Pt) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY
  const c = [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ]
  return lines
    .filter((l) => {
      const pts = flattenLine(l)
      if (to.x >= from.x) return pts.every(inside)
      return pts.some(inside) || pts.some((p, i) => i > 0 && c.some((q, k) => segmentIntersection(pts[i - 1], p, q, c[(k + 1) % 4])))
    })
    .map((l) => l.id)
}

const about = (c: Pt, a: number, b: number, d: number, e: number): Affine => [a, b, d, e, c.x - a * c.x - d * c.y, c.y - b * c.x - e * c.y]
/** Clockwise as seen on screen. */
export const turnBy = (deg: number, c: Pt): Affine => {
  // quarter turns land exactly
  const [s, co] = deg % 90 === 0 ? [[0, 1, 0, -1][(((deg / 90) % 4) + 4) % 4], [1, 0, -1, 0][(((deg / 90) % 4) + 4) % 4]] : [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)]
  return about(c, co, s, -s, co)
}
/** x: left and right swap; y: top and bottom swap. */
export const flipOver = (axis: 'x' | 'y', c: Pt): Affine => (axis === 'x' ? about(c, -1, 0, 0, 1) : about(c, 1, 0, 0, -1))
export const sizeBy = (sx: number, sy: number, fixed: Pt): Affine => about(fixed, sx, 0, 0, sy)
export const moveBy = (d: Pt): Affine => [1, 0, 0, 1, d.x, d.y]
