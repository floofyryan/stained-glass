/** The piece picked in Draw, and taking pieces out of the design. */
import { useMemo } from 'react'
import { removeFace } from '../geometry/faces'
import { sidesOf } from '../geometry/joints'
import { panelOf } from '../geometry/outline'
import { wholly } from '../geometry/paint'
import { pointInShape } from '../geometry/polygon'
import { pieceAt, type Piece } from '../geometry/regions'
import { applyAffine } from '../geometry/shapes'
import { symmetryMaps } from '../geometry/slivers'
import type { Project, Pt } from '../model/types'
import { detect, usePieces } from './analysis'
import { deleteMatching } from './joints'
import { newLineId, useStore } from './store'

type Pick = { at: Pt; sel: string[] } | null
export const setFace = (face: Pick) => useStore.getState().set({ face })

/** The picked piece. Its lines may have been nudged, turned or resized since, so they say which it is when there are any. */
function pickedIn(pieces: Piece[], p: Project, face: Pick, selection: string[]): Piece | null {
  if (!face || face.sel !== selection) return null
  const here = pieceAt(pieces, face.at) ?? null
  if (!selection.length) return here
  const sel = new Set([...selection, ...(p.locked ?? [])])
  const fits = (q: Piece) => {
    const s = [...sidesOf(q, p.lines)]
    return s.length > 0 && s.every((id) => sel.has(id))
  }
  if (here && fits(here)) return here
  return pieces.filter(fits).reduce<Piece | null>((a, b) => (a && a.area > b.area ? a : b), null)
}

export function useFace(): Piece | null {
  const { pieces } = usePieces()
  const project = useStore((s) => s.project)
  const face = useStore((s) => s.face)
  const selection = useStore((s) => s.selection)
  const on = useStore((s) => s.mode === 'draw' && s.tool === 'select')
  return useMemo(() => (on ? pickedIn(pieces, project, face, selection) : null), [on, pieces, project, face, selection])
}

/** Delete the piece, and with symmetry the ones that match it. False when locked lines or the panel's edge hold it. */
export function deletePiece(piece: Piece): boolean {
  const { project: p, symmetry, update, set } = useStore.getState()
  const find = (lines = p.lines) => detect(p.width, p.height, lines, p.shape).pieces
  const all = find()
  const same = pieceAt(all, piece.label)
  if (!same) return false
  const first = removeFace(same, all, p.lines, p.locked ?? [], newLineId)
  if (!first) return false
  const gone = [same]
  let lines = first.lines
  for (const m of symmetryMaps(same.label, symmetry, panelOf(p.width, p.height, p.shape)).slice(1)) {
    const at = applyAffine(m, same.label)
    const now = find(lines)
    const was = pieceAt(all, at)
    const twin = pieceAt(now, at)
    // one that is its own match, or that the last one went into, is done
    if (!was || !twin || gone.includes(was) || Math.abs(was.area - twin.area) > 1e-3) continue
    const r = removeFace(twin, now, lines, p.locked ?? [], newLineId, pieceAt(now, applyAffine(m, first.into.label))) ?? removeFace(twin, now, lines, p.locked ?? [], newLineId)
    if (!r) continue
    gone.push(was)
    lines = r.lines
  }
  update(
    (q) => {
      const { paint, ...rest } = q
      const kept = paint?.filter((s) => !wholly(s, gone))
      // the glass goes with the piece, and what takes its space keeps its own
      const assignments = q.assignments.filter((a) => !gone.some((g) => pointInShape(a.seed, g.outer, g.holes)))
      return { ...rest, ...(kept?.length ? { paint: kept } : {}), assignments, lines }
    },
    { label: gone.length > 1 ? `Deleted ${gone.length} pieces` : 'Deleted a piece', kind: 'delete' },
  )
  set({ selection: [], face: null })
  return true
}

/** The Delete key: the picked piece if there is one, otherwise the selected lines. */
export function deleteChosen() {
  const { project: p, face, selection, mode, tool } = useStore.getState()
  const piece = mode === 'draw' && tool === 'select' ? pickedIn(detect(p.width, p.height, p.lines, p.shape).pieces, p, face, selection) : null
  if (!piece) return deleteMatching(selection)
  if (!deletePiece(piece)) window.dispatchEvent(new CustomEvent('gs-toast', { detail: 'That piece is held by locked lines. Press K with them selected to unlock them.' }))
}
