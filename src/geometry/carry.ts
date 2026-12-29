/**
 * Carrying a design from one version of a 3D object to the next. Lead lines
 * and glass are kept in the flat pattern, which is laid out afresh whenever the
 * shape changes, so each face's design is moved through where it sits on the
 * object:
 *
 * - a face that only moved or turned takes its design along;
 * - otherwise a design stays where it is in space, on whatever face (or faces)
 *   now cover that spot: cut faces share it out, joined faces pool it, and a
 *   face pulled longer isn't distorted. Lead that ran to an edge which has moved
 *   away is run on to the new edge;
 * - `stretch` (new sizes for the same shape) fits the design to the new face.
 */
import type { LeadLine, Object3D, ObjectFace, PaintStroke, Pt, V3 } from '../model/types'
import { affineFrom3, basisIdx, faceNormal, faceTo3D } from './object3d'
import { closestOnPoly, pointInPolygon, polygonsOverlap } from './polygon'
import { applyAffine, clipLinesToPanel, dedupeLines, multiply, type Affine } from './shapes'
import type { Panel } from './outline'

type IdFn = () => string
export type CarryMode = 'stay' | 'stretch'
type Target = { face: number; m: Affine; /** the design keeps its place in space */ still: boolean }

const P = (x: number, y: number): Pt => ({ x, y })
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const sameFace = (a: ObjectFace, b: ObjectFace) => (a.id && b.id ? a.id === b.id : a.name === b.name)

/** Any 3D point dropped square onto a face, as a net point. */
function dropOn(f: ObjectFace): (p: V3) => Pt {
  const [i, j, k] = basisIdx(f.net)
  const A = f.xyz[i], u = sub(f.xyz[j], A), w = sub(f.xyz[k], A)
  const uu = dot(u, u), uw = dot(u, w), ww = dot(w, w)
  const det = uu * ww - uw * uw || 1e-12
  const a = f.net[i], b = f.net[j], c = f.net[k]
  return (p) => {
    const d = sub(p, A)
    const du = dot(d, u), dw = dot(d, w)
    const s = (du * ww - dw * uw) / det, t = (dw * uu - du * uw) / det
    return P(a.x + (b.x - a.x) * s + (c.x - a.x) * t, a.y + (b.y - a.y) * s + (c.y - a.y) * t)
  }
}

const shrink = (f: Pt[]) => {
  const c = f.reduce((a, q) => P(a.x + q.x / f.length, a.y + q.y / f.length), P(0, 0))
  return f.map((q) => P(c.x + (q.x - c.x) * 0.999, c.y + (q.y - c.y) * 0.999))
}

const dists = (f: ObjectFace) => {
  const out: number[] = []
  for (let i = 0; i < f.net.length; i++) for (let j = i + 1; j < f.net.length; j++) out.push(Math.hypot(f.net[i].x - f.net[j].x, f.net[i].y - f.net[j].y))
  return out
}
const congruent = (f: ObjectFace, g: ObjectFace) => {
  if (f.net.length !== g.net.length) return false
  const a = dists(f), b = dists(g)
  return a.every((x, i) => Math.abs(x - b[i]) < 1e-4)
}

const fit = (f: ObjectFace, g: ObjectFace): Affine => {
  const [i, j, k] = basisIdx(f.net)
  return affineFrom3(f.net[i], f.net[j], f.net[k], g.net[i], g.net[j], g.net[k])
}

/** For each old face, where its design goes. */
export function faceTargets(old: Object3D, nu: Object3D, mode: CarryMode): Target[][] {
  const plane = (f: ObjectFace) => {
    const n = faceNormal(f.xyz)
    return { n, d: dot(n, f.xyz[0]) }
  }
  const np = nu.faces.map(plane)
  const still = (f: ObjectFace, g: ObjectFace): Affine => {
    const [i, j, k] = basisIdx(f.net)
    const to = dropOn(g)
    return affineFrom3(f.net[i], f.net[j], f.net[k], to(f.xyz[i]), to(f.xyz[j]), to(f.xyz[k]))
  }
  return old.faces.map((f) => {
    const gi = nu.faces.findIndex((g) => sameFace(f, g))
    const g = gi >= 0 ? nu.faces[gi] : null
    if (g && (congruent(f, g) || (mode === 'stretch' && f.net.length === g.net.length))) return [{ face: gi, m: fit(f, g), still: false }]
    const p = plane(f)
    const out: Target[] = []
    nu.faces.forEach((h, j) => {
      if (Math.abs(dot(p.n, np[j].n)) < 1 - 1e-7 || dot(p.n, np[j].n) < 0) return
      if (Math.abs(dot(p.n, h.xyz[0]) - p.d) > 1e-3) return
      const m = still(f, h)
      if (polygonsOverlap(shrink(f.net.map((q) => applyAffine(m, q))), shrink(h.net))) out.push({ face: j, m, still: true })
    })
    if (out.length) return out
    if (!g) return []
    if (f.net.length === g.net.length) return [{ face: gi, m: fit(f, g), still: false }]
    // the face moved and also gained or lost corners: slide the design straight across
    return dot(p.n, np[gi].n) > 1 - 1e-6 ? [{ face: gi, m: still(f, g), still: true }] : []
  })
}

const facePanel = (f: ObjectFace, id: IdFn): Panel => ({
  width: 0,
  height: 0,
  shape: { kind: 'rect' },
  rect: false,
  lines: f.net.map((q, i) => ({ id: id(), p0: q, p1: f.net[(i + 1) % f.net.length] })),
  poly: f.net,
  polys: [f.net],
  folds: [],
})

