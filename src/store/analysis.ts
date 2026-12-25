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
