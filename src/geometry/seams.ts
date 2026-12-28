import type { Pt, SeamSettings } from '../model/types'
import { offsetPolygon } from './offset'
import { ensureOrientation, signedArea, type Poly } from './polygon'
import type { EdgeKind, Piece } from './regions'

export type CuttingPiece = {
  pieceId: string
  number: number
  outline: Poly
  holes: Poly[]
  /** true when the piece vanished after shrinking */
  collapsed: boolean
}

/** Glass-to-glass gap for the chosen seam method. */
export function seamGap(s: SeamSettings): number {
  return s.method === 'foil' ? s.foilGap : s.cameHeart
}

/** Copper tape widths sold everywhere; 7/32 in is the usual one. */
export const TAPES = [3 / 16, 7 / 32, 1 / 4, 5 / 16]
export const USUAL_TAPE = 7 / 32
/** Tape has to wrap the edge of the glass and still fold onto both faces. */
export const TAPE_RANGE = { min: 5 / 32, max: 1 / 2 }
export const GLASS_THICKNESS = 1 / 8
const CAME_FACE = 0.19

/**
 * Width of the finished line between two pieces. Each piece's tape covers its
 * edge, and what's left folds equally onto the two faces; solder covers both
 * folds and the gap between them.
 */
export function seamWidth(s: SeamSettings): number {
  return s.method === 'came' ? CAME_FACE : (s.tape ?? USUAL_TAPE) - GLASS_THICKNESS + s.foilGap
}

/** How much of a piece (0 to 1) still shows once its seams are finished. */
export function glassShowing(piece: Piece, s: SeamSettings): number {
  const w = seamWidth(s)
  const seen = cuttingPiece(piece, { ...s, method: 'foil', foilGap: w, borderInset: w })
  return seen.collapsed ? 0 : Math.min(1, polygonArea(seen) / piece.area)
}

export function edgeOffsets(kinds: EdgeKind[], s: SeamSettings): number[] {
  const half = seamGap(s) / 2
  return kinds.map((k) => (k === 'border' ? s.borderInset : half))
}

/** Shrink one finished piece to the glass that must be cut for it. */
export function cuttingPiece(piece: Piece, s: SeamSettings): CuttingPiece {
  const positive = signedArea(piece.outer) >= 0
  let outerPoly = piece.outer
  let kinds = piece.edgeKinds
  if (!positive) {
    outerPoly = [...piece.outer].reverse()
    // edge i of the reversed polygon is reversed edge (n-2-i) of the original
    const n = kinds.length
    kinds = outerPoly.map((_, i) => piece.edgeKinds[(n - 2 - i + n) % n])
  }
  const outline = offsetPolygon(outerPoly, edgeOffsets(kinds, s))
  const holes: Poly[] = []
  piece.holes.forEach((h, hi) => {
    let hk = piece.holeEdgeKinds[hi]
    let hp = h
    if (signedArea(h) > 0) {
      hp = [...h].reverse()
      const n = hk.length
      hk = hp.map((_, i) => piece.holeEdgeKinds[hi][(n - 2 - i + n) % n])
    }
    const o = offsetPolygon(hp, edgeOffsets(hk, s))
    if (o) holes.push(ensureOrientation(o, false))
  })
  return {
    pieceId: piece.id,
    number: piece.number,
    outline: outline ?? [],
    holes,
    collapsed: !outline,
  }
}

export function cuttingPieces(pieces: Piece[], s: SeamSettings): CuttingPiece[] {
  return pieces.map((p) => cuttingPiece(p, s))
}

export function polygonArea(c: CuttingPiece): number {
  const a = Math.abs(signedArea(c.outline))
  return a - c.holes.reduce((t, h) => t + Math.abs(signedArea(h)), 0)
}

export type { Pt }
