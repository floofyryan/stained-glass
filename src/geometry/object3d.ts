/**
 * 3D glass objects (boxes, lanterns, lampshades, pyramids, terrariums). An object
 * is designed flat, as its unfolded net: every face laid out in one panel, with
 * fold lines where faces meet. Fold lines are lead seams, so pieces never span two
 * faces and the rest of the app (pieces, glass, checks, sheets, print) works as is.
 */
import type { LeadLine, Object3D, ObjectFace, ObjectParams, PanelShape, Pt, V3 } from '../model/types'
import { pointInPolygon, polygonsOverlap } from './polygon'
import { applyAffine, clipLinesToPanel, dedupeLines, symmetricCopies, type Affine, type Symmetry } from './shapes'
import type { Panel } from './outline'
import { flattenLine } from './bezier'

type IdFn = () => string

export const OBJECT_LABELS: Record<ObjectParams['kind'], string> = {
  box: 'Box',
  lantern: 'Lantern',
  lampshade: 'Lampshade',
  pyramid: 'Pyramid',
  terrarium: 'Terrarium',
}

export function defaultParams(kind: ObjectParams['kind']): ObjectParams {
  switch (kind) {
    case 'box':
      return { kind, width: 6, depth: 4, height: 3, sides: 4, topWidth: 0, roofHeight: 0, top: true, bottom: true }
    case 'lantern':
      return { kind, width: 3, depth: 0, height: 8, sides: 6, topWidth: 0, roofHeight: 0, top: false, bottom: true }
    case 'lampshade':
      return { kind, width: 6, depth: 0, height: 6, sides: 6, topWidth: 2.5, roofHeight: 0, top: false, bottom: false }
    case 'pyramid':
      return { kind, width: 5, depth: 0, height: 5, sides: 4, topWidth: 0, roofHeight: 0, top: false, bottom: true }
    case 'terrarium':
      return { kind, width: 4, depth: 0, height: 5, sides: 6, topWidth: 0, roofHeight: 3, top: false, bottom: true }
  }
}

// ---------------------------------------------------------------------------
// 3D vector helpers

const v = (x: number, y: number, z: number): V3 => [x, y, z]
const vsub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const vadd = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const vscale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const vdot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const vcross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const vlen = (a: V3) => Math.hypot(a[0], a[1], a[2])
const vnorm = (a: V3): V3 => vscale(a, 1 / (vlen(a) || 1))
const vcentroid = (ps: V3[]) => vscale(ps.reduce(vadd, v(0, 0, 0)), 1 / ps.length)

/** Newell normal of a planar polygon (follows its winding). */
export function faceNormal(ps: V3[]): V3 {
  let n = v(0, 0, 0)
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i]
    const b = ps[(i + 1) % ps.length]
    n = vadd(n, v((a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])))
  }
  return vnorm(n)
}

// ---------------------------------------------------------------------------
// solids: faces in 3D (y up) plus the tree they unfold along

type Solid = { faces: { name: string; xyz: V3[] }[]; parent: number[] }

/** A ring of n points round the y axis at height y; the first side faces the viewer (+z). */
function ring(n: number, sideWidth: number, y: number): V3[] {
  const R = sideWidth / (2 * Math.sin(Math.PI / n))
  const off = Math.PI / 2 + Math.PI / n
  return Array.from({ length: n }, (_, k) => {
    const a = off - (2 * Math.PI * k) / n
    return v(R * Math.cos(a), y, R * Math.sin(a))
  })
}

/** Unfold a strip of side faces outward from the middle one, so a long strip curls half as far. */
function stripParents(first: number, n: number, parent: number[]) {
  const mid = Math.floor(n / 2)
  for (let k = 0; k < n; k++) parent[first + k] = k === mid ? -1 : k < mid ? first + k + 1 : first + k - 1
  return first + mid
}

