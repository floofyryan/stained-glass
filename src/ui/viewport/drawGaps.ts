/** Marks the places with no glass: hatched, with a dashed edge and a label. */
import type { V3 } from '../../model/types'
import type { ViewCtx } from './types'

const RED = '200,62,40'

export function drawGaps(g: CanvasRenderingContext2D, ctx: ViewCtx, gaps: V3[][]) {
  const d = ctx.dpr
  for (const ring of gaps) {
    const s = ring.map((p) => ctx.toScreen(p))
    const c = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length, a[2] + p[2] / ring.length] as V3, [0, 0, 0] as V3)
    const mid = ctx.toScreen(c)
    const hit = ctx.hit(mid)
    // seen through glass in front of it, it's fainter
    const behind = !!hit && ctx.cam.depth(hit.xyz).z > ctx.cam.depth(c).z + 1e-3
    const x0 = Math.min(...s.map((p) => p.x)), x1 = Math.max(...s.map((p) => p.x)), y0 = Math.min(...s.map((p) => p.y)), y1 = Math.max(...s.map((p) => p.y))
    if (![x0, x1, y0, y1].every(Number.isFinite) || x1 < 0 || y1 < 0 || x0 > ctx.w || y0 > ctx.h) continue
    g.save()
    const outline = () => {
      g.beginPath()
      s.forEach((p, i) => (i ? g.lineTo(p.x * d, p.y * d) : g.moveTo(p.x * d, p.y * d)))
      g.closePath()
    }
    outline()
    g.save()
    g.clip()
    g.fillStyle = `rgba(${RED},${behind ? 0.03 : 0.08})`
    g.fill()
    g.beginPath()
    const top = Math.max(0, y0), end = Math.min(ctx.h, y1), tall = end - top
    // stripes keep to the screen, so they never crowd together
    for (let x = Math.floor((Math.max(0, x0) - tall) / 10) * 10; x < Math.min(ctx.w, x1); x += 10) {
      g.moveTo(x * d, end * d)
      g.lineTo((x + tall) * d, top * d)
    }
    g.strokeStyle = `rgba(${RED},${behind ? 0.18 : 0.5})`
    g.lineWidth = 1.3 * d
    g.stroke()
    g.restore()
    outline()
    g.setLineDash([7 * d, 5 * d])
    g.strokeStyle = `rgba(${RED},${behind ? 0.45 : 1})`
    g.lineWidth = (behind ? 1.4 : 2.4) * d
    g.stroke()
    g.setLineDash([])
    if (!behind && x1 - x0 > 74 && y1 - y0 > 26) {
      g.font = `600 ${11 * d}px system-ui, sans-serif`
      const w = g.measureText('No glass').width + 12 * d
      g.fillStyle = '#fff'
      g.beginPath()
      g.roundRect(mid.x * d - w / 2, mid.y * d - 9 * d, w, 18 * d, 4 * d)
      g.fill()
      g.fillStyle = `rgb(${RED})`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText('No glass', mid.x * d, mid.y * d + 0.5 * d)
    }
    g.restore()
  }
}
