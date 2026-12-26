/**
 * Metal parts on a shape: hinges, clasps, locks, hangers, chain, knobs,
 * handles and feet. Each remembers the face it's on and where across it, so it
 * keeps its place when the shape changes size. Nothing here changes the glass.
 */
import type { Hardware, HardwareFinish, HardwareKind, Mesh, MeshFace, Pt, V3 } from '../model/types'
import { faceFrame, to2, to3 } from '../features/frame'
import { bodyId, findFace, refFace } from '../features/refs'
import { edgeEnds, edgeKey, edges, faceVerts, type EdgeKey } from '../mesh/mesh'
import { newell, vadd, vcross, vdist, vdot, vlerp, vnorm, vscale, vsub } from '../mesh/v3'
import { formatFraction } from '../model/units'

type Info = { name: string; many: string; where: Hardware['at'][]; size: number; sizeName: string; hint: string }
export const HARDWARE: Record<HardwareKind, Info> = {
  hanger: { name: 'Hanging ring', many: 'Hanging rings', where: ['corner', 'edge'], size: 0.5, sizeName: 'Ring across', hint: 'A loop to hang it by, on an edge or a corner' },
  chain: { name: 'Hanging chain', many: 'Hanging chains', where: ['corner', 'edge'], size: 0.375, sizeName: 'Link width', hint: 'A ring with chain going straight up from it' },
  hinge: { name: 'Hinge', many: 'Hinges', where: ['edge'], size: 1.5, sizeName: 'Length', hint: 'Joins a lid or door along an edge' },
  clasp: { name: 'Clasp', many: 'Clasps', where: ['edge'], size: 0.6, sizeName: 'Width', hint: 'A small latch over an edge, opposite the hinges' },
  lock: { name: 'Lock', many: 'Locks', where: ['edge'], size: 1, sizeName: 'Width', hint: 'A box lock with a keyhole, over an edge' },
  knob: { name: 'Knob', many: 'Knobs', where: ['face'], size: 0.5, sizeName: 'Across', hint: 'On a lid or a door' },
  handle: { name: 'Handle', many: 'Handles', where: ['face'], size: 3, sizeName: 'Length', hint: 'A bar to pull or lift by' },
  foot: { name: 'Foot', many: 'Feet', where: ['corner'], size: 0.5, sizeName: 'Across', hint: 'Ball feet at the corners' },
}
export const KINDS = Object.keys(HARDWARE) as HardwareKind[]
export const FINISHES: Record<HardwareFinish, [string, string]> = { brass: ['Brass', '#c69a3f'], black: ['Black', '#3a3a3c'], silver: ['Silver', '#b9bfc4'], copper: ['Copper', '#b86a43'] }

const inch = (x: number) => `${formatFraction(x, 16)}"`
export const hardwareName = (h: Hardware) => {
  const i = HARDWARE[h.kind]
  return h.at === 'edge' && h.count > 1 ? `${h.count} ${i.many.toLowerCase()}` : i.name
}
export const hardwareDetail = (h: Hardware) => [`${inch(h.size)} ${HARDWARE[h.kind].sizeName.toLowerCase()}`, h.kind === 'chain' ? `${inch(h.length)} long` : '', FINISHES[h.finish][0].toLowerCase()].filter(Boolean).join(', ')

// ---- where it goes ------------------------------------------------------------

/** A face's own measure of place: 0 to 1 across and up it. */
function spread(m: Mesh, f: MeshFace) {
  const fr = faceFrame(m, f)
  const q = faceVerts(m, f).map((p) => to2(fr, p))
  const x0 = Math.min(...q.map((p) => p.x)), y0 = Math.min(...q.map((p) => p.y))
  const w = Math.max(...q.map((p) => p.x)) - x0 || 1, h = Math.max(...q.map((p) => p.y)) - y0 || 1
  return { fr, of: (p: V3): Pt => { const s = to2(fr, p); return { x: (s.x - x0) / w, y: (s.y - y0) / h } } }
}
/** An edge's ends, always in the same order: across the face, then up it. */
function ordered(m: Mesh, k: EdgeKey, of: (p: V3) => Pt): [V3, V3] {
  const [a, b] = edgeEnds(k).map((v) => m.verts[v])
  const p = of(a), q = of(b)
  return q.x - p.x > 1e-6 || (Math.abs(q.x - p.x) <= 1e-6 && q.y > p.y) ? [a, b] : [b, a]
}

