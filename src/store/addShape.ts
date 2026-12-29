/**
 * Putting a ready-made shape into the model: the one way in, used by the side
 * panel, the Add menu and Shift+A.
 */
import { faceCentre, faceVerts, meshBounds } from '../mesh/mesh'
import { noSel } from '../mesh/ops'
import { newell } from '../mesh/v3'
import type { Mesh, V3 } from '../model/types'
import { commitMesh, currentMesh, useModel } from './model'
import { make } from './session'

export type AddHow = 'replace' | 'add'

/** Where a new shape goes: on the selected level face, else at the 3D cursor, or beside the model if that spot is taken. */
export function freeSpot(old: Mesh, add: Mesh): V3 {
  const md = useModel.getState()
  const on = md.selectMode === 'face' && md.sel.faces.length === 1 ? old.faces.find((f) => f.id === md.sel.faces[0]) : null
  if (on && newell(faceVerts(old, on))[1] > 0.99) return faceCentre(old, on)
  const at = md.cursor3d
  if (!old.faces.length) return at
  const o = meshBounds(old), a = meshBounds(add)
  const half = [0, 1, 2].map((k) => (a.max[k] - a.min[k]) / 2)
  const hit = [0, 2].every((k) => at[k] + half[k] > o.min[k] + 1e-6 && at[k] - half[k] < o.max[k] - 1e-6) && at[1] < o.max[1] - 1e-6 && at[1] + 2 * half[1] > o.min[1] + 1e-6
  return hit ? [o.max[0] + half[0] + 1, at[1], at[2]] : at
}

/** Add a shape to the model, or start again from it. True if it went in. */
export function addShape(shape: Mesh, label: string, how: AddHow): boolean {
  const md = useModel.getState()
  const old = currentMesh()
  if (how === 'replace' || !old) {
    if (!commitMesh(shape, `Shape: ${label}`, [], undefined, true)) return false
    md.set({ sel: noSel(), lastOp: null, hidden: [], session: null })
    return true
  }
  // joined to what it touches, else a part of its own; the card can change that
  if (!make({ kind: 'shape', name: label, mesh: shape, at: freeSpot(old, shape), op: 'auto' })) return false
  md.set({ edit: true })
  return true
}
