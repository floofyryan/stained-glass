/** Mirror images of patterns and templates, for tracing onto the back of the glass. Words stay readable. */
import type { CuttingPiece } from '../geometry/seams'
import type { Drawing, Page, Prim, PrintSource } from './layout'

export function reverseDrawing(d: Drawing): Drawing {
  const x = (v: number) => d.width - v
  const prims = d.prims.map((p): Prim => {
    if (p.kind === 'poly') return { ...p, pts: p.pts.map((q) => ({ x: x(q.x), y: q.y })) }
    if (p.kind === 'circle') return { ...p, x: x(p.x) }
    const anchor = p.anchor === 'middle' ? 'middle' : p.anchor === 'end' ? 'start' : 'end'
    return { ...p, x: x(p.x), anchor, ...(p.angle ? { angle: -p.angle } : {}) }
  })
  return { ...d, prims }
}

/** The same source with its templates (and their grain) turned over. Only for drawing templates. */
export function reverseCutting(src: PrintSource): PrintSource {
  // turned the other way round too, so outlines still run the way they did
  const flip = (ring: CuttingPiece['outline']) => ring.map((q) => ({ x: src.width - q.x, y: q.y })).reverse()
  return {
    ...src,
    cutting: src.cutting.map((c) => ({ ...c, outline: flip(c.outline), holes: c.holes.map(flip) })),
    ...(src.paint ? { paint: src.paint.map((s) => ({ ...s, pts: s.pts.map((q) => ({ x: src.width - q.x, y: q.y })) })) } : {}),
    assigned: new Map([...src.assigned].map(([id, a]) => [id, a.grainAngle ? { ...a, grainAngle: 180 - a.grainAngle } : a])),
  }
}

/** Say on the page that its templates are reversed. */
export const sayReversed = (pages: Page[]): Page[] =>
  pages.map((p) => ({ ...p, title: `${p.title} (reversed)`, prims: p.prims.map((x) => (x.kind === 'text' && /(Cutting templates|Large template) \d/.test(x.text) ? { ...x, text: `REVERSED: ${x.text}` } : x)) }))

/** Bought pieces need no template: nothing is cut for them. */
export const withoutBought = (src: PrintSource): PrintSource =>
  src.cutting.some((c) => src.assigned.get(c.pieceId)?.ready) ? { ...src, cutting: src.cutting.filter((c) => !src.assigned.get(c.pieceId)?.ready) } : src
