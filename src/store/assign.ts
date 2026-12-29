import { pointInShape } from '../geometry/polygon'
import { symmetricPoints } from '../geometry/fixes'
import { panelOf } from '../geometry/outline'
import { pieceAt, type Piece } from '../geometry/regions'
import { uid } from '../model/defaults'
import type { PieceAssignment } from '../model/types'
import { useStore } from './store'

/** Set (or clear, with null) fields of a piece's assignment. Replaces any seeds inside the piece. */
export function assignPiece(piece: Piece, patch: Partial<Pick<PieceAssignment, 'glassId' | 'grainAngle'>>, history = true) {
  useStore.getState().update((p) => {
    const inside = (a: PieceAssignment) => pointInShape(a.seed, piece.outer, piece.holes)
    const existing = [...p.assignments].reverse().find(inside)
    // a bought piece keeps the glass it came in
    if (existing?.ready && 'glassId' in patch) return p
    const merged: PieceAssignment = { id: existing?.id ?? uid('as_'), seed: piece.label, glassId: existing?.glassId, grainAngle: existing?.grainAngle, ...(existing?.ready && { ready: existing.ready }), ...(existing?.smallTape && { smallTape: true }), ...patch }
    const rest = p.assignments.filter((a) => !inside(a))
    const keep = merged.glassId !== undefined || merged.grainAngle !== undefined || !!merged.smallTape || !!merged.ready
    return { ...p, assignments: keep ? [...rest, merged] : rest }
  }, history)
}

export const assignMany = (pieces: Piece[], glassId: string | undefined) => assignEach(pieces.map((p) => [p, glassId]))

/** Glass for several pieces at once, each its own. */
export function assignEach(list: (readonly [Piece, string | undefined])[], label?: string) {
  useStore.getState().update((p) => {
    let assignments = p.assignments
    for (const [piece, glassId] of list) {
      const inside = (a: PieceAssignment) => pointInShape(a.seed, piece.outer, piece.holes)
      const existing = assignments.find(inside)
      if (existing?.ready) continue
      assignments = assignments.filter((a) => !inside(a))
      const tape = existing?.smallTape && { smallTape: true as const }
      if (glassId) assignments.push({ id: existing?.id ?? uid('as_'), seed: piece.label, glassId, grainAngle: existing?.grainAngle, ...tape })
      else if (tape) assignments.push({ id: existing!.id, seed: piece.label, ...tape })
    }
    return { ...p, assignments }
  }, label ? { label, kind: 'glass' } : true)
}

/** Wrap pieces in the second tape, or put them back in the main one. */
export function setSmallTape(pieces: Piece[], on: boolean) {
  const n = pieces.length
  if (!n) return
  useStore.getState().update((p) => {
    const todo = new Set(pieces)
    const holding = (a: PieceAssignment) => [...todo].find((q) => pointInShape(a.seed, q.outer, q.holes))
    // the last seed in a piece is the one that counts, so mark that one
    const assignments: PieceAssignment[] = []
    for (const a of [...p.assignments].reverse()) {
      const piece = holding(a)
      if (!piece) {
        assignments.push(a)
        continue
      }
      todo.delete(piece)
      const { smallTape: _, ...rest } = a
      if (on) assignments.push({ ...rest, smallTape: true })
      else if (rest.glassId !== undefined || rest.grainAngle !== undefined || rest.ready) assignments.push(rest)
    }
    assignments.reverse()
    if (on) for (const q of todo) assignments.push({ id: uid('as_'), seed: q.label, smallTape: true })
    return { ...p, assignments }
  }, { label: `${on ? 'Small' : 'Main'} tape on ${n === 1 ? `piece ${pieces[0].number}` : `${n} pieces`}`, kind: 'settings' })
}

/** A piece and, with symmetry on, those that match it: the same size, at its other symmetric places. */
export function matchingPieces(piece: Piece, pieces: Piece[]): Piece[] {
  const { symmetry, project: p } = useStore.getState()
  if (symmetry.mode === 'off') return [piece]
  const found = symmetricPoints(piece.label, symmetry, panelOf(p.width, p.height, p.shape))
    .map((q) => pieceAt(pieces, q))
    .filter((q): q is Piece => !!q && Math.abs(q.area - piece.area) < piece.area * 0.05)
  return [...new Set([piece, ...found])]
}

/** Change a bought piece's colour, or (with null) cut the piece from ordinary glass instead. */
export function setReady(piece: Piece, color: string | null, history = true) {
  const how = history ? { label: color ? 'Colour of a bought piece' : `Piece ${piece.number} cut from glass`, kind: 'glass' as const } : false
  useStore.getState().update((p) => ({
    ...p,
    assignments: p.assignments.flatMap((a) => {
      if (!a.ready || !pointInShape(a.seed, piece.outer, piece.holes)) return [a]
      if (color) return [{ ...a, ready: { ...a.ready, color } }]
      const { ready: _was, ...rest } = a
      return rest.smallTape ? [rest] : []
    }),
  }), how)
}