const mapLine = (l: LeadLine, m: Affine, id: string): LeadLine => ({ id, p0: applyAffine(m, l.p0), p1: applyAffine(m, l.p1), ...(l.c1 ? { c1: applyAffine(m, l.c1), c2: applyAffine(m, l.c2!) } : {}) })
const midOf = (l: LeadLine) => P((l.p0.x + l.p1.x) / 2 + (l.c1 ? (l.c1.x + l.c2!.x - l.p0.x - l.p1.x) * 0.375 : 0), (l.p0.y + l.p1.y) / 2 + (l.c1 ? (l.c1.y + l.c2!.y - l.p0.y - l.p1.y) * 0.375 : 0))

/** The face a net point is on; one on a fold goes to a face it touches. */
function faceNear(o: Object3D, q: Pt): number {
  const i = o.faces.findIndex((f) => pointInPolygon(q, f.net))
  if (i >= 0) return i
  let best = -1
  let bd = 1e-3
  o.faces.forEach((f, k) => {
    const d = closestOnPoly(q, f.net).d
    if (d < bd) (bd = d), (best = k)
  })
  return best
}

/** Maps for lines and points of one version of an object onto the next. */
export function designMap(old: Object3D, nu: Object3D, mode: CarryMode, id: IdFn) {
  const targets = faceTargets(old, nu, mode)
  // the old faces' ground on each new face, to tell an edge that moved away from one that was taken out
  const ground: Pt[][][] = nu.faces.map(() => [])
  targets.forEach((ts, i) => ts.forEach((t) => t.still && ground[t.face].push(old.faces[i].net.map((q) => applyAffine(t.m, q)))))
  const panels = nu.faces.map((f) => facePanel(f, id))

  /** Run a line's end on to the face's edge, if the edge it ended on has moved away. */
  const runOn = (l: LeadLine, from: LeadLine, oldFace: Pt[], face: number): LeadLine => {
    const net = nu.faces[face].net
    const end = (e: 'p0' | 'p1'): Pt | null => {
      if (closestOnPoly(from[e], oldFace).d > 2e-3) return null
      const q = l[e]
      if (!pointInPolygon(q, net) || closestOnPoly(q, net).d < 2e-3) return null
      const back = l.c1 ? (e === 'p0' ? l.c1 : l.c2!) : e === 'p0' ? l.p1 : l.p0
      const len = Math.hypot(q.x - back.x, q.y - back.y)
      if (len < 1e-6) return null
      const u = P((q.x - back.x) / len, (q.y - back.y) / len)
      const just = P(q.x + u.x * 0.01, q.y + u.y * 0.01)
      if (ground[face].some((g) => pointInPolygon(just, g))) return null
      let t = Infinity
      for (let i = 0; i < net.length; i++) {
        const a = net[i], b = net[(i + 1) % net.length]
        const ex = b.x - a.x, ey = b.y - a.y
        const den = u.x * ey - u.y * ex
        if (Math.abs(den) < 1e-12) continue
        const s = ((a.x - q.x) * u.y - (a.y - q.y) * u.x) / den
        const at = ((a.x - q.x) * ey - (a.y - q.y) * ex) / den
        if (s > -1e-9 && s < 1 + 1e-9 && at > 1e-4) t = Math.min(t, at)
      }
      return Number.isFinite(t) ? P(q.x + u.x * t, q.y + u.y * t) : null
    }
    const a = end('p0'), b = end('p1')
    if (!a && !b) return l
    if (!l.c1) return { ...l, p0: a ?? l.p0, p1: b ?? l.p1 }
    return l
  }

  const line = (l: LeadLine): LeadLine[] => {
    const i = faceNear(old, midOf(l))
    if (i < 0) return []
    const out: LeadLine[] = []
    for (const t of targets[i]) {
      let q = mapLine(l, t.m, id())
      if (t.still) q = runOn(q, l, old.faces[i].net, t.face)
      out.push(...clipLinesToPanel([q], panels[t.face], 'inside', id))
    }
    // the first part keeps the line's name, so later steps that change it still find it
    return out.map((q, k) => (k ? q : { ...q, id: l.id }))
  }
  const point = (q: Pt): Pt | null => {
    const i = faceNear(old, q)
    if (i < 0) return null
    for (const t of targets[i]) {
      const s = applyAffine(t.m, q)
      if (pointInPolygon(s, nu.faces[t.face].net)) return s
    }
    return null
  }
  /** a glass colour goes to every face that takes part of its piece's face */
  const points = (q: Pt): Pt[] => {
    const p = point(q)
    return p ? [p] : []
  }
  return { line, point, points, targets }
}

/** Carry a whole design across. */
export function carryDesign<P extends { lines: LeadLine[]; assignments: { seed: Pt }[] }>(from: P, to: P, old: Object3D, nu: Object3D, id: IdFn, mode: CarryMode = 'stay'): P {
  if (!from.lines.length && !from.assignments.length) return { ...to, lines: [], assignments: [] }
  const m = designMap(old, nu, mode, id)
  const lines = dedupeLines(from.lines.flatMap(m.line), [])
  const assignments: P['assignments'] = []
  for (const a of from.assignments) for (const s of m.points(a.seed)) assignments.push({ ...a, seed: s })
  return { ...to, lines, assignments }
}

/** Painted lines, moved with the faces they are on. What lands off the glass is left out. */
export const carryStrokes = (strokes: PaintStroke[], point: (q: Pt) => Pt | null): PaintStroke[] =>
  strokes.flatMap((s) => {
    const pts = s.pts.map(point).filter((q): q is Pt => !!q)
    return pts.length ? [{ ...s, pts }] : []
  })

export { faceTo3D, multiply }
