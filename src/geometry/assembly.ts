/**
 * Putting a 3D object together: which face edges meet, at what angle, which of
 * them are cut apart in the flat layout (and need matching letters), and how
 * the layout folds up (for the animation in the 3D view).
 */
import type { Object3D, Pt, V3 } from '../model/types'
import { doorsOf } from '../hardware/hardware'
import { faceNormal } from './object3d'
import { pointInPolygon } from './polygon'

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V3): V3 => mul(a, 1 / (len(a) || 1))

/**
 * One edge of the object.
 * - fold: the two faces touch in the flat layout too
 * - seam: they meet on the object but are apart in the layout; `label` pairs them up
 * - rim: an open edge (no top, say)
 * `angle` is the angle between the two panels measured inside the object, in degrees
 * (90 for a box corner, more than 180 where a corner turns inwards).
 */
export type Joint = { kind: 'fold' | 'seam' | 'rim'; a: number; ai: number; b: number | null; bi: number | null; length: number; angle: number | null; label?: string; /** round a lid or door: hinged or left free, not soldered */ opens?: boolean }

const key3 = (p: V3) => p.map((x) => (Math.round(x * 1e4) / 1e4 || 0).toFixed(4)).join(',')
const samePt = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < 1e-5 && Math.abs(p.y - q.y) < 1e-5

/** Spreadsheet-style letters: A…Z, AA, AB, … */
export function seamLetter(i: number): string {
  let s = ''
  i++
  while (i > 0) {
    const r = (i - 1) % 26
    s = String.fromCharCode(65 + r) + s
    i = Math.floor((i - 1) / 26)
  }
  return s
}

const cache = new WeakMap<Object3D, Joint[]>()

/** Every edge of the object, each once. Seams are lettered in face order. */
export function objectJoints(o: Object3D): Joint[] {
  const hit = cache.get(o)
  if (hit) return hit
  const ends = new Map<string, { f: number; i: number }[]>()
  o.faces.forEach((f, fi) =>
    f.xyz.forEach((p, i) => {
      const q = f.xyz[(i + 1) % f.xyz.length]
      const ka = key3(p)
      const kb = key3(q)
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      const l = ends.get(k)
      if (l) l.push({ f: fi, i })
      else ends.set(k, [{ f: fi, i }])
    }),
  )
  const normals = o.faces.map((f) => faceNormal(f.xyz))
  const out: Joint[] = []
  for (const list of ends.values()) {
    const { f: a, i: ai } = list[0]
    const fa = o.faces[a]
    const A = fa.xyz[ai]
    const B = fa.xyz[(ai + 1) % fa.xyz.length]
    const length = len(sub(B, A))
    if (list.length < 2) {
      out.push({ kind: 'rim', a, ai, b: null, bi: null, length, angle: null })
      continue
    }
    const { f: b, i: bi } = list[1]
    const fb = o.faces[b]
    // in the layout: the same two points, the other way round
    const pa = fa.net[ai], pa1 = fa.net[(ai + 1) % fa.net.length]
    const pb = fb.net[bi], pb1 = fb.net[(bi + 1) % fb.net.length]
    const fold = (samePt(pa, pb1) && samePt(pa1, pb)) || (samePt(pa, pb) && samePt(pa1, pb1))
    const between = (Math.acos(Math.max(-1, Math.min(1, dot(normals[a], normals[b])))) * 180) / Math.PI
    // convex where face b turns away behind face a, just beside the edge (n × edge points into a face)
    const eb = sub(fb.xyz[(bi + 1) % fb.xyz.length], fb.xyz[bi])
    const convex = dot(normals[a], cross(normals[b], eb)) < 1e-9
    const angle = Math.round((convex ? 180 - between : 180 + between) * 10) / 10
    out.push({ kind: fold ? 'fold' : 'seam', a, ai, b, bi, length, angle })
  }
  out.sort((x, y) => x.a - y.a || x.ai - y.ai)
  const mesh = o.params.mesh
  const doors = new Set(mesh?.hardware?.length ? doorsOf(mesh).map((d) => d.face) : [])
  if (doors.size) for (const j of out) if (j.b !== null && [j.a, j.b].some((i) => doors.has(o.faces[i].id ?? ''))) j.opens = true
  let n = 0
  for (const j of out) if (j.kind === 'seam') j.label = seamLetter(n++)
  cache.set(o, out)
  return out
}

