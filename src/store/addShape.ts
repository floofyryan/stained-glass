/**
 * Putting a shape into the model: the one way in, used by the side panel, the
 * Add menu and Shift+A.
 */
import { lastFaceNo, meshBounds, weld } from '../mesh/mesh'
import { noSel, selFrom, type Sel } from '../mesh/ops'
import { vadd, vsub } from '../mesh/v3'
import type { Mesh, V3 } from '../model/types'
import { commitMesh, currentMesh, useModel } from './model'

export type AddHow = 'replace' | 'separate'

/** Put another mesh into this one, its base centred on a point (or where it is, with no point). */
export function putMesh(old: Mesh, add: Mesh, at: V3 | null): { mesh: Mesh; sel: Sel } {
  const b = meshBounds(add)
  const shift: V3 = at ? vsub(at, [b.centre[0], b.min[1], b.centre[2]]) : [0, 0, 0]
  const off = old.verts.length
  let k = lastFaceNo(old)
  const faces = add.faces.map((f) => ({ ...f, id: `f${++k}`, loop: f.loop.map((v) => v + off) }))
  const mesh = weld({ ...old, verts: [...old.verts, ...add.verts.map((p) => vadd(p, shift))], faces: [...old.faces, ...faces] })
  const ids = new Set(faces.map((f) => f.id))
  return { mesh, sel: selFrom(mesh, 'face', { faces: mesh.faces.filter((f) => ids.has(f.id)).map((f) => f.id) }) }
}

/** Where a new shape goes: at the 3D cursor, or beside the model if that spot is taken. */
export function freeSpot(old: Mesh, add: Mesh): V3 {
  const at = useModel.getState().cursor3d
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
    md.set({ sel: noSel(), lastOp: null, hidden: [] })
    return true
  }
  const r = putMesh(old, shape, freeSpot(old, shape))
  if (!commitMesh(r.mesh, `Add ${label.toLowerCase()}`)) return false
  md.set({ sel: r.sel, lastOp: null, edit: true, selectMode: 'face' })
  return true
}
