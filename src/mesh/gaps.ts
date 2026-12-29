/** Where a shape has no glass: faces left open, and holes where there is no face at all. */
import type { Mesh, V3 } from '../model/types'
import { edgeKey, edges, faceVerts } from './mesh'

export function gapsOf(m: Mesh): V3[][] {
  const out = m.faces.filter((f) => f.open).map((f) => faceVerts(m, f))
  // edges with a face on one side only run round a hole
  const E = edges(m)
  const next = new Map<number, number[]>()
  for (const f of m.faces) f.loop.forEach((a, i) => {
    const b = f.loop[(i + 1) % f.loop.length]
    if (E.get(edgeKey(a, b))?.faces.length === 1 && !f.open) next.set(b, [...(next.get(b) ?? []), a])
  })
  for (const from of [...next.keys()]) {
    while (next.get(from)?.length) {
      const ring = [from]
      let at = next.get(from)!.pop()!
      while (at !== from && next.get(at)?.length) {
        ring.push(at)
        at = next.get(at)!.pop()!
      }
      if (at === from && ring.length > 2) out.push(ring.map((v) => m.verts[v]))
    }
  }
  return out
}
