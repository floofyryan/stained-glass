/** Ticking pieces off on the workbench. */
import { useMemo } from 'react'
import { pointInShape } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import type { PieceAssignment, PieceProgress, SeamMethod } from '../model/types'
import { usePieces } from './analysis'
import { useStore } from './store'

export const stagesFor = (m: SeamMethod) => [
  { done: 'Cut', doing: 'cut' },
  { done: 'Ground', doing: 'grind' },
  m === 'foil' ? { done: 'Foiled', doing: 'foil' } : { done: 'Leaded', doing: 'lead' },
  { done: 'Soldered', doing: 'solder' },
]

/** A mark only counts for the piece it was made for: one redrawn since has to be made again. */
const isFor = (x: PieceProgress, p: Piece) => pointInShape(x.seed, p.outer, p.holes)
const sameSize = (x: PieceProgress, p: Piece) => Math.abs(x.area - p.area) <= Math.max(0.01, p.area * 0.01)

export type Bench = { stage: Map<string, number>; /** marked, then redrawn */ changed: Piece[] }
export function benchOf(pieces: Piece[], assigned: Map<string, PieceAssignment>, progress: PieceProgress[] = []): Bench {
  const stage = new Map<string, number>()
  const changed: Piece[] = []
  for (const p of pieces) {
    const x = progress.find((q) => isFor(q, p))
    const at = x && sameSize(x, p) ? x.stage : 0
    if (x && !at) changed.push(p)
    // bought pieces come cut and finished
    stage.set(p.id, assigned.get(p.id)?.ready ? Math.max(2, at) : at)
  }
  return { stage, changed }
}

export function useBench(): Bench {
  const { pieces, assigned } = usePieces()
  const progress = useStore((s) => s.project.progress)
  return useMemo(() => benchOf(pieces, assigned, progress), [pieces, assigned, progress])
}

/** Say how far pieces have got. This is a record of work done, so it isn't a step to undo. */
export function markPieces(pieces: Piece[], stage: number) {
  const { project, set } = useStore.getState()
  const rest = (project.progress ?? []).filter((x) => !pieces.some((p) => isFor(x, p)))
  const progress = stage > 0 ? [...rest, ...pieces.map((p) => ({ seed: p.label, stage, area: p.area }))] : rest
  const { progress: _was, ...bare } = project
  set({ project: { ...bare, ...(progress.length ? { progress } : {}), updatedAt: Date.now() } })
}

/** Tick a piece for a stage (and so the ones before it), or take the tick off again. */
export const toggleStage = (piece: Piece, now: number, stage: number) => markPieces([piece], now >= stage ? stage - 1 : stage)