function solidFor(p: ObjectParams): Solid {
  const faces: Solid['faces'] = []
  const parent: number[] = []
  const add = (name: string, xyz: V3[], par: number) => {
    faces.push({ name, xyz })
    parent.push(par)
    return faces.length - 1
  }
  const n = Math.max(3, Math.min(12, Math.round(p.sides)))
  switch (p.kind) {
    case 'box': {
      const b = [v(0, 0, p.depth), v(p.width, 0, p.depth), v(p.width, 0, 0), v(0, 0, 0)]
      const t = b.map((q) => vadd(q, v(0, p.height, 0)))
      const names = ['Front', 'Right', 'Back', 'Left']
      const bottom = add('Bottom', [...b], -1)
      const sides = names.map((nm, i) => add(nm, [b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i]], bottom))
      if (p.top) add('Lid', [...t], sides[0])
      if (!p.bottom) faces[bottom].name = 'Bottom (open)'
      break
    }
    case 'lantern':
    case 'lampshade': {
      const bw = p.width
      const tw = p.kind === 'lantern' ? p.width : Math.max(0.25, p.topWidth)
      const B = ring(n, bw, 0)
      const T = ring(n, tw, p.height)
      const first = faces.length
      for (let k = 0; k < n; k++) add(`Side ${k + 1}`, [B[k], B[(k + 1) % n], T[(k + 1) % n], T[k]], -1)
      const root = stripParents(first, n, parent)
      if (p.bottom) add('Bottom', [...B], root)
      if (p.top) add('Top', [...T], root)
      break
    }
    case 'pyramid': {
      const B = ring(n, p.width, 0)
      const apex = v(0, p.height, 0)
      if (p.bottom) {
        const base = add('Base', [...B], -1)
        for (let k = 0; k < n; k++) add(`Side ${k + 1}`, [B[k], B[(k + 1) % n], apex], base)
      } else {
        const first = faces.length
        for (let k = 0; k < n; k++) add(`Side ${k + 1}`, [B[k], B[(k + 1) % n], apex], -1)
        stripParents(first, n, parent)
      }
      break
    }
    case 'terrarium': {
      const B = ring(n, p.width, 0)
      const T = ring(n, p.width, p.height)
      const apex = v(0, p.height + p.roofHeight, 0)
      const base = p.bottom ? add('Base', [...B], -1) : -1
      const sides: number[] = []
      for (let k = 0; k < n; k++) sides.push(add(`Side ${k + 1}`, [B[k], B[(k + 1) % n], T[(k + 1) % n], T[k]], base))
      if (!p.bottom) stripParents(sides[0], n, parent)
      for (let k = 0; k < n; k++) add(`Roof ${k + 1}`, [T[k], T[(k + 1) % n], apex], sides[k])
      break
    }
  }
  // wind every face anticlockwise seen from outside, keeping its first corner
  const c = vcentroid(faces.flatMap((f) => f.xyz))
  for (const f of faces) {
    if (vdot(faceNormal(f.xyz), vsub(vcentroid(f.xyz), c)) < 0) f.xyz = [f.xyz[0], ...f.xyz.slice(1).reverse()]
  }
  return { faces, parent }
}

// ---------------------------------------------------------------------------
// unfolding

const P = (x: number, y: number): Pt => ({ x, y })

