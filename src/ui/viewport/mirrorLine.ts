import type { Pt } from '../../model/types'

/** The same pink as --mirror in the styles. */
export const MIRROR = '#d11f98'

/** Where symmetry flips the design: the same glowing line as on the flat drawing. */
export const strokeMirror = (g: CanvasRenderingContext2D, pts: Pt[], dpr: number, front = true) => strokeGlow(g, pts, dpr, MIRROR, front)

/** A line with a glow and a white edge, so it shows on any glass; paler when it is round the back. */
export function strokeGlow(g: CanvasRenderingContext2D, pts: Pt[], dpr: number, color: string, front = true) {
  g.save()
  g.globalAlpha = front ? 1 : 0.4
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.beginPath()
  pts.forEach((q, k) => (k ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)))
  for (const [stroke, w] of [[`${color}38`, 11], ['rgba(255,255,255,0.85)', 4.5], [color, 2.2]] as const) {
    g.strokeStyle = stroke
    g.lineWidth = w * dpr
    g.stroke()
  }
  g.restore()
}
