/**
 * Running the timeline again on a changed start. Modelling steps are worked out
 * afresh from their settings; changes made corner by corner are moved across
 * where the shape under them is still the same kind of shape; lead and glass
 * follow their faces. A step that no longer makes sense is skipped and says why
 * (`problem`), and comes back by itself if a later change makes it possible.
 */
import { keepHardware } from '../hardware/hardware'
import { designMap } from '../geometry/carry'
import { featureName } from '../features/describe'
import type { Feature } from '../features/types'
import { uid } from '../model/defaults'
import type { Mesh, Project, V3 } from '../model/types'
import { meshBounds } from '../mesh/mesh'
import { applyFeature, applyObject, meshOf, runEdit } from './features'
import { findEdge, refEdge } from '../features/refs'
import { applyDiff, diffProjects, mapDiff, type Step } from './timeline'

const newLineId = () => uid('ln_')

/** A corner-by-corner change made to `a` (giving `b`), made to `now` instead. */
export function movePoints(a: Mesh, b: Mesh, now: Mesh): Mesh | null {
  if (a === now) return b
  const same = a.verts.length === now.verts.length && a.faces.length === now.faces.length && a.faces.every((f, i) => f.id === now.faces[i].id && f.loop.length === now.faces[i].loop.length && f.loop.every((v, k) => v === now.faces[i].loop[k]))
  if (!same) return null
  const extra = { ...(now.bodies ? { bodies: now.bodies } : {}), ...(now.sketches ? { sketches: now.sketches } : {}), ...(now.hardware ? { hardware: now.hardware } : {}) }
  // only corners moved: move them by the same amount
  if (b.verts.length === a.verts.length && b.faces.length === a.faces.length && b.faces.every((f, i) => f.loop.length === a.faces[i].loop.length && f.loop.every((v, k) => v === a.faces[i].loop[k])))
    return keepHardware(now, { ...b, ...extra, verts: now.verts.map((p, i) => [0, 1, 2].map((k) => p[k] + b.verts[i][k] - a.verts[i][k]) as V3) })
  // cut up or joined: carried over if the shape underneath was only resized
  const p = meshBounds(a), q = meshBounds(now)
  const k = [0, 1, 2].map((i) => (p.max[i] - p.min[i] > 1e-9 ? (q.max[i] - q.min[i]) / (p.max[i] - p.min[i]) : 1))
  const map = (v: V3) => v.map((x, i) => q.min[i] + (x - p.min[i]) * k[i]) as V3
  if (!a.verts.every((v, i) => map(v).every((x, j) => Math.abs(x - now.verts[i][j]) < 1e-5))) return null
  return { ...b, ...extra, verts: b.verts.map(map) }
}

/** Edges in a step from before their faces were kept: looked up in the shape the step was made on. */
function knowEdges(f: Feature, m: Mesh | null | undefined): Feature {
  if ((f.kind !== 'edge' && f.kind !== 'bevel') || !m || f.edges.every((e) => e.by)) return f
  return { ...f, edges: f.edges.map((e) => {
    const k = e.by ? null : findEdge(m, e)
    return k ? { ...e, by: refEdge(m, k).by } : e
  }) }
}

const newLines = (was: Project, now: Project) => {
  const known = new Set(was.lines.map((l) => l.id))
  return now.lines.some((l) => !known.has(l.id))
}

/** Finds an earlier modelling step among steps already run. */
export const sourceIn = (start: Project, steps: Step[]) => (key: string): { mesh: Mesh; feature: Feature } | null => {
  const i = steps.findIndex((s) => s.edit?.kind === 'feature' && s.edit.feature.key === key)
  if (i < 0) return null
  const mesh = meshOf(i ? steps[i - 1].after : start)
  const e = steps[i].edit
  return mesh && e?.kind === 'feature' ? { mesh, feature: e.feature } : null
}

/**
 * Steps run again on a new start. `was` is the project they used to follow;
 * `done` are the steps before them (for steps that repeat an earlier one).
 */
export function replay(steps: Step[], was: Project, now: Project, done: { start: Project; steps: Step[] } = { start: now, steps: [] }): Step[] {
  const out: Step[] = []
  const lookup = (key: string) => sourceIn(done.start, [...done.steps, ...out])(key)
  let old = was
  let prev = now
  const maps = new Map<unknown, { b: unknown; m: ReturnType<typeof designMap> }>()
  for (const s of steps) {
    const oldBefore = old
    old = s.after
    let next: Project | { error: string }
    let step: Step = s
    const e = s.edit
    if (e?.kind === 'feature') {
      const r = applyFeature(prev, knowEdges(e.feature, meshOf(oldBefore)), { source: lookup })
      next = 'error' in r ? r : r.project
      if (!('error' in r)) {
        const feature = r.result.feature ?? knowEdges(e.feature, meshOf(oldBefore))
        step = { ...s, label: featureName(feature, r.result.op), edit: feature === e.feature ? e : { ...e, feature } }
      }
    } else if (e?.kind === 'object' && e.params.kind === 'mesh' && !e.fresh) {
      const from = s.kept?.before ?? meshOf(oldBefore), to = s.kept?.after ?? meshOf(s.after), here = meshOf(prev)
      const m = from && to && here ? movePoints(from, to, here) : null
      const mods = (prev.shape?.object?.params.modifiers !== oldBefore.shape?.object?.params.modifiers && e.params.modifiers === oldBefore.shape?.object?.params.modifiers ? prev.shape?.object?.params.modifiers : e.params.modifiers)
      next = m ? applyObject(prev, { ...e.params, mesh: m, modifiers: mods }, e.carry) : { error: 'This was changed corner by corner, and the shape under it is different now. Do it again, or delete this step.' }
      step = m && from !== here ? { ...s, edit: { ...e, params: { ...e.params, mesh: m } } } : s
      if (!m && from && to) step = { ...s, kept: { before: from, after: to } }
      else if (s.kept) step = { ...step, kept: undefined }
    } else if (e?.kind === 'object') next = runEdit(prev, e)
    else {
      const a = oldBefore.shape?.object, b = prev.shape?.object
      let diff = s.diff
      if (a && b && a !== b && a.faces.length && b.faces.length) {
        const hit = maps.get(a)
        const m = hit?.b === b ? hit.m : designMap(a, b, 'stretch', newLineId)
        maps.set(a, { b, m })
        diff = mapDiff(diff, m.line, m.point)
      }
      // a border or lettering is worked out from the lines under it: with new lines there, work it out again
      const again = (e?.kind === 'border' || e?.kind === 'text') && !b && newLines(oldBefore, prev) ? runEdit(prev, e) : null
      next = again && !('error' in again) ? again : applyDiff(prev, diff)
    }
    const { problem: _p, ...clean } = step
    if ('error' in next) {
      const msg = next.error
      out.push({ ...step, problem: msg, diff: diffProjects(prev, prev), after: prev })
      continue
    }
    const after = { ...next, updatedAt: Date.now() }
    out.push({ ...clean, diff: diffProjects(prev, after), after })
    prev = after
  }
  return out
}
