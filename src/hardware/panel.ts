/** Hangers along the top of a flat panel. */
import { panelOf } from '../geometry/outline'
import type { PanelHangers, Project, Pt } from '../model/types'
import { fmtIn } from '../model/units'

/** “2 hanging rings (1/2")”, for lists of what to get. */
export const hangersText = ({ kind, count, size }: PanelHangers) => `${count} ${kind === 'ring' ? 'hanging ring' : 'hanging chain'}${count > 1 ? 's' : ''} (${fmtIn(size)})`

/** Where each one is soldered: evenly spaced, on the panel's top edge there. */
export function hangerSpots(p: Pick<Project, 'width' | 'height' | 'shape' | 'hangers'>): Pt[] {
  const h = p.hangers
  if (!h || p.shape?.object) return []
  const poly = panelOf(p.width, p.height, p.shape).poly
  const from = Math.min(h.inset, p.width / 2 - 0.05), to = p.width - from
  return Array.from({ length: h.count }, (_, i) => {
    const x = h.count === 1 ? p.width / 2 : from + ((to - from) * i) / (h.count - 1)
    let y = Infinity
    poly.forEach((a, k) => {
      const b = poly[(k + 1) % poly.length]
      if (Math.min(a.x, b.x) - 1e-9 > x || Math.max(a.x, b.x) + 1e-9 < x) return
      y = Math.min(y, Math.abs(b.x - a.x) < 1e-9 ? Math.min(a.y, b.y) : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x))
    })
    return { x, y: Number.isFinite(y) ? y : 0 }
  })
}