/** Where a seam's letter goes on one face: the middle of its edge, nudged into the face. */
/** A seam's letter: its place, and the edge it belongs to with the face it's on. */
export type SeamTag = { label: string; at: Pt; face: number; edge: [Pt, Pt]; net: Pt[] }
export function seamTags(o: Object3D, inset: number): SeamTag[] {
  const tags: SeamTag[] = []
  for (const j of objectJoints(o)) {
    if (j.kind !== 'seam') continue
    for (const [f, i] of [
      [j.a, j.ai],
      [j.b!, j.bi!],
    ]) {
      const net = o.faces[f].net
      const p = net[i]
      const q = net[(i + 1) % net.length]
      const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
      const c = net.reduce((s, v) => ({ x: s.x + v.x / net.length, y: s.y + v.y / net.length }), { x: 0, y: 0 })
      const d = Math.hypot(c.x - m.x, c.y - m.y) || 1
      const k = Math.min(inset, d * 0.45) / d
      tags.push({ label: j.label!, at: { x: m.x + (c.x - m.x) * k, y: m.y + (c.y - m.y) * k }, face: f, edge: [p, q], net })
    }
  }
  return tags
}

/** A box on the drawing, by its middle, that a letter should keep clear of. */
export type LabelBox = { x: number; y: number; w: number; h: number; /** how much covering it matters */ weight?: number }

/**
 * Letters moved clear of the piece numbers and each other: along their own
 * edge, and smaller if the piece is too small for that. `w` and `h` are a
 * letter's full size.
 */
export function placeTags<T extends SeamTag>(tags: T[], avoid: LabelBox[], w: (t: T) => number, h: number): (T & { scale: number })[] {
  const taken = [...avoid]
  const cover = (x: number, y: number, tw: number, th: number) =>
    taken.reduce((s, b) => s + Math.max(0, Math.min(x + tw / 2, b.x + b.w / 2) - Math.max(x - tw / 2, b.x - b.w / 2)) * Math.max(0, Math.min(y + th / 2, b.y + b.h / 2) - Math.max(y - th / 2, b.y - b.h / 2)) * (b.weight ?? 1), 0)
  return tags.map((t) => {
    const [p, q] = t.edge
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1
    const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L }
    // square into the face, whichever way round it runs
    const into = (t.at.x - mid.x) * -u.y + (t.at.y - mid.y) * u.x < 0 ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x }
    let best = { at: t.at, scale: 1, cost: cover(t.at.x, t.at.y, w(t), h) }
    for (const scale of [1, 0.8, 0.62]) {
      if (best.cost < 1e-9) break
      const tw = w(t) * scale, th = h * scale
      const deep = (Math.abs(into.x) * tw + Math.abs(into.y) * th) / 2, wide = (Math.abs(u.x) * tw + Math.abs(u.y) * th) / 2
      for (const d of [deep * 1.35, deep * 1.8])
        for (const k of [0, 0.12, -0.12, 0.24, -0.24, 0.34, -0.34, 0.42, -0.42]) {
          if (Math.abs(k) * L > L / 2 - wide) continue
          const at = { x: mid.x + u.x * k * L + into.x * d, y: mid.y + u.y * k * L + into.y * d }
          if (!pointInPolygon(at, t.net)) continue
          const cost = cover(at.x, at.y, tw, th)
          if (cost < best.cost - 1e-9) best = { at, scale, cost }
        }
    }
    taken.push({ ...best.at, w: w(t) * best.scale, h: h * best.scale, weight: 5 })
    return { ...t, at: best.at, scale: best.scale }
  })
}

export type AngleGroup = { angle: number; count: number; length: number }

/** The joints grouped by angle, most common first: what to set a jig to. */
export function angleGroups(o: Object3D): AngleGroup[] {
  const m = new Map<number, AngleGroup>()
  for (const j of objectJoints(o)) {
    if (j.angle === null || j.opens) continue
    const g = m.get(j.angle)
    if (g) {
      g.count++
      g.length += j.length
    } else m.set(j.angle, { angle: j.angle, count: 1, length: j.length })
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.angle - b.angle)
}