export function onEdge(m: Mesh, face: MeshFace, k: EdgeKey, t: number): Pick<Hardware, 'at' | 'face' | 'p' | 't'> {
  const { of } = spread(m, face)
  const [a, b] = ordered(m, k, of)
  const from = edgeEnds(k).map((v) => m.verts[v])[0]
  return { at: 'edge', face: refFace(m, face), p: of(vlerp(a, b, 0.5)), t: vdist(from, a) < 1e-9 ? t : 1 - t }
}
export const onCorner = (m: Mesh, face: MeshFace, v: number): Pick<Hardware, 'at' | 'face' | 'p' | 't'> => ({ at: 'corner', face: refFace(m, face), p: spread(m, face).of(m.verts[v]), t: 0 })
export const onFace = (m: Mesh, face: MeshFace, at: V3): Pick<Hardware, 'at' | 'face' | 'p' | 't'> => ({ at: 'face', face: refFace(m, face), p: to2(faceFrame(m, face), at), t: 0 })

/** Where one piece of hardware sits: u along the edge, n out from the glass, a and b into the faces either side, up the way it hangs. */
export type Spot = { o: V3; u: V3; n: V3; a: V3; b: V3 | null; na: V3; nb: V3; up: V3; /** how long a chain has to be to reach the ring */ to?: number }

const into = (m: Mesh, f: MeshFace, p: V3, q: V3): V3 => {
  // across the edge, towards the inside of the face (faces run anticlockwise seen from outside)
  const i = f.loop.findIndex((v, j) => vdist(m.verts[v], p) < 1e-9 && vdist(m.verts[f.loop[(j + 1) % f.loop.length]], q) < 1e-9)
  const d = vnorm(i >= 0 ? vsub(q, p) : vsub(p, q))
  return vnorm(vcross(newell(faceVerts(m, f)), d))
}

/** Every place a piece of hardware goes, or null if its edge, corner or face is no longer there. */
export function spotsOf(m: Mesh, h: Hardware): Spot[] | null {
  const f = findFace(m, h.face)
  if (!f) return null
  const nf = newell(faceVerts(m, f))
  if (h.at === 'face') {
    const fr = faceFrame(m, f)
    const [u, v] = h.upright ? [fr.v, fr.u] : [fr.u, fr.v]
    return [{ o: to3(fr, h.p), u, n: nf, a: v, b: null, na: nf, nb: nf, up: nf }]
  }
  const { of } = spread(m, f)
  const far = (p: Pt) => Math.hypot(p.x - h.p.x, p.y - h.p.y)
  const E = edges(m)
  if (h.at === 'edge') {
    const ks = f.loop.map((v, i) => edgeKey(v, f.loop[(i + 1) % f.loop.length]))
    const k = ks.reduce((x, y) => (far(of(vlerp(...ordered(m, y, of), 0.5))) < far(of(vlerp(...ordered(m, x, of), 0.5))) - 1e-9 ? y : x))
    const [p, q] = ordered(m, k, of)
    const other = E.get(k)!.faces.map((i) => m.faces[i]).find((x) => x !== f)
    const a = into(m, f, p, q)
    const g = other && !other.open ? other : null
    const nb = other ? newell(faceVerts(m, other)) : nf
    const n = vnorm(g ? vadd(nf, nb) : nf)
    // it hangs from above where it can, else straight out from the edge
    const out = g ? n : vscale(a, -1)
    const up: V3 = out[1] > -0.2 ? [0, 1, 0] : out
    const u = vnorm(vsub(q, p))
    const at = h.count > 1 ? Array.from({ length: h.count }, (_, i) => (i + 0.5) / h.count) : [h.t]
    return at.map((t) => ({ o: vlerp(p, q, t), u, n, a, b: g ? into(m, g, p, q) : null, na: nf, nb, up: Math.abs(vdot(up, u)) > 0.9 ? out : up }))
  }
  const v = f.loop.reduce((x, y) => (far(of(m.verts[y])) < far(of(m.verts[x])) - 1e-9 ? y : x))
  // every corner of the same part at the same height, or just this one
  const same = h.all ? [...new Set(m.faces.filter((x) => bodyId(x) === bodyId(f)).flatMap((x) => x.loop))].filter((x) => Math.abs(m.verts[x][1] - m.verts[v][1]) < 1e-3) : [v]
  const spots = same.map((x) => {
    const ns = m.faces.filter((y) => y.loop.includes(x)).map((y) => newell(faceVerts(m, y)))
    const sum = ns.reduce((s, y) => vadd(s, y), [0, 0, 0] as V3)
    const n = Math.hypot(...sum) > 1e-6 ? vnorm(sum) : nf
    const u = Math.abs(n[1]) > 0.99 ? ([1, 0, 0] as V3) : vnorm(vcross([0, 1, 0], n))
    return { o: m.verts[x], u, n, a: vnorm(vcross(n, u)), b: null, na: n, nb: n, up: n[1] > -0.35 ? ([0, 1, 0] as V3) : n }
  })
  if (h.kind !== 'chain' || spots.length < 2) return spots
  // chains from every corner meet at a ring over the middle
  const c = vscale(spots.reduce((s, x) => vadd(s, x.o), [0, 0, 0] as V3), 1 / spots.length)
  const wide = Math.max(...spots.map((s) => vdist(s.o, c)))
  const top = vadd(c, [0, Math.sqrt(Math.max(h.length ** 2 - wide ** 2, (wide * 0.35) ** 2)), 0])
  return spots.map((s) => ({ ...s, up: vnorm(vsub(top, s.o)), to: vdist(top, s.o) }))
}

