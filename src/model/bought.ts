/** Glass bought ready made: bevels, jewels and nuggets. The design is drawn to fit them, and nothing is cut for them. */
import { ellipseLines, rectLines } from '../geometry/shapes'
import type { LeadLine, PieceAssignment, ReadyPiece } from './types'
import { formatFraction } from './units'

export type BoughtShape = 'rect' | 'diamond' | 'round'
export type BoughtSpec = { kind: ReadyPiece['kind']; shape: BoughtShape; width: number; height: number; color: string }

export const BOUGHT_KINDS: { kind: ReadyPiece['kind']; shape: BoughtShape; label: string; sizes: [number, number][]; color: string }[] = [
  { kind: 'bevel', shape: 'rect', label: 'Bevel, square or oblong', sizes: [[1, 1], [1.5, 1.5], [2, 2], [3, 3], [1, 2], [1, 3], [2, 3], [2, 4], [2, 6], [4, 6]], color: '#eef5f7' },
  { kind: 'bevel', shape: 'diamond', label: 'Bevel, diamond', sizes: [[1.5, 2.5], [2, 3], [2, 4], [3, 5]], color: '#eef5f7' },
  { kind: 'bevel', shape: 'round', label: 'Bevel, round', sizes: [[1.5, 1.5], [2, 2], [3, 3], [4, 4]], color: '#eef5f7' },
  { kind: 'jewel', shape: 'round', label: 'Jewel, round', sizes: [[0.625, 0.625], [0.75, 0.75], [1, 1], [1.25, 1.25], [2, 2]], color: '#b3122e' },
  { kind: 'jewel', shape: 'rect', label: 'Jewel, square', sizes: [[0.625, 0.625], [1, 1], [1.25, 1.25], [0.75, 1.25]], color: '#1d3fa8' },
  { kind: 'nugget', shape: 'round', label: 'Glass nugget', sizes: [[0.625, 0.625], [0.75, 0.75], [1, 1], [1.5, 1.5]], color: '#3f8f3a' },
]

export function boughtName(s: BoughtSpec): string {
  const size = s.shape === 'round' && s.width === s.height ? formatFraction(s.width) : `${formatFraction(s.width)} × ${formatFraction(s.height)}`
  const word = s.kind === 'bevel' ? (s.shape === 'diamond' ? 'diamond bevel' : s.shape === 'round' ? 'round bevel' : 'bevel') : s.kind === 'jewel' ? (s.shape === 'round' ? 'round jewel' : 'square jewel') : 'nugget'
  return `${word} ${size} in`
}

/** The lead round it: half the seam's gap bigger than the glass all round, so the glass fits as bought. */
export function boughtClip(s: BoughtSpec, gap: number): { lines: LeadLine[]; glass: Omit<PieceAssignment, 'id'>[] } {
  const g = gap / 2
  let i = 0
  const id = () => `b${i++}`
  const [a, b] = [s.width / 2, s.height / 2]
  let lines: LeadLine[]
  if (s.shape === 'rect') lines = rectLines({ x: -a - g, y: -b - g }, { x: a + g, y: b + g }, id)
  else if (s.shape === 'round') lines = ellipseLines({ x: 0, y: 0 }, a + g, b + g, id)
  else {
    const k = 1 + (g * Math.hypot(a, b)) / (a * b)
    const c = [[0, -b], [a, 0], [0, b], [-a, 0]].map(([x, y]) => ({ x: x * k, y: y * k }))
    lines = c.map((p, j) => ({ id: id(), p0: p, p1: c[(j + 1) % 4] }))
  }
  const area = s.shape === 'rect' ? s.width * s.height : s.shape === 'diamond' ? (s.width * s.height) / 2 : Math.PI * a * b
  return { lines, glass: [{ seed: { x: 0, y: 0 }, ready: { kind: s.kind, name: boughtName(s), area, color: s.color } }] }
}

/** Is the space left for it still the size it was bought? */
export const stillFits = (r: ReadyPiece, cutArea: number) => Math.abs(cutArea - r.area) <= Math.max(0.03, r.area * 0.06)

export type BoughtCount = { name: string; color: string; count: number }
export function countBought(assigned: Iterable<PieceAssignment>): BoughtCount[] {
  const out = new Map<string, BoughtCount>()
  for (const { ready } of assigned)
    if (ready) {
      const key = `${ready.name} ${ready.color}`
      const have = out.get(key) ?? { name: ready.name, color: ready.color, count: 0 }
      out.set(key, { ...have, count: have.count + 1 })
    }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}
