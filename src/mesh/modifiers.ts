/**
 * Live modifiers: the mesh you edit stays as it is, and the object is built
 * from it with each modifier applied in turn (mirror, repeat round, repeat in
 * a row). Change the original and every copy follows.
 */
import type { Mesh, Modifier } from '../model/types'
import { meshBounds } from './mesh'
import { arrayLinear, arrayRadial, mirrorMesh } from './ops'

export const MODIFIER_NAMES: Record<Modifier['kind'], string> = { mirror: 'Mirror', radial: 'Repeat round', linear: 'Repeat in a row' }

/** One modifier applied to a mesh. Mirror is about the middle plane (x = 0 or z = 0); repeat round turns about the upright axis. */
export function applyModifier(m: Mesh, mod: Modifier): Mesh {
  if (!mod.on || !m.faces.length) return m
  if (mod.kind === 'mirror') return mirrorMesh(m, mod.axis, 0).mesh
  if (mod.kind === 'radial') return arrayRadial(m, Math.max(2, Math.min(64, Math.round(mod.count))), [0, 0, 0]).mesh
  const b = meshBounds(m)
  return arrayLinear(m, Math.max(2, Math.min(40, Math.round(mod.count))), [b.max[0] - b.min[0] + mod.gap, 0, 0]).mesh
}

export function evalModifiers(m: Mesh, mods: Modifier[] | undefined): Mesh {
  return (mods ?? []).reduce(applyModifier, m)
}

export function newModifier(kind: Modifier['kind'], existing: Modifier[] = []): Modifier {
  let n = existing.length + 1
  while (existing.some((x) => x.id === `mod${n}`)) n++
  const id = `mod${n}`
  if (kind === 'mirror') return { id, kind, on: true, axis: 0, clip: true }
  if (kind === 'radial') return { id, kind, on: true, count: 6 }
  return { id, kind, on: true, count: 3, gap: 0 }
}