/** Lay the faces flat: the root in its own plane, every child turned out about the edge it shares with its parent. */
function unfold(s: Solid): Pt[][] {
  const net: (Pt[] | null)[] = s.faces.map(() => null)
  const key = (a: V3) => a.map((x) => x.toFixed(6)).join(',')
  const placeRoot = (i: number) => {
    const ps = s.faces[i].xyz
    const o = ps[0]
    const ex = vnorm(vsub(ps[1], o))
    const n = faceNormal(ps)
    // seen from outside: x along the first edge, y (down the page) away from the face's interior
    const ey = vcross(ex, n)
    net[i] = ps.map((q) => P(vdot(vsub(q, o), ex), vdot(vsub(q, o), ey)))
  }
  const placeChild = (i: number) => {
    const par = s.parent[i]
    const pf = s.faces[par].xyz
    const cf = s.faces[i].xyz
    const pk = pf.map(key)
    const shared = cf.map((q, j) => ({ j, k: pk.indexOf(key(q)) })).filter((x) => x.k >= 0)
    if (shared.length < 2) throw new Error(`Face ${s.faces[i].name} does not touch its parent`)
    const [u, w] = shared
    const U = cf[u.j]
    const W = cf[w.j]
    const pu = net[par]![u.k]
    const pw = net[par]![w.k]
    const e3 = vnorm(vsub(W, U))
    const ex = { x: pw.x - pu.x, y: pw.y - pu.y }
    const el = Math.hypot(ex.x, ex.y)
    const e2 = P(ex.x / el, ex.y / el)
    // the side of the shared edge away from the parent face
    const pc = net[par]!.reduce((a, q) => P(a.x + q.x / pf.length, a.y + q.y / pf.length), P(0, 0))
    let n2 = P(-e2.y, e2.x)
    if ((pc.x - pu.x) * n2.x + (pc.y - pu.y) * n2.y > 0) n2 = P(-n2.x, -n2.y)
    net[i] = cf.map((q) => {
      const d = vsub(q, U)
      const along = vdot(d, e3)
      const h = vlen(vsub(d, vscale(e3, along)))
      return P(pu.x + e2.x * along + n2.x * h, pu.y + e2.y * along + n2.y * h)
    })
  }
  const order: number[] = []
  const visit = (i: number) => {
    order.push(i)
    s.parent.forEach((p, j) => p === i && visit(j))
  }
  s.parent.forEach((p, i) => p === -1 && visit(i))
  for (const i of order) (s.parent[i] === -1 ? placeRoot : placeChild)(i)
  return net as Pt[][]
}

/** Turn the net to its smallest box, then move it to the origin. */
function tidy(net: Pt[][], margin: number): { net: Pt[][]; width: number; height: number } {
  const all = net.flat()
  let best = { a: 0, area: Infinity }
  const angles = new Set<number>([0])
  for (const f of net) for (let i = 0; i < f.length; i++) angles.add(Math.atan2(f[(i + 1) % f.length].y - f[i].y, f[(i + 1) % f.length].x - f[i].x))
  for (const a of angles) {
    const c = Math.cos(-a)
    const s = Math.sin(-a)
    const xs = all.map((q) => q.x * c - q.y * s)
    const ys = all.map((q) => q.x * s + q.y * c)
    const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
    if (area < best.area - 1e-9) best = { a, area }
  }
  const c = Math.cos(-best.a)
  const s = Math.sin(-best.a)
  let turned = net.map((f) => f.map((q) => P(q.x * c - q.y * s, q.x * s + q.y * c)))
  const xs = turned.flat().map((q) => q.x)
  const ys = turned.flat().map((q) => q.y)
  const mx = Math.min(...xs) - margin
  const my = Math.min(...ys) - margin
  const r = (x: number) => Math.round(x * 1e9) / 1e9
  turned = turned.map((f) => f.map((q) => P(r(q.x - mx), r(q.y - my))))
  return { net: turned, width: r(Math.max(...xs) - mx + margin), height: r(Math.max(...ys) - my + margin) }
}

export type BuiltObject = { shape: PanelShape; width: number; height: number; overlaps: boolean }

