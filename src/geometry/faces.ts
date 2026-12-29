/** Picking a piece up by its middle: which lines go with it, and where longer lines have to be cut so only its own part moves. */
import type { LeadLine, Pt } from '../model/types'
import { flattenLine, nearestOnLine } from './bezier'
import { sidesOf, type Network } from './joints'
import { pointInShape } from './polygon'
import { pieceAt, type Piece } from './regions'
import { splitLineAt } from './shapes'
import { add, dist, scale } from './vec'

const JOIN = 0.011

export type Face = { piece: Piece; /** the lines round it, and any inside it */ ids: string[]; /** its corners partway along lines that run on past it */ cuts: Pt[] }

const middle = (l: LeadLine): Pt => {
  const pts = flattenLine(l)
  return pts.length > 2 ? pts[pts.length >> 1] : scale(add(l.p0, l.p1), 0.5)
}

/** Where a piece's outline goes from one line to another. */
function cornersOf(piece: Piece, lines: LeadLine[]): Pt[] {
  return [piece.outer, ...piece.holes].flatMap((ring) => {
    const on = ring.map((a, i) => {
      const m = scale(add(a, ring[(i + 1) % ring.length]), 0.5)
      let best = ''
      let d = 0.02
      for (const l of lines) {
        const n = nearestOnLine(l, m).d
        if (n < d) [best, d] = [l.id, n]
      }
      return best
    })
    return ring.filter((_, i) => on[i] !== on[(i + ring.length - 1) % ring.length])
  })
}

const cutsOn = (l: LeadLine, at: Pt[]) =>
  at.flatMap((p) => {
    if (dist(p, l.p0) < JOIN || dist(p, l.p1) < JOIN) return []
    const n = nearestOnLine(l, p)
    return n.d < JOIN ? [n.t] : []
  })

/**
 * A piece as something to drag. Null when it can't be: the panel itself, or the
 * background left round shapes that touch nothing.
 */
export function faceOf(piece: Piece, lines: LeadLine[]): Face | null {
  if (piece.edgeKinds.includes('border') && piece.holes.length) return null
  const round = sidesOf(piece, lines)
  if (!round.size) return null
  const inside = piece.holes.length ? lines.filter((l) => !round.has(l.id) && [l.p0, l.p1, middle(l)].every((q) => pointInShape(q, piece.outer, []))) : []
  const near = lines.filter((l) => round.has(l.id))
  const corners = cornersOf(piece, near)
  return { piece, ids: [...round, ...inside.map((l) => l.id)], cuts: corners.filter((p) => lines.some((l) => cutsOn(l, [p]).length)) }
}

/** Cut lines at these points. Locked lines stay whole, and what meets them slides along. */
export const cutAt = (lines: LeadLine[], at: Pt[], locked: string[], id: () => string): LeadLine[] => {
  const hold = new Set(locked)
  return lines.flatMap((l) => {
    const ts = hold.has(l.id) ? [] : cutsOn(l, at)
    return ts.length ? splitLineAt(l, ts, id) : [l]
  })
}

/** The same face where symmetry repeats it. */
export const facesLike = (face: Face, pieces: Piece[], lines: LeadLine[], spots: Pt[]): Face[] =>
  spots.flatMap((p) => {
    const twin = pieceAt(pieces, p)
    const f = twin && twin !== face.piece ? faceOf(twin, lines) : null
    return f ? [f] : []
  })

/** Everything joined to these lines, however far it goes. */
export function joinedTo(net: Network, ids: string[]): string[] {
  const all = new Set(ids)
  for (let more = true; more; ) {
    more = false
    for (const j of net.joints) {
      const here = j.ends.map((e) => e.id)
      if (j.host && j.host !== 'edge') here.push(j.host.id)
      if (!here.some((id) => all.has(id))) continue
      for (const id of here)
        if (!all.has(id)) {
          all.add(id)
          more = true
        }
    }
  }
  return [...all]
}
