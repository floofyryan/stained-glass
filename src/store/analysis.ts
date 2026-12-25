import { useMemo } from 'react'
import { assignmentsByPiece, detectPieces, type DetectResult } from '../geometry/regions'
import { useStore } from './store'

/** Memoise on argument identity (last call only), shared by all components. */
export function memoLast<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let lastArgs: A | null = null
  let last: R
  return (...args: A) => {
    if (lastArgs && args.length === lastArgs.length && args.every((a, i) => a === lastArgs![i])) return last
    lastArgs = args
    last = fn(...args)
    return last
  }
}

export const detect = memoLast((w: number, h: number, lines: Parameters<typeof detectPieces>[2]): DetectResult => detectPieces(w, h, lines))
const byPiece = memoLast(assignmentsByPiece)

export function usePieces() {
  const width = useStore((s) => s.project.width)
  const height = useStore((s) => s.project.height)
  const lines = useStore((s) => s.project.lines)
  const assignments = useStore((s) => s.project.assignments)
  const result = detect(width, height, lines)
  const assigned = byPiece(result.pieces, assignments)
  return useMemo(() => ({ ...result, assigned }), [result, assigned])
}

import { checkPieces, checkStructure, type Issue } from '../geometry/checks'
import { cuttingPieces, type CuttingPiece } from '../geometry/seams'
import { grainAngleOf } from '../model/glass'
import type { CheckSettings, GlassSheet, LayoutSettings, LeadLine, PieceAssignment, SeamSettings } from '../model/types'
import type { Piece } from '../geometry/regions'

const cuttingMemo = memoLast((pieces: Piece[], seams: SeamSettings) => cuttingPieces(pieces, seams))

export function useCutting(): CuttingPiece[] {
  const { pieces } = usePieces()
  const seams = useStore((s) => s.project.seams)
  return cuttingMemo(pieces, seams)
}

export const grainFn = (assigned: Map<string, PieceAssignment>, library: GlassSheet[]) => {
  const lib = new Map(library.map((g) => [g.id, g]))
  return (pieceId: string) => {
    const a = assigned.get(pieceId)
    const g = a?.glassId ? lib.get(a.glassId) : undefined
    return grainAngleOf(a, g)
  }
}

const issuesMemo = memoLast(
  (pieces: Piece[], cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[], settings: CheckSettings, layout: LayoutSettings): Issue[] =>
    checkPieces({ pieces, cutting, assigned, library, settings, layout, grainOf: grainFn(assigned, library) }),
)
const structureMemo = memoLast((w: number, h: number, lines: LeadLine[], graph: DetectResult['graph'], settings: CheckSettings) => checkStructure(w, h, lines, graph, settings))
const allMemo = memoLast((a: Issue[], b: Issue[]) => [...b, ...a])

export function useIssues(): Issue[] {
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const library = useStore((s) => s.library)
  const settings = useStore((s) => s.project.checks)
  const layout = useStore((s) => s.project.layout)
  const { graph } = usePieces()
  const project = useStore((s) => s.project)
  const structural = structureMemo(project.width, project.height, project.lines, graph, settings)
  return allMemo(issuesMemo(pieces, cutting, assigned, library, settings, layout), structural)
}