/** Build an object's panel: the net outline, its fold lines and the 3D faces. */
export function buildObject(p: ObjectParams): BuiltObject {
  const solid = solidFor(p)
  const { net, width, height } = tidy(unfold(solid), 0)
  const faces: ObjectFace[] = solid.faces.map((f, i) => ({ name: f.name, xyz: f.xyz, net: net[i] }))
  // edges used by two faces are folds; the rest make the outline
  const ek = (a: Pt, b: Pt) => {
    const ka = `${a.x.toFixed(5)},${a.y.toFixed(5)}`
    const kb = `${b.x.toFixed(5)},${b.y.toFixed(5)}`
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
  }
  const count = new Map<string, { a: Pt; b: Pt; n: number }>()
  for (const f of net)
    for (let i = 0; i < f.length; i++) {
      const a = f[i]
      const b = f[(i + 1) % f.length]
      const k = ek(a, b)
      const e = count.get(k)
      if (e) e.n++
      else count.set(k, { a, b, n: 1 })
    }
  const folds = [...count.values()].filter((e) => e.n > 1).map((e) => ({ p0: e.a, p1: e.b }))
  const boundary = [...count.values()].filter((e) => e.n === 1)
  // chain the boundary edges into one loop
  const path: { p0: Pt; p1: Pt }[] = []
  const left = [...boundary]
  let cur = left.shift()!
  path.push({ p0: cur.a, p1: cur.b })
  const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
  while (left.length) {
    const end = path[path.length - 1].p1
    const i = left.findIndex((e) => same(e.a, end) || same(e.b, end))
    if (i < 0) break
    cur = left.splice(i, 1)[0]
    path.push(same(cur.a, end) ? { p0: cur.a, p1: cur.b } : { p0: cur.b, p1: cur.a })
  }
  let overlaps = left.length > 0
  const shrink = (f: Pt[]) => {
    const c = f.reduce((a, q) => P(a.x + q.x / f.length, a.y + q.y / f.length), P(0, 0))
    return f.map((q) => P(c.x + (q.x - c.x) * 0.995, c.y + (q.y - c.y) * 0.995))
  }
  for (let i = 0; i < net.length && !overlaps; i++) for (let j = i + 1; j < net.length; j++) if (polygonsOverlap(shrink(net[i]), shrink(net[j]))) overlaps = true
  const object: Object3D = { params: p, faces }
  return { shape: { kind: 'custom', path, folds, object }, width, height, overlaps }
}

// ---------------------------------------------------------------------------
// faces in the net

/** The 2D → 3D map for one face: a net point to where it sits on the object. */
export function faceTo3D(f: ObjectFace): (q: Pt) => V3 {
  const [a, b, c] = f.net
  const [A, B, C] = f.xyz
  const u = P(b.x - a.x, b.y - a.y)
  const w = P(c.x - a.x, c.y - a.y)
  const det = u.x * w.y - u.y * w.x
  return (q) => {
    const dx = q.x - a.x
    const dy = q.y - a.y
    const s = (dx * w.y - dy * w.x) / det
    const t = (u.x * dy - u.y * dx) / det
    return vadd(A, vadd(vscale(vsub(B, A), s), vscale(vsub(C, A), t)))
  }
}

export function faceAt(o: Object3D, q: Pt): number {
  return o.faces.findIndex((f) => pointInPolygon(q, f.net))
}

const sideLengths = (f: Pt[]) => f.map((a, i) => Math.hypot(f[(i + 1) % f.length].x - a.x, f[(i + 1) % f.length].y - a.y))

/** Affine maps that carry face `from` onto each congruent face (same shape, same way round). */
export function matchingFaceMaps(o: Object3D, from: number): { face: number; m: Affine }[] {
  const src = o.faces[from].net
  const ls = sideLengths(src)
  const out: { face: number; m: Affine }[] = []
  o.faces.forEach((f, j) => {
    if (j === from || f.net.length !== src.length) return
    const lt = sideLengths(f.net)
    const n = src.length
    for (let k = 0; k < n; k++) {
      if (!ls.every((l, i) => Math.abs(l - lt[(i + k) % n]) < 1e-4)) continue
      const m = affineFrom3(src[0], src[1], src[2], f.net[k % n], f.net[(k + 1) % n], f.net[(k + 2) % n])
      // must be a turn, not a mirror image, and carry every corner across
      if (m[0] * m[3] - m[1] * m[2] < 0) continue
      if (!src.every((q, i) => dist2(applyAffine(m, q), f.net[(i + k) % n]) < 1e-6)) continue
      out.push({ face: j, m })
      break
    }
  })
  return out
}

