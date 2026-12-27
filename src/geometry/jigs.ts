/**
 * The jigs a maker owns, and which edges of an object they can't hold. A jig is
 * one angle, or a range for one that adjusts.
 */
import { doorsOf } from '../hardware/hardware'
import { edgeAngle, edges, type EdgeKey } from '../mesh/mesh'
import type { Mesh } from '../model/types'

export type Jigs = { list: [number, number][]; /** how many degrees off still holds the glass */ slack: number }
export const NO_JIGS: Jigs = { list: [], slack: 1 }

/** "90, 135, 60-120" as jigs; null if part of it isn't an angle. */
export function readJigs(text: string): [number, number][] | null {
  const parts = text.replace(/°|degrees?|deg/gi, '').replace(/\s*(?:-|–|—|\bto\b)\s*/gi, '-').split(/[,;\s]+/).filter(Boolean)
  const out: [number, number][] = []
  for (const p of parts) {
    const m = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(p)
    if (!m) return null
    const a = +m[1], b = m[2] === undefined ? a : +m[2]
    if (![a, b].every((x) => x > 0 && x < 180)) return null
    out.push([Math.min(a, b), Math.max(a, b)])
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]).filter((x, i, l) => !i || x[0] !== l[i - 1][0] || x[1] !== l[i - 1][1])
}
export const jigsText = (list: [number, number][]) => list.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ')

/** What a jig is set to for an edge: the angle inside, or outside where the corner turns inwards. */
export const jigAngle = (inside: number) => (inside > 180 ? Math.round((360 - inside) * 10) / 10 : inside)

/** Is there a jig for this angle? Null until any jigs are listed; pieces lying flat need none. */
export function hasJig(jigs: Jigs, inside: number): boolean | null {
  const a = jigAngle(inside)
  if (a > 179.5) return true
  if (!jigs.list.length) return null
  return jigs.list.some(([lo, hi]) => a >= lo - jigs.slack - 1e-6 && a <= hi + jigs.slack + 1e-6)
}

const cache = new WeakMap<Mesh, { jigs: Jigs; out: { edge: EdgeKey; angle: number }[] }>()
/** The edges there's no jig for, each with the angle it needs. Doors and lids aren't soldered, so they don't count. */
export function edgesWithoutJig(m: Mesh, jigs: Jigs): { edge: EdgeKey; angle: number }[] {
  const hit = cache.get(m)
  if (hit?.jigs === jigs) return hit.out
  const out: { edge: EdgeKey; angle: number }[] = []
  if (jigs.list.length) {
    const doors = new Set(doorsOf(m).map((d) => d.face))
    for (const [k, e] of edges(m)) {
      if (e.faces.some((i) => doors.has(m.faces[i].id))) continue
      const a = edgeAngle(m, k)
      if (a !== null && hasJig(jigs, a) === false) out.push({ edge: k, angle: jigAngle(a) })
    }
  }
  cache.set(m, { jigs, out })
  return out
}
