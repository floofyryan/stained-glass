import { pointInShape } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import { uid } from '../model/defaults'
import type { PieceAssignment } from '../model/types'
import { useStore } from './store'

/** Set (or clear, with null) fields of a piece's assignment. Replaces any seeds inside the piece. */
export function assignPiece(piece: Piece, patch: Partial<Pick<PieceAssignment, 'glassId' | 'grainAngle'>>, history = true) {
  useStore.getState().update((p) => {
    const inside = (a: PieceAssignment) => pointInShape(a.seed, piece.outer, piece.holes)
    const existing = [...p.assignments].reverse().find(inside)
    const merged: PieceAssignment = { id: existing?.id ?? uid('as_'), seed: piece.label, glassId: existing?.glassId, grainAngle: existing?.grainAngle, ...patch }
    const rest = p.assignments.filter((a) => !inside(a))
    const keep = merged.glassId !== undefined || merged.grainAngle !== undefined
    return { ...p, assignments: keep ? [...rest, merged] : rest }
  }, history)
}

export function assignMany(pieces: Piece[], glassId: string | undefined) {
  useStore.getState().update((p) => {
    let assignments = p.assignments
    for (const piece of pieces) {
      const inside = (a: PieceAssignment) => pointInShape(a.seed, piece.outer, piece.holes)
      const existing = assignments.find(inside)
      assignments = assignments.filter((a) => !inside(a))
      if (glassId) assignments.push({ id: existing?.id ?? uid('as_'), seed: piece.label, glassId, grainAngle: existing?.grainAngle })
    }
    return { ...p, assignments }
  })
}