/** Totals for the bill of materials: solder seam length (inside joints) and open rim length. */
export function jointTotals(o: Object3D) {
  const js = objectJoints(o).filter((j) => !j.opens)
  const sum = (k: Joint['kind']) => js.filter((j) => j.kind === k).reduce((t, j) => t + j.length, 0)
  return { joints: js.filter((j) => j.kind !== 'rim').length, jointLength: sum('fold') + sum('seam'), seams: js.filter((j) => j.kind === 'seam').length, rim: sum('rim') }
}

// ---------------------------------------------------------------------------
// folding up

type M = { r: number[]; t: V3 } // 3×3 rotation (row major) and a shift

const apply = (m: M, p: V3): V3 => [m.r[0] * p[0] + m.r[1] * p[1] + m.r[2] * p[2] + m.t[0], m.r[3] * p[0] + m.r[4] * p[1] + m.r[5] * p[2] + m.t[1], m.r[6] * p[0] + m.r[7] * p[1] + m.r[8] * p[2] + m.t[2]]
const ID: M = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }
function compose(a: M, b: M): M {
  // a ∘ b
  const r: number[] = []
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a.r[i * 3] * b.r[j] + a.r[i * 3 + 1] * b.r[3 + j] + a.r[i * 3 + 2] * b.r[6 + j])
  return { r, t: apply(a, b.t) }
}
/** turn by `ang` about the line through `p` along unit `u` */
function turn(p: V3, u: V3, ang: number): M {
  const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c
  const [x, y, z] = u
  const r = [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k]
  const m = { r, t: [0, 0, 0] as V3 }
  return { r, t: sub(p, apply(m, p)) }
}

type Hinge = { face: number; parent: number; p: V3; u: V3; angle: number }
const hingeCache = new WeakMap<Object3D, Hinge[]>()

/** The folds as a tree: each part hangs from its biggest face. Parents come before children. */
function hinges(o: Object3D): Hinge[] {
  const hit = hingeCache.get(o)
  if (hit) return hit
  const nb: { to: number; j: Joint }[][] = o.faces.map(() => [])
  for (const j of objectJoints(o))
    if (j.kind === 'fold') {
      nb[j.a].push({ to: j.b!, j })
      nb[j.b!].push({ to: j.a, j })
    }
  const area = (i: number) => {
    const n = o.faces[i].net
    let s = 0
    for (let k = 0; k < n.length; k++) s += n[k].x * n[(k + 1) % n.length].y - n[(k + 1) % n.length].x * n[k].y
    return Math.abs(s)
  }
  const seen = new Set<number>()
  const out: Hinge[] = []
  const order = o.faces.map((_, i) => i).sort((x, y) => area(y) - area(x))
  for (const root of order) {
    if (seen.has(root)) continue
    seen.add(root)
    const queue = [root]
    while (queue.length) {
      const f = queue.shift()!
      for (const { to, j } of nb[f]) {
        if (seen.has(to)) continue
        seen.add(to)
        queue.push(to)
        const A = o.faces[j.a].xyz[j.ai]
        const B = o.faces[j.a].xyz[(j.ai + 1) % o.faces[j.a].xyz.length]
        const u = unit(sub(B, A))
        // the turn that lays the child flat beside its parent: its normal onto the parent's
        const nc = faceNormal(o.faces[to].xyz)
        const np = faceNormal(o.faces[f].xyz)
        const angle = Math.atan2(dot(u, cross(nc, np)), dot(nc, np))
        out.push({ face: to, parent: f, p: A, u, angle })
      }
    }
  }
  hingeCache.set(o, out)
  return out
}

/**
 * The faces' corners with the object part way folded: 1 = folded up as built,
 * 0 = every part lying flat in the plane of its biggest face.
 */
export function foldedFaces(o: Object3D, t: number): V3[][] {
  if (t >= 1) return o.faces.map((f) => f.xyz)
  const pose: M[] = o.faces.map(() => ID)
  for (const h of hinges(o)) pose[h.face] = compose(pose[h.parent], turn(h.p, h.u, (1 - t) * h.angle))
  return o.faces.map((f, i) => f.xyz.map((p) => apply(pose[i], p)))
}
