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
