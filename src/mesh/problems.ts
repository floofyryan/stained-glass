/** What would be hard to make in glass, one face or joint at a time, each with the fixes to choose from. */
import type { Mesh, V3 } from '../model/types'
import { bodyId } from '../features/refs'
import { fmtIn } from '../model/units'
import { checkMesh, DEFAULT_CHECK, edgeEnds, edgeKey, edges, faceBox, faceVerts, flatness, type CheckOptions, type EdgeKey, type MeshIssue } from './mesh'
import { flattenFaces, knifeCut, mergeVerts, recalcNormals, triangulateFaces, type KnifePoint } from './ops'
import { flatten2D, vdist, vmean } from './v3'

export type MeshFix = { name: string; does: string; step: string; apply: (m: Mesh) => Mesh; /** two parts to make one, instead of `apply` */ join?: [string, string] }
export type MeshProblem = {
  key: string
  kind: MeshIssue['kind']
  severity: 'error' | 'warning'
  title: string
  text: string
  /** the parts at fault */
  faces: V3[][]
  edges: [V3, V3][]
  /** a face of the model to turn to, by its place in the list */
  look: number
  fixes: () => MeshFix[]
}

const TITLE: Record<MeshIssue['kind'], string> = {
  bent: 'Not flat',
  big: 'Bigger than your sheet',
  small: 'Very narrow',
  sliver: 'Sharp corner',
  sharp: 'Tight joint',
  nonmanifold: 'More than two faces meet here',
  open: 'Open edges',
  flipped: 'Some faces point inward',
  'tiny-edge': 'Tiny edge',
  crossing: 'Faces cut through each other',
  doubled: 'Two layers of glass',
}

const key = (kind: string, p: V3) => `mesh:${kind}:${p.map((x) => x.toFixed(2)).join(',')}`

/** Cut a face in two, square across the middle of its longer way. */
export function halveFace(m: Mesh, id: string): Mesh {
  const f = m.faces.find((x) => x.id === id)
  if (!f) return m
  const n = f.loop.length
  const q = flatten2D(faceVerts(m, f))
  // the long way of the smallest box round it
  let best = { size: Infinity, u: { x: 1, y: 0 } }
  q.forEach((a, i) => {
    const b = q[(i + 1) % n]
    const l = Math.hypot(b.x - a.x, b.y - a.y)
    if (l < 1e-9) return
    const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
    const spread = (v: { x: number; y: number }) => {
      const s = q.map((p) => p.x * v.x + p.y * v.y)
      return Math.max(...s) - Math.min(...s)
    }
    const v = { x: -u.y, y: u.x }
    const [w, h] = [spread(u), spread(v)]
    if (w * h < best.size - 1e-9) best = { size: w * h, u: w >= h ? u : v }
  })
  const { u } = best
  const along = q.map((p) => p.x * u.x + p.y * u.y)
  const mid = (Math.max(...along) + Math.min(...along)) / 2
  const near = 0.02 * (Math.max(...along) - Math.min(...along))
  // where that crosses the outline, in order across the face
  const cuts: { p: KnifePoint; across: number }[] = []
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const [s, e] = [along[i] - mid, along[j] - mid]
    const across = (k: number) => -q[k].x * u.y + q[k].y * u.x
    if (Math.abs(s) < near) cuts.push({ p: { vert: f.loop[i] }, across: across(i) })
    else if (Math.abs(e) >= near && s * e < 0) {
      const t = s / (s - e)
      // an edge is named from its lower corner, and measured from there
      cuts.push({ p: { edge: edgeKey(f.loop[i], f.loop[j]), t: f.loop[i] < f.loop[j] ? t : 1 - t }, across: across(i) + (across(j) - across(i)) * t })
    }
  }
  cuts.sort((a, b) => a.across - b.across)
  return cuts.length < 2 ? m : knifeCut(m, id, cuts[0].p, cuts[1].p).mesh
}

