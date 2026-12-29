import type { jsPDF } from 'jspdf'
import { MAX_PDF_SIDE, type Drawing, type Page, type Prim } from './layout'
import { turn } from './pack'

const n = (v: number) => +v.toFixed(4)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function primSvg(p: Prim): string {
  if (p.kind === 'poly') {
    const d = p.pts.map((q, i) => `${i ? 'L' : 'M'}${n(q.x)} ${n(q.y)}`).join('') + (p.closed ? 'Z' : '')
    const dash = p.dash ? ` stroke-dasharray="${p.dash.map(n).join(' ')}"` : ''
    return `<path d="${d}" fill="${p.fill ?? 'none'}" stroke="${p.stroke ?? 'none'}"${p.stroke ? ` stroke-width="${n(p.width ?? 0.01)}" stroke-linejoin="round" stroke-linecap="round"` : ''}${dash}/>`
  }
  if (p.kind === 'circle') return `<circle cx="${n(p.x)}" cy="${n(p.y)}" r="${n(p.r)}" fill="${p.fill ?? 'none'}" stroke="${p.stroke ?? 'none'}" stroke-width="${n(p.width ?? 0.01)}"/>`
  const anchor = p.anchor ?? 'start'
  return `<text x="${n(p.x)}" y="${n(p.y)}" font-size="${n(p.size)}" font-family="Helvetica, Arial, sans-serif"${p.bold ? ' font-weight="bold"' : ''} text-anchor="${anchor}" fill="${p.color ?? '#000'}"${p.angle ? ` transform="rotate(${n(p.angle)} ${n(p.x)} ${n(p.y)})"` : ''}>${esc(p.text)}</text>`
}

/** An SVG whose user units are inches and whose width/height are given in inches, so it prints and imports at true size. */
export function toSvg(d: Drawing | Page, opts: { background?: boolean } = {}): string {
  const bg = opts.background ? `<rect width="${n(d.width)}" height="${n(d.height)}" fill="#fff"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(d.width)}in" height="${n(d.height)}in" viewBox="0 0 ${n(d.width)} ${n(d.height)}">${bg}${d.prims.map(primSvg).join('')}</svg>`
}

const rgb = (hex: string | undefined): [number, number, number] => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex ?? '#000')
  if (!m) return [0, 0, 0]
  let h = m[1]
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  const v = parseInt(h, 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/** Draw pages into a jsPDF document created with unit 'in' and the page size of the first page. */
export function drawPdf(doc: jsPDF, pages: Page[]) {
  pages.forEach((pg, i) => {
    if (i > 0) doc.addPage([pg.width, pg.height], pg.width > pg.height ? 'landscape' : 'portrait')
    for (const p of pg.prims) {
      if (p.kind === 'poly') {
        if (p.pts.length < 2) continue
        const path = () => {
          doc.moveTo(p.pts[0].x, p.pts[0].y)
          for (let k = 1; k < p.pts.length; k++) doc.lineTo(p.pts[k].x, p.pts[k].y)
          if (p.closed) doc.close()
        }
        if (p.fill) {
          doc.setFillColor(...rgb(p.fill))
          path()
          doc.fill()
        }
        if (p.stroke) {
          doc.setDrawColor(...rgb(p.stroke))
          doc.setLineWidth(p.width ?? 0.01)
          doc.setLineJoin('round')
          doc.setLineCap('round')
          doc.setLineDashPattern(p.dash ?? [], 0)
          path()
          doc.stroke()
          if (p.dash) doc.setLineDashPattern([], 0)
        }
      } else if (p.kind === 'circle') {
        doc.setDrawColor(...rgb(p.stroke))
        doc.setLineWidth(p.width ?? 0.01)
        if (p.fill) doc.setFillColor(...rgb(p.fill))
        doc.circle(p.x, p.y, p.r, p.fill ? 'FD' : 'S')
      } else {
        doc.setFont('helvetica', p.bold ? 'bold' : 'normal')
        doc.setFontSize(p.size * 72)
        doc.setTextColor(...rgb(p.color))
        if (p.angle) {
          // jsPDF lines text up before turning it, so find the start of the words ourselves
          const back = p.anchor === 'middle' ? doc.getTextWidth(p.text) / 2 : p.anchor === 'end' ? doc.getTextWidth(p.text) : 0
          const s = turn({ x: -back, y: 0 }, p.angle)
          doc.text(p.text, p.x + s.x, p.y + s.y, { angle: -p.angle })
        } else doc.text(p.text, p.x, p.y, { align: (p.anchor === 'middle' ? 'center' : p.anchor === 'end' ? 'right' : 'left') as 'left' })
      }
    }
  })
}

export async function makePdf(pages: Page[]): Promise<jsPDF> {
  // jsPDF would quietly cut a longer page short
  if (pages.some((p) => Math.max(p.width, p.height) > MAX_PDF_SIDE + 1e-6)) throw new Error(`A PDF page can be at most ${MAX_PDF_SIDE} in on a side. Choose a smaller paper size.`)
  const { jsPDF } = await import('jspdf')
  const first = pages[0] ?? { width: 8.5, height: 11 }
  const doc = new jsPDF({ unit: 'in', format: [first.width, first.height], orientation: first.width > first.height ? 'landscape' : 'portrait' })
  drawPdf(doc, pages)
  return doc
}
