/**
 * Changes with settings, as pure functions of a project, so a timeline step
 * made by one of them can be re-run later on a different starting point with
 * different settings.
 */
import { carryDesign, carryStrokes, designMap, type CarryMode } from '../geometry/carry'
import { buildObject } from '../geometry/object3d'
import { addShapedBorder, insidePanel, panelOf } from '../geometry/outline'
import { addBorder, clipLinesToPanel, dedupeLines, refitLines, type BorderDesign } from '../geometry/shapes'
import { moveStructure } from '../geometry/structure'
import type { ObjectParams, PanelShape, Project } from '../model/types'
import { uid } from '../model/defaults'
import { meshFromObject } from '../mesh/mesh'
import type { Mesh, Object3D } from '../model/types'
import { runFeature } from '../features/run'
import type { Feature, RunContext, RunResult } from '../features/types'
import { defaultParams } from '../geometry/object3d'
import type { StepEdit } from './timeline'

const fromObject = new WeakMap<Object3D, Mesh>()
/** A project's shape as a mesh: the saved model, or its 3D object turned into one. */
export function meshOf(p: Project): Mesh | null {
  const o = p.shape?.object
  if (!o) return null
  if (o.params.kind === 'mesh' && o.params.mesh) return o.params.mesh
  let m = fromObject.get(o)
  if (!m) fromObject.set(o, (m = meshFromObject(o)))
  return m
}

/** The settings for a project's object once it is a modelled mesh. */
export function meshParams(p: Project, mesh: Mesh): ObjectParams {
  const o = p.shape?.object
  const base = o?.params.kind === 'mesh' ? o.params : { ...defaultParams('mesh'), top: o?.params.top ?? true, bottom: o?.params.bottom ?? true }
  return { ...base, kind: 'mesh', mesh }
}

/** Run a modelling step on a project. */
export function applyFeature(p: Project, f: Feature, ctx: RunContext = {}): { project: Project; result: RunResult } | { error: string } {
  const m = meshOf(p)
  if (!m) return { error: 'This project isn’t a 3D object.' }
  const result = runFeature(m, f, ctx)
  if ('error' in result) return result
  const project = applyObject(p, meshParams(p, result.mesh), 'stay')
  return 'error' in project ? project : { project, result }
}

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
 * A 3D object with new sizes or a new shape. Lines and glass follow the faces
 * they are on (see geometry/carry); what no face covers any more is dropped.
 */
export function applyObject(p: Project, params: ObjectParams, mode: CarryMode = params.kind === 'mesh' ? 'stay' : 'stretch'): Project | { error: string } {
  let b
  try {
    b = buildObject(params)
  } catch (e) {
    return { error: (e as Error).message }
  }
  if (b.overlaps) return { error: 'Some faces would overlap when laid flat.' }
  const old = p.shape?.object
  const next: Project = { ...p, width: b.width, height: b.height, shape: b.shape, lines: [], assignments: [] }
  if (!old || !old.faces.length) return next
  const out = carryDesign(p, next, old, b.shape.object!, newLineId, mode)
  if (!p.paint?.length) return out
  const { paint: _, ...rest } = out
  const { point } = designMap(old, b.shape.object!, mode, newLineId)
  const paint = carryStrokes(p.paint, point)
  return paint.length ? { ...rest, paint } : rest
}

/** Re-run a feature step's settings on a project. */
export function runEdit(p: Project, e: StepEdit): Project | { error: string } {
  if (e.kind === 'shape') return applyShape(p, e.shape ?? { kind: 'rect' })
  if (e.kind === 'border') return applyBorder(p, e)
  if (e.kind === 'feature') {
    const r = applyFeature(p, e.feature)
    return 'error' in r ? r : r.project
  }
  return applyObject(p, e.params, e.carry)
}