/** Hardware kept on the same edges, corners and spots after its faces moved or turned (same faces, corners elsewhere). */
export function keepHardware(was: Mesh, now: Mesh): Mesh {
  if (!was.hardware?.length || !now.hardware) return now
  const hardware = now.hardware.map((h) => {
    const f = findFace(was, h.face), g = f && now.faces.find((x) => x.id === f.id)
    if (!f || !g || f.loop.length !== g.loop.length || !f.loop.every((v, i) => v === g.loop[i])) return h
    if (f.loop.every((v) => vdist(was.verts[v], now.verts[v]) < 1e-9)) return h
    const a = faceFrame(was, f)
    if (h.at === 'face') {
      // where it was, measured by three of the face's corners
      const [o, p, r] = [0, 1, f.loop.length - 1].map((i) => f.loop[i])
      const O = to2(a, was.verts[o]), P = to2(a, was.verts[p]), R = to2(a, was.verts[r])
      const e = { x: P.x - O.x, y: P.y - O.y }, k = { x: R.x - O.x, y: R.y - O.y }, den = e.x * k.y - e.y * k.x
      if (Math.abs(den) < 1e-9) return h
      const go = (x: number, y: number): V3 => {
        const s = (x * k.y - y * k.x) / den, t = (e.x * y - e.y * x) / den
        return vadd(vscale(vsub(now.verts[p], now.verts[o]), s), vscale(vsub(now.verts[r], now.verts[o]), t))
      }
      const at = vadd(now.verts[o], go(h.p.x - O.x, h.p.y - O.y))
      const along = h.upright ? go(0, 1) : go(1, 0), b = faceFrame(now, g)
      const { upright: _, ...rest } = h
      return { ...rest, ...onFace(now, g, at), ...(Math.abs(vdot(along, b.v)) > Math.abs(vdot(along, b.u)) + 1e-9 ? { upright: true } : {}) }
    }
    const { of } = spread(was, f)
    const far = (p: Pt) => Math.hypot(p.x - h.p.x, p.y - h.p.y)
    if (h.at === 'corner') return { ...h, ...onCorner(now, g, f.loop.reduce((x, y) => (far(of(was.verts[y])) < far(of(was.verts[x])) - 1e-9 ? y : x))) }
    const mid = (k: EdgeKey) => far(of(vlerp(...ordered(was, k, of), 0.5)))
    const k = f.loop.map((v, i) => edgeKey(v, f.loop[(i + 1) % f.loop.length])).reduce((x, y) => (mid(y) < mid(x) - 1e-9 ? y : x))
    const first = was.verts[edgeEnds(k)[0]]
    return { ...h, ...onEdge(now, g, k, vdist(first, ordered(was, k, of)[0]) < 1e-9 ? h.t : 1 - h.t) }
  })
  return { ...now, hardware }
}

/** The parts to buy, alike ones counted together. */
export function hardwareList(m: Mesh): { name: string; detail: string; count: number }[] {
  const out = new Map<string, { name: string; detail: string; count: number }>()
  for (const h of m.hardware ?? []) {
    const spots = spotsOf(m, h), n = spots?.length ?? 0
    if (!spots || !n) continue
    const detail = hardwareDetail({ ...h, length: Math.max(h.kind === 'chain' ? spots[0].to ?? 0 : 0, h.length) }), key = `${h.kind} ${detail}`
    const had = out.get(key)?.count ?? 0
    out.set(key, { name: had + n > 1 ? HARDWARE[h.kind].many : HARDWARE[h.kind].name, detail, count: had + n })
  }
  return [...out.values()]
}