/** `mesh` is your own part; `full` is the glass as it will be made, live copies included. */
export function meshProblems(mesh: Mesh, full: Mesh, o: CheckOptions = DEFAULT_CHECK): MeshProblem[] {
  const own = new Set(mesh.faces.map((f) => f.id))
  const index = new Map(mesh.faces.map((f, i) => [f.id, i]))
  const E = edges(full)
  const verts = (id: string) => faceVerts(full, full.faces.find((f) => f.id === id)!)
  const ends = (k: EdgeKey) => edgeEnds(k).map((v) => full.verts[v]) as [V3, V3]
  /** The same corner in your own part, or -1 on a copy. */
  const mine = (p: V3) => mesh.verts.findIndex((q) => vdist(p, q) < 1e-6)
  const lookAt = (k: EdgeKey) => index.get(E.get(k)?.faces.map((i) => full.faces[i].id).find((id) => own.has(id)) ?? '') ?? -1
  const sizeIs = (long: number, short: number) => `${fmtIn(long)} × ${fmtIn(short)}`
  const sheet = [Math.max(...o.sheet), Math.min(...o.sheet)] as const
  const bentIn = (m: Mesh) => m.faces.filter((f) => flatness(faceVerts(m, f)) > o.flatTol).length

  return checkMesh(full, o).flatMap((i): MeshProblem[] => {
    const base = { kind: i.kind, severity: i.severity === 'error' ? ('error' as const) : ('warning' as const), title: TITLE[i.kind] }
    // copies follow the part they copy, so your own part is what to change
    const faces = i.faces?.some((id) => own.has(id)) ? i.faces.filter((id) => own.has(id)) : (i.faces ?? [])
    const copy = ' It is on a live copy: change the part it copies, and the copy follows.'

    if (i.kind === 'crossing' || i.kind === 'doubled') {
      const rings = faces.map(verts)
      const parts = [...new Set(mesh.faces.filter((f) => faces.includes(f.id)).map(bodyId))]
      return [
        {
          ...base,
          key: key(i.kind, vmean(rings.flat())),
          text: i.text,
          faces: rings,
          edges: [],
          look: faces.map((id) => index.get(id) ?? -1).find((x) => x >= 0) ?? -1,
          fixes: () => (parts.length > 1 ? [{ name: 'Join them', does: 'Make the two parts one shape, with no glass inside it.', step: 'Joined two parts', apply: (m) => m, join: [parts[0], parts[1]] }] : []),
        },
      ]
    }
    if (i.faces)
      return faces.map((id) => {
        const ps = verts(id)
        const [long, short] = faceBox(ps)
        const has = own.has(id)
        const says: Partial<Record<MeshIssue['kind'], string>> = {
          bent: `This face bends by ${fmtIn(flatness(ps), 32)}. Glass is flat, so it can’t be cut as one piece.`,
          big: long <= sheet[0] && short <= sheet[1] ? `This face is ${sizeIs(long, short)}. With room to cut round it, it won’t fit on your biggest sheet (${sizeIs(...sheet)}).` : `${sizeIs(long, short) === sizeIs(...sheet) ? `This face is a hair over ${sizeIs(long, short)}` : `This face is ${sizeIs(long, short)}`}, and your biggest sheet is ${sizeIs(...sheet)}.`,
          small: `This face is only ${fmtIn(short)} across: hard to cut and foil.`,
          sliver: `This face has a corner sharper than ${o.minAngle}°, which tends to snap.`,
        }
        return {
          ...base,
          key: key(i.kind, vmean(ps)),
          text: (says[i.kind] ?? i.text) + (has ? '' : copy),
          faces: [ps],
          edges: [],
          look: index.get(id) ?? -1,
          fixes: () => {
            if (!has) return []
            if (i.kind === 'big') return [{ name: 'Cut it in two', does: 'Cut the face in two along the green line.', step: 'Cut a big face in two', apply: (m) => halveFace(m, id) }]
            if (i.kind !== 'bent') return []
            const split: MeshFix = { name: 'Split it', does: 'Split the face into triangles, which are always flat. No corner moves.', step: 'Split a bent face', apply: (m) => triangulateFaces(m, [id]).mesh }
            const flat: MeshFix = { name: 'Flatten it', does: 'Move its corners until it is flat. The faces beside it move with them.', step: 'Flattened a face', apply: (m) => flattenFaces(m, [id], 60).mesh }
            // flattening one face can bend the next, so it only comes first when it doesn't
            return bentIn(flat.apply(mesh)) < bentIn(mesh) ? [flat, split] : [split]
          },
        }
      })

    const ks = i.edges ?? []
    if (i.kind === 'flipped' || i.kind === 'open') {
      const all = ks.map(ends)
      return [
        {
          ...base,
          key: key(i.kind, vmean(all.flat())),
          text: i.kind === 'flipped' ? 'The two faces at each marked edge disagree about which side is the outside.' : i.text,
          faces: [],
          edges: all,
          look: ks.map(lookAt).find((x) => x >= 0) ?? -1,
          fixes: () => (i.kind === 'flipped' ? [{ name: 'Turn them round', does: 'Make every face point out. No corner moves.', step: 'Recalculate normals', apply: (m) => recalcNormals(m).mesh }] : []),
        },
      ]
    }

    const out: MeshProblem[] = []
    const left = new Set(ks)
    if (i.kind === 'nonmanifold')
      // a wall inside the object, such as the cut side of a mirrored half
      for (const f of full.faces) {
        const round = f.loop.map((v, k) => edgeKey(v, f.loop[(k + 1) % f.loop.length]))
        if (!own.has(f.id) || !round.every((k) => left.has(k))) continue
        round.forEach((k) => left.delete(k))
        const ps = faceVerts(full, f)
        out.push({
          ...base,
          key: key('inside', vmean(ps)),
          title: 'A face inside the object',
          text: 'More than two faces meet all the way round this one, so it is a wall inside the glass. Joints like that can’t be soldered.',
          faces: [ps],
          edges: [],
          look: index.get(f.id) ?? -1,
          fixes: () => [{ name: 'Take it out', does: 'Remove this inside face. The outside stays as it is.', step: 'Removed an inside face', apply: (m) => ({ ...m, faces: m.faces.filter((x) => x.id !== f.id) }) }],
        })
      }
    for (const k of left) {
      const [a, b] = ends(k)
      const [va, vb] = [mine(a), mine(b)]
      const has = va >= 0 && vb >= 0
      if (!has && [...left].some((x) => ends(x).every((p) => mine(p) >= 0))) continue
      const says: Partial<Record<MeshIssue['kind'], string>> = {
        'tiny-edge': `This edge is only ${fmtIn(vdist(a, b), 64)} long: too short to foil.`,
        sharp: `The two faces meet at under ${o.sharpJoint}° here: very hard to solder.`,
        nonmanifold: 'An edge can only join two pieces of glass. More than two meet here.',
      }
      out.push({
        ...base,
        key: key(i.kind, vmean([a, b])),
        text: (says[i.kind] ?? i.text) + (has ? '' : copy),
        faces: [],
        edges: [[a, b]],
        look: lookAt(k),
        fixes: () => (i.kind === 'tiny-edge' && has ? [{ name: 'Join the corners', does: 'Bring its two corners together, so the edge goes.', step: 'Joined two corners', apply: (m) => mergeVerts(m, [va, vb]).mesh }] : []),
      })
    }
    return out
  })
}

/** The edges of `after` that aren't in `before`: what a fix would put there. */
export function newEdges(before: Mesh, after: Mesh): [V3, V3][] {
  const name = (m: Mesh, k: EdgeKey) => edgeEnds(k).map((v) => m.verts[v].map((x) => x.toFixed(4)).join()).sort().join('|')
  const had = new Set([...edges(before).keys()].map((k) => name(before, k)))
  return [...edges(after).keys()].filter((k) => !had.has(name(after, k))).map((k) => edgeEnds(k).map((v) => after.verts[v]) as [V3, V3])
}
