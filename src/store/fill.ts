/** Rounding corners, and filling pieces with a background pattern. */
import { cornersOf, roundCorners } from '../geometry/corners'
import { fillRuns, MAX_FILL, seatRuns, type FillKind } from '../geometry/fills'
import { carryGlass } from '../geometry/joints'
import { panelOf } from '../geometry/outline'
import { pointInShape } from '../geometry/polygon'
import { pieceAt, type Piece } from '../geometry/regions'
import { applyAffine, IDENTITY } from '../geometry/shapes'
import { symmetryMaps } from '../geometry/slivers'
import { uid } from '../model/defaults'
import type { LeadLine, Project, Pt } from '../model/types'
import { detect } from './analysis'
import { networkIn, twinsNow, unlocked } from './joints'
import { newLineId, useStore } from './store'

const piecesOf = (p: Project, lines = p.lines) => detect(p.width, p.height, lines, p.shape).pieces

export const cornerCount = (p: Project, all: string[]) => {
  const ids = all.filter((id) => !p.locked?.includes(id))
  return ids.length < 2 ? 0 : cornersOf(networkIn(p), ids).length
}

export function roundSelection(radius: number) {
  const { project, selection: all, update, set } = useStore.getState()
  const selection = unlocked(all)
  const net = networkIn(project)
  const { lines, made } = roundCorners(net, selection, radius, newLineId, twinsNow(selection, net))
  if (!made.length) return
  const change = new Map(selection.map((id) => [id, IDENTITY]))
  update((p) => ({ ...p, lines, assignments: carryGlass(p.assignments, { pieces: piecesOf(project), lines: project.lines }, { pieces: piecesOf(p, lines), lines }, change) }), { label: made.length === 1 ? 'Rounded a corner' : `Rounded ${made.length} corners`, kind: 'move' })
  set({ selection: [...selection, ...made] })
}

export const FILL_NAMES: Record<FillKind, string> = { diamond: 'diamonds', square: 'squares', brick: 'bricks', ray: 'rays' }

type Area = { piece: Piece; lines: LeadLine[] }

/** What filling the piece under a point would draw, there and at every matching place. */
export function fillAt(p: Pt, id: () => string = newLineId): Area[] {
  const { project, symmetry, fill } = useStore.getState()
  const pieces = piecesOf(project)
  const piece = pieceAt(pieces, p)
  if (!piece) return []
  const panel = panelOf(project.width, project.height, project.shape)
  const lead = [...project.lines, ...panel.lines, ...panel.folds]
  const middle = { x: project.width / 2, y: project.height / 2 }
  const spots = symmetryMaps(p, symmetry, panel).map((m) => ({ m, at: applyAffine(m, p) })).map((s) => ({ ...s, piece: pieceAt(pieces, s.at) }))
  // a piece that is its own match gets its rays from its line of symmetry
  const own = spots.filter((s) => s.piece === piece).map((s) => s.at)
  const click = { x: own.reduce((t, q) => t + q.x, 0) / own.length, y: own.reduce((t, q) => t + q.y, 0) / own.length }
  const at = fill.kind !== 'ray' || fill.from === 'middle' ? middle : fill.from === 'bottom' ? { x: middle.x, y: project.height } : click
  const runs = fillRuns(piece, fill, at)
  if (!runs.length || runs.length > MAX_FILL) return []
  const out: Area[] = []
  const free = fill.kind === 'ray' ? at : null
  const first = seatRuns(runs, lead, free, id)
  if (!first) return []
  out.push({ piece, lines: first })
  for (const s of spots) {
    const q = s.piece
    if (!q || out.some((a) => a.piece === q) || Math.abs(q.area - piece.area) > piece.area * 0.05) continue
    const move = ([a, b]: [Pt, Pt]): [Pt, Pt] => [applyAffine(s.m, a), applyAffine(s.m, b)]
    // the matching piece can be cut off a little differently by the panel's edge
    const lines = seatRuns(runs.map(move), lead, free && applyAffine(s.m, free), id) ?? seatRuns(fillRuns(q, fill, applyAffine(s.m, at)), lead, free && applyAffine(s.m, free), id)
    if (lines) out.push({ piece: q, lines })
  }
  return out
}

/** Fill the piece under a point. Its glass goes to every new piece. */
export function fillPiece(p: Pt): boolean {
  const { fill, update, set } = useStore.getState()
  const areas = fillAt(p)
  const lines = areas.flatMap((a) => a.lines)
  if (!lines.length) return false
  update(
    (pr) => {
      const next = [...pr.lines, ...lines]
      const now = piecesOf(pr, next)
      let assignments = pr.assignments
      for (const { piece } of areas) {
        const within = (q: Pt) => pointInShape(q, piece.outer, piece.holes)
        const had = [...assignments].reverse().find((a) => within(a.seed))
        if (!had) continue
        const parts = now.filter((q) => within(q.label))
        assignments = [...assignments.filter((a) => !within(a.seed)), ...parts.map((q) => ({ ...had, id: uid('as_'), seed: q.label }))]
      }
      return { ...pr, lines: next, assignments }
    },
    { label: `Filled with ${FILL_NAMES[fill.kind]}`, kind: 'line' },
  )
  set({ selection: [] })
  return true
}
