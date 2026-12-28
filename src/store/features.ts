/**
 * Changes with settings, as pure functions of a project, so a timeline step
 * made by one of them can be re-run later on a different starting point with
 * different settings.
 */
import { buildObject, carryFaceDesign } from '../geometry/object3d'
import { addShapedBorder, insidePanel, panelOf } from '../geometry/outline'
import { addBorder, clipLinesToPanel, dedupeLines, refitLines, type BorderDesign } from '../geometry/shapes'
import { moveStructure } from '../geometry/structure'
import type { ObjectParams, PanelShape, Project } from '../model/types'
import { uid } from '../model/defaults'
import type { StepEdit } from './timeline'

const newLineId = () => uid('ln_')

export type BorderSettings = { width: number; corners: 'square' | 'mitre'; design: BorderDesign; pieces: number | null }

export function applyShape(p: Project, shape: PanelShape): Project {
  const from = panelOf(p.width, p.height, p.shape)
  const to = panelOf(p.width, p.height, shape)
  const next = { ...p, shape: shape.kind === 'rect' ? undefined : shape }
  if (from.rect && to.rect) return next
  return { ...next, lines: refitLines(p.lines, from, to, newLineId), assignments: p.assignments.filter((a) => insidePanel(to, a.seed)) }
}

export function applyBorder(p: Project, b: BorderSettings): Project | { error: string } {
  const panel = panelOf(p.width, p.height, p.shape)
  if (!panel.rect) {
    const r = addShapedBorder(panel, p.lines, b.width, b.design, b.pieces ?? undefined, newLineId, (ls, inner) => clipLinesToPanel(ls, inner, 'inside', newLineId), dedupeLines)
    if ('error' in r) return r
    let assignments = p.assignments
    if (r.map) assignments = assignments.map((a) => ({ ...a, seed: r.map!(a.seed) }))
    else if (b.design === 'clip') assignments = assignments.filter((a) => r.inside(a.seed))
    return { ...p, lines: r.lines, assignments, ...(r.map ? moveStructure(p, r.map) : {}) }
  }
  const r = addBorder(p.width, p.height, p.lines, b.width, b.corners, b.design, newLineId)
  let assignments = p.assignments
  // glass stays with its pieces: shrink seeds with the design, or drop seeds now in the band
  if (r.map) assignments = assignments.map((a) => ({ ...a, seed: r.map!(a.seed) }))
  else if (b.design === 'clip') assignments = assignments.filter((a) => a.seed.x > r.inner.x0 && a.seed.x < r.inner.x1 && a.seed.y > r.inner.y0 && a.seed.y < r.inner.y1)
  return { ...p, lines: r.lines, assignments, ...(r.map ? moveStructure(p, r.map) : {}) }
}

/**
 * A 3D object with new sizes. Lines and glass are kept face by face where the
 * new net has the same faces (each face's design is carried over by mapping
 * between the old and new face), otherwise dropped.
 */
export function applyObject(p: Project, params: ObjectParams): Project | { error: string } {
  let b
  try {
    b = buildObject(params)
  } catch (e) {
    return { error: (e as Error).message }
  }
  if (b.overlaps) return { error: 'Some faces would overlap when laid flat.' }
  const old = p.shape?.object
  const next: Project = { ...p, width: b.width, height: b.height, shape: b.shape, lines: [], assignments: [] }
  if (!old) return next
  return carryFaceDesign(p, next, old, b.shape.object!, newLineId)
}

/** Re-run a feature step's settings on a project. */
export function runEdit(p: Project, e: StepEdit): Project | { error: string } {
  if (e.kind === 'shape') return applyShape(p, e.shape ?? { kind: 'rect' })
  if (e.kind === 'border') return applyBorder(p, e)
  return applyObject(p, e.params)
}
