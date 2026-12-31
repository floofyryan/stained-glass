/** Drawing and rubbing out painted details. */
import { panelOf } from '../geometry/outline'
import { strokeAt, thinOut } from '../geometry/paint'
import { applyAffine } from '../geometry/shapes'
import { symmetryMaps } from '../geometry/slivers'
import { dist } from '../geometry/vec'
import { uid } from '../model/defaults'
import type { PaintStroke, Project, Pt } from '../model/types'
import { useStore } from './store'

type Bare = Omit<PaintStroke, 'id'>
const samePlace = (a: Bare, b: Bare) => {
  const ends = (s: Bare) => [s.pts[0], s.pts[s.pts.length - 1]]
  const [p, q] = [ends(a), ends(b)]
  return (dist(p[0], q[0]) < 0.02 && dist(p[1], q[1]) < 0.02 && a.pts.length === b.pts.length) || (a.pts.length > 1 && a.pts.length === b.pts.length && dist(p[0], q[1]) < 0.02 && dist(p[1], q[0]) < 0.02)
}

/** Strokes and their symmetric copies, leaving out any that fall on one already there. */
export function repeatStrokes(strokes: Bare[], existing: PaintStroke[] = []): PaintStroke[] {
  const { project: p, symmetry } = useStore.getState()
  const panel = panelOf(p.width, p.height, p.shape)
  const out: PaintStroke[] = []
  for (const s of strokes)
    for (const m of symmetryMaps(s.pts[Math.floor(s.pts.length / 2)], symmetry, panel)) {
      const copy = { ...s, pts: s.pts.map((q) => applyAffine(m, q)) }
      if (![...existing, ...out].some((x) => samePlace(x, copy))) out.push({ ...copy, id: uid('pt_') })
    }
  return out
}

const withPaint = (p: Project, paint: PaintStroke[]): Project => {
  const { paint: _was, ...rest } = p
  return paint.length ? { ...rest, paint } : rest
}

/** Add what was just drawn. `fine` is how closely the line has to follow the hand. */
export function addStroke(pts: Pt[], width: number, fine: number) {
  if (!pts.length) return
  useStore.getState().update((p) => withPaint(p, [...(p.paint ?? []), ...repeatStrokes([{ pts: thinOut(pts, fine), width }], p.paint)]), { label: 'Painted details', kind: 'line' })
}

/** Rub out whatever stroke is here, and its symmetric copies. Part of a gesture. */
export function eraseStroke(at: Pt, reach: number) {
  const { project, symmetry, update } = useStore.getState()
  if (!project.paint?.length || !strokeAt(project.paint, at, reach)) return
  const panel = panelOf(project.width, project.height, project.shape)
  const gone = new Set(symmetryMaps(at, symmetry, panel).map((m) => strokeAt(project.paint!, applyAffine(m, at), reach)?.id))
  update((p) => withPaint(p, (p.paint ?? []).filter((s) => !gone.has(s.id))), false)
}

export const clearPaint = () => useStore.getState().update((p) => withPaint(p, []), { label: 'Erased painted details', kind: 'delete' })