const dist2 = (a: Pt, b: Pt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

function affineFrom3(a: Pt, b: Pt, c: Pt, A: Pt, B: Pt, C: Pt): Affine {
  // solve [A B C] = M [a b c] for the 2x3 matrix M
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
  const i00 = (c.y - a.y) / det
  const i01 = -(c.x - a.x) / det
  const i10 = -(b.y - a.y) / det
  const i11 = (b.x - a.x) / det
  const ma = (B.x - A.x) * i00 + (C.x - A.x) * i10
  const mc = (B.x - A.x) * i01 + (C.x - A.x) * i11
  const mb = (B.y - A.y) * i00 + (C.y - A.y) * i10
  const md = (B.y - A.y) * i01 + (C.y - A.y) * i11
  return [ma, mb, mc, md, A.x - ma * a.x - mc * a.y, A.y - mb * a.x - md * a.y]
}

function facePanel(f: ObjectFace, id: IdFn): Panel {
  const lines: LeadLine[] = f.net.map((q, i) => ({ id: id(), p0: q, p1: f.net[(i + 1) % f.net.length] }))
  return { width: 0, height: 0, shape: { kind: 'rect' }, rect: false, lines, poly: f.net, folds: [] }
}

const mapLine = (l: LeadLine, m: Affine, id: string): LeadLine => ({
  id,
  p0: applyAffine(m, l.p0),
  p1: applyAffine(m, l.p1),
  ...(l.c1 ? { c1: applyAffine(m, l.c1), c2: applyAffine(m, l.c2!) } : {}),
})

/** Lines repeated on every face matching the one each line is drawn on. */
export function faceCopies(lines: LeadLine[], o: Object3D, existing: LeadLine[], id: IdFn): LeadLine[] {
  const out: LeadLine[] = []
  for (const l of lines) {
    const mid = flattenLine(l, 0.01)
    const at = mid[Math.floor(mid.length / 2)]
    const q = mid.length === 2 ? P((l.p0.x + l.p1.x) / 2, (l.p0.y + l.p1.y) / 2) : at
    const from = faceAt(o, q)
    if (from < 0) continue
    for (const { face, m } of matchingFaceMaps(o, from)) out.push(...clipLinesToPanel([mapLine(l, m, id())], facePanel(o.faces[face], id), 'inside', id))
  }
  return dedupeLines(out, [...existing, ...lines])
}

/** The copies symmetry adds: matching faces for 'faces' on a 3D object, otherwise the usual mirror/radial copies. */
export function repeatCopies(lines: LeadLine[], s: Symmetry, panel: Panel, existing: LeadLine[], id: IdFn): LeadLine[] {
  if (s.mode === 'off') return []
  if (s.mode === 'faces') return panel.shape.object ? faceCopies(lines, panel.shape.object, existing, id) : []
  return symmetricCopies(lines, s, panel.width, panel.height, existing, id, panel)
}

/** Where a net point lands on each matching face (itself first). */
export function facePoints(o: Object3D, q: Pt): Pt[] {
  const from = faceAt(o, q)
  if (from < 0) return [q]
  return [q, ...matchingFaceMaps(o, from).map(({ m }) => applyAffine(m, q))]
}

/** Replace every matching face's design with face `from`'s (lines and glass). */
export function copyFaceDesign<A extends { seed: Pt; id: string }>(lines: LeadLine[], assignments: A[], o: Object3D, from: number, id: IdFn): { lines: LeadLine[]; assignments: A[] } {
  const targets = matchingFaceMaps(o, from)
  const inFace = (i: number, q: Pt) => pointInPolygon(q, o.faces[i].net)
  const lineFace = (l: LeadLine) => faceAt(o, P((l.p0.x + l.p1.x) / 2 + (l.c1 ? (l.c1.x + l.c2!.x - l.p0.x - l.p1.x) * 0.375 : 0), (l.p0.y + l.p1.y) / 2 + (l.c1 ? (l.c1.y + l.c2!.y - l.p0.y - l.p1.y) * 0.375 : 0)))
  const targetSet = new Set(targets.map((t) => t.face))
  const keep = lines.filter((l) => !targetSet.has(lineFace(l)))
  const src = lines.filter((l) => lineFace(l) === from)
  const added: LeadLine[] = []
  for (const { face, m } of targets) added.push(...clipLinesToPanel(src.map((l) => mapLine(l, m, id())), facePanel(o.faces[face], id), 'inside', id))
  const keptSeeds = assignments.filter((a) => !targets.some((t) => inFace(t.face, a.seed)))
  const newSeeds = assignments.filter((a) => inFace(from, a.seed)).flatMap((a) => targets.map(({ m }) => ({ ...a, id: `as_${id()}`, seed: applyAffine(m, a.seed) })))
  return { lines: [...keep, ...dedupeLines(added, keep)], assignments: [...keptSeeds, ...newSeeds] }
}

/**
 * Carry a design from one version of an object to a resized one: each face's
 * lines and glass are stretched onto the face of the same name, if it has the
 * same number of corners, and clipped to it. Other faces start empty.
 */
export function carryFaceDesign<P extends { lines: LeadLine[]; assignments: { seed: Pt }[] }>(from: P, to: P, old: Object3D, nu: Object3D, id: IdFn = () => Math.random().toString(36).slice(2)): P {
  const mid = (l: LeadLine) => P((l.p0.x + l.p1.x) / 2 + (l.c1 ? (l.c1.x + l.c2!.x - l.p0.x - l.p1.x) * 0.375 : 0), (l.p0.y + l.p1.y) / 2 + (l.c1 ? (l.c1.y + l.c2!.y - l.p0.y - l.p1.y) * 0.375 : 0))
  const lines: LeadLine[] = []
  const assignments: P['assignments'] = []
  old.faces.forEach((f, i) => {
    const g = nu.faces.find((x) => x.name === f.name && x.net.length === f.net.length)
    if (!g) return
    const m = affineFrom3(f.net[0], f.net[1], f.net[2], g.net[0], g.net[1], g.net[2])
    const mine = from.lines.filter((l) => faceAt(old, mid(l)) === i)
    if (mine.length) lines.push(...clipLinesToPanel(mine.map((l) => mapLine(l, m, id())), facePanel(g, id), 'inside', id))
    for (const a of from.assignments) {
      if (!pointInPolygon(a.seed, f.net)) continue
      const s = applyAffine(m, a.seed)
      if (pointInPolygon(s, g.net)) assignments.push({ ...a, seed: s })
    }
  })
  return { ...to, lines: dedupeLines(lines, []), assignments }
}

/**
 * Maps from one version of an object's net to a resized one, face by face (by
 * name): a point or a line is carried by its face's mapping. Null when it isn't
 * on a face that still exists.
 */
export function faceRemap(old: Object3D, nu: Object3D) {
  const maps = old.faces.map((f) => {
    const g = nu.faces.find((x) => x.name === f.name && x.net.length === f.net.length)
    return g ? affineFrom3(f.net[0], f.net[1], f.net[2], g.net[0], g.net[1], g.net[2]) : null
  })
  // a point on a fold belongs to either face; nearest face centre decides when no face contains it
  const faceOf = (q: Pt) => {
    const i = faceAt(old, q)
    if (i >= 0) return i
    let best = -1
    let bd = 1e-3
    old.faces.forEach((f, k) => {
      for (let j = 0; j < f.net.length; j++) {
        const a = f.net[j]
        const b = f.net[(j + 1) % f.net.length]
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1)))
        const d = Math.hypot(a.x + t * (b.x - a.x) - q.x, a.y + t * (b.y - a.y) - q.y)
        if (d < bd) {
          bd = d
          best = k
        }
      }
    })
    return best
  }
  const point = (q: Pt): Pt | null => {
    const i = faceOf(q)
    return i >= 0 && maps[i] ? applyAffine(maps[i]!, q) : null
  }
  const line = (l: LeadLine): LeadLine | null => {
    const mid = P((l.p0.x + l.p1.x) / 2 + (l.c1 ? (l.c1.x + l.c2!.x - l.p0.x - l.p1.x) * 0.375 : 0), (l.p0.y + l.p1.y) / 2 + (l.c1 ? (l.c1.y + l.c2!.y - l.p0.y - l.p1.y) * 0.375 : 0))
    const i = faceOf(mid)
    return i >= 0 && maps[i] ? mapLine(l, maps[i]!, l.id) : null
  }
  return { point, line }
}
