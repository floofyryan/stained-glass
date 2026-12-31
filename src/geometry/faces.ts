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

/** How much of a piece's outer edge runs along these lines. */
const runOf = (piece: Piece, lines: LeadLine[]) =>
  piece.outer.reduce((t, a, i) => {
    const b = piece.outer[(i + 1) % piece.outer.length]
    const m = scale(add(a, b), 0.5)
    return lines.some((l) => nearestOnLine(l, m).d < 0.02) ? t + dist(a, b) : t
  }, 0)

export type Merge = { /** the piece it becomes part of */ into: Piece; lines: LeadLine[] }

/**
 * Take a piece out of the design. Glass has to fill the panel, so its space goes to
 * a neighbour: the background if it lies on one, otherwise the piece it shares most edge with.
 * Only the lead between those two goes, so nothing is left open. Null when locked lines or
 * the panel's own edge are all there is round it.
 */
export function removeFace(piece: Piece, pieces: Piece[], lines: LeadLine[], locked: string[], id: () => string, into?: Piece): Merge | null {
  const hold = new Set(locked)
  const bare = { ...piece, holes: [] }
  const round = sidesOf(bare, lines)
  const options = pieces.flatMap((q) => {
    if (q === piece || (into && q !== into)) return []
    const both = lines.filter((l) => round.has(l.id) && sidesOf(q, [l]).size)
    if (!both.length) return []
    const corners = [bare, q].flatMap((x) => cornersOf(x, lines.filter((l) => sidesOf(x, [l]).size)))
    const parts = both.map((l) => ({ l, parts: cutAt([l], corners, [], id) }))
    const cut = parts.flatMap((x) => x.parts)
    const [mine, theirs] = [sidesOf(bare, cut), sidesOf(q, cut)]
    const shared = new Set([...mine].filter((x) => theirs.has(x)))
    const gone = cut.filter((l) => shared.has(l.id))
    if (!gone.length || parts.some((x) => hold.has(x.l.id) && x.parts.some((y) => shared.has(y.id)))) return []
    const back = q.edgeKinds.includes('border') && q.holes.length > 0
    return [{ into: q, parts, shared, score: runOf(piece, gone) + (back ? 1e6 : 0) }]
  })
  if (!options.length) return null
  const best = options.reduce((a, b) => (b.score > a.score + 1e-6 ? b : a))
  const left = new Map(best.parts.filter((x) => x.parts.some((y) => best.shared.has(y.id))).map((x) => [x.l.id, x.parts.filter((y) => !best.shared.has(y.id))]))
  return { into: best.into, lines: lines.flatMap((l) => left.get(l.id) ?? [l]) }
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
