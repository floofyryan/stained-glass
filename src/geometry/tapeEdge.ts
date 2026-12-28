/** Copper tape with a shaped edge: the fold on the face of the glass gets wider and narrower along the seam. */
import type { Pt, SeamSettings, TapeEdge } from '../model/types'
import type { Poly } from './polygon'
import type { Piece } from './regions'
import { cuttingPiece, GLASS_THICKNESS, seamWidth, USUAL_TAPE } from './seams'
import { dist, lerp } from './vec'

type Shape = { id: TapeEdge; name: string; /** in, one repeat */ period: number; /** points to draw one repeat */ steps: number; /** 0 (narrowest) to 1 (full width), over one repeat */ at: (t: number) => number }

export const TAPE_EDGES: Shape[] = [
  { id: 'wave', name: 'Wavy', period: 0.2, steps: 10, at: (t) => 0.5 - 0.5 * Math.cos(2 * Math.PI * t) },
  { id: 'scallop', name: 'Scalloped', period: 0.16, steps: 10, at: (t) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)) },
  { id: 'zigzag', name: 'Zigzag', period: 0.14, steps: 2, at: (t) => 1 - Math.abs(2 * t - 1) },
  { id: 'deckle', name: 'Deckled', period: 0.6, steps: 30, at: (t) => 0.5 + 0.22 * Math.sin(6 * Math.PI * t) + 0.16 * Math.sin(10 * Math.PI * t + 1) + 0.12 * Math.sin(18 * Math.PI * t + 2) },
]
export const edgeShape = (id: TapeEdge | undefined) => TAPE_EDGES.find((e) => e.id === id)
export const tapeEdge = (s: SeamSettings, small = false) => (s.method === 'foil' ? edgeShape(small && s.smallTape ? s.smallEdge : s.edge) : undefined)

/** How far the shaped edge cuts back into the fold: over half of it, but always leaving some to solder. */
export function edgeDepth(s: SeamSettings, small = false): number {
  if (!tapeEdge(s, small)) return 0
  const fold = (((small ? s.smallTape : undefined) ?? s.tape ?? USUAL_TAPE) - GLASS_THICKNESS) / 2
  return Math.min(0.05, fold * 0.6)
}

/** A seam's width where a shaped edge is narrowest, and on average. */
export const narrowestWidth = (s: SeamSettings, small = false) => seamWidth(s, small) - 2 * edgeDepth(s, small)
export function averageWidth(s: SeamSettings, small = false): number {
  const e = tapeEdge(s, small)
  if (!e) return seamWidth(s, small)
  let sum = 0
  for (let i = 0; i < 60; i++) sum += e.at(i / 60)
  return seamWidth(s, small) - 2 * edgeDepth(s, small) * (1 - sum / 60)
}

/** Points evenly spaced round a closed ring, each with the direction away from the glass (the ring's right). */
function walk(ring: Poly, n: number): { p: Pt; out: Pt }[] {
  const at: number[] = [0]
  ring.forEach((p, i) => at.push(at[i] + dist(p, ring[(i + 1) % ring.length])))
  const total = at[ring.length]
  let i = 0
  const pts = Array.from({ length: n }, (_, k) => {
    const d = (total * k) / n
    while (i < ring.length - 1 && at[i + 1] < d) i++
    return lerp(ring[i], ring[(i + 1) % ring.length], (d - at[i]) / (at[i + 1] - at[i] || 1))
  })
  return pts.map((p, k) => {
    const a = pts[(k + n - 1) % n]
    const b = pts[(k + 1) % n]
    const l = dist(a, b) || 1
    return { p, out: { x: (b.y - a.y) / l, y: (a.x - b.x) / l } }
  })
}

/**
 * Where the glass of a piece starts to show, following its tape's shaped edge.
 * `inset` moves the edge back toward the seam, to shade the bead. Empty when
 * the edge is straight, or the tape hides the whole piece.
 */
export function shapedRings(piece: Piece, s: SeamSettings, small = false, inset = 0): Poly[] {
  const e = tapeEdge(s, small)
  const w = seamWidth(s, small)
  const glass = e && cuttingPiece(piece, { ...s, foilGap: w, borderInset: w })
  if (!e || !glass || glass.collapsed) return []
  const depth = edgeDepth(s, small)
  return [glass.outline, ...glass.holes].map((ring) => {
    const length = ring.reduce((t, p, i) => t + dist(p, ring[(i + 1) % ring.length]), 0)
    const repeats = Math.max(1, Math.round(length / e.period))
    return walk(ring, Math.max(3, repeats * e.steps)).map(({ p, out }, k) => {
      const back = depth * (1 - e.at((k % e.steps) / e.steps)) + inset
      return { x: p.x + out.x * back, y: p.y + out.y * back }
    })
  })
}
