/**
 * Hanging lines: lead with an end that meets neither another line nor the
 * edge. It closes no piece, so there is nothing for it to hold.
 */
import type { LeadLine, Pt } from '../model/types'
import { dist } from './vec'

export type LineEnd = 'p0' | 'p1'
export type HangingLine = { line: LeadLine; /** the ends that meet nothing */ ends: LineEnd[] }

const ENDS: LineEnd[] = ['p0', 'p1']

/** The lines the loose ends found by detectPieces belong to, each once, in drawing order. */
export function hangingLines(lines: LeadLine[], looseEnds: Pt[]): HangingLine[] {
  const found = new Map<LeadLine, Set<LineEnd>>()
  for (const q of looseEnds) {
    let near = Infinity
    for (const l of lines) for (const e of ENDS) near = Math.min(near, dist(l[e], q))
    // lines drawn on top of each other share the end: all of them hang
    for (const l of lines) for (const e of ENDS) if (dist(l[e], q) <= near + 1e-6) found.set(l, (found.get(l) ?? new Set()).add(e))
  }
  return lines.filter((l) => found.has(l)).map((line) => ({ line, ends: ENDS.filter((e) => found.get(line)!.has(e)) }))
}
