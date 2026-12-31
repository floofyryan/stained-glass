/**
 * 3D glass objects (boxes, lanterns, lampshades, pyramids, terrariums). An object
 * is designed flat, as its unfolded net: every face laid out in one panel, with
 * fold lines where faces meet. Fold lines are lead seams, so pieces never span two
 * faces and the rest of the app (pieces, glass, checks, sheets, print) works as is.
 */
import type { LeadLine, Object3D, ObjectFace, ObjectParams, PanelShape, Pt, V3 } from '../model/types'
import { convexHull, pointInPolygon, polygonsOverlap } from './polygon'
import { applyAffine, clipLinesToPanel, dedupeLines, symmetricCopies, type Affine, type Symmetry } from './shapes'
import type { Panel } from './outline'
import { flattenLine } from './bezier'
import { cube } from '../mesh/shapes'
import { evalModifiers } from '../mesh/modifiers'
import { edges as meshEdges, faceLabel } from '../mesh/mesh'
import type { Mesh } from '../model/types'

type IdFn = () => string

export const OBJECT_LABELS: Record<ObjectParams['kind'], string> = {
  box: 'Box',
  lantern: 'Lantern',
  lampshade: 'Lampshade',
  pyramid: 'Pyramid',
  terrarium: 'Terrarium',
  custom: 'Custom',
  mesh: 'Model',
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
    case 'mesh':
      return { kind, width: 0, depth: 0, height: 0, sides: 4, topWidth: 0, roofHeight: 0, top: true, bottom: true, mesh: cube(4, 4, 4) }
    case 'custom':
      // a little house: a 5 × 4 footprint, walls, and a pointed roof
      return toCustom({ kind: 'terrarium', width: 0, depth: 0, height: 4, sides: 4, topWidth: 0, roofHeight: 2.5, top: false, bottom: true, footprint: [P(0, 0), P(5, 0), P(5, 4), P(0, 4)] })
  }
}

/** Regular polygon footprint with sides of the given length, flat side at the front. */
export function regularFootprint(n: number, side: number): Pt[] {
  const R = side / (2 * Math.sin(Math.PI / n))
  const off = Math.PI / 2 + Math.PI / n
  const pts = Array.from({ length: n }, (_, k) => {
    const a = off - (2 * Math.PI * k) / n
    return P(R * Math.cos(a), R * Math.sin(a))
  })
  const mx = Math.min(...pts.map((q) => q.x))
  const my = Math.min(...pts.map((q) => q.y))
  return pts.map((q) => P(Math.round((q.x - mx) * 1e6) / 1e6, Math.round((q.y - my) * 1e6) / 1e6))
}

/** Any object as a custom one (footprint + tiers + roof), to start a shape of your own from. */
export function toCustom(p: ObjectParams): ObjectParams {
  if (p.kind === 'custom' || p.kind === 'mesh') return p
  const n = Math.max(3, Math.min(12, Math.round(p.sides)))
  const base = { ...p, kind: 'custom' as const, sides: n, topWidth: 0 }
  switch (p.kind) {
    case 'box':
      return { ...base, footprint: [P(0, 0), P(p.width, 0), P(p.width, p.depth), P(0, p.depth)], tiers: [{ height: p.height, scale: 1 }], roofHeight: 0 }
    case 'lantern':
      return { ...base, footprint: regularFootprint(n, p.width), tiers: [{ height: p.height, scale: 1 }], roofHeight: 0 }
    case 'lampshade':
      return { ...base, footprint: regularFootprint(n, p.width), tiers: [{ height: p.height, scale: Math.max(0.05, p.topWidth / p.width) }], roofHeight: 0 }
    case 'pyramid':
      return { ...base, footprint: regularFootprint(n, p.width), tiers: [], roofHeight: p.height, top: false }
    case 'terrarium':
      return { ...base, footprint: p.footprint ?? regularFootprint(n, p.width), tiers: [{ height: p.height, scale: 1 }], roofHeight: p.roofHeight, top: false }
  }
}

/** What's wrong with a custom shape, or null. */
export function customProblem(p: ObjectParams): string | null {
  const f = p.footprint ?? []
  if (f.length < 3) return 'The footprint needs at least 3 corners.'
  for (let i = 0; i < f.length; i++) {
    const a = f[i]
    const b = f[(i + 1) % f.length]
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.1) return 'Two corners of the footprint are almost on top of each other.'
    for (let j = i + 2; j < f.length; j++) {
      if (i === 0 && j === f.length - 1) continue
      if (segmentsCross(a, b, f[j], f[(j + 1) % f.length])) return 'The footprint crosses itself. Move a corner so its sides don’t cross.'
    }
  }
  const t = p.tiers ?? []
  if (!t.length && !(p.roofHeight > 0)) return 'Add a tier or a roof so the shape has some height.'
  let h = 0
  for (const x of t) {
    if (!(x.height > h + 0.05)) return 'Each tier must be higher than the one below it.'
    if (!(x.scale >= 0.05)) return 'A tier can’t shrink to nothing; use a roof for a point.'
    h = x.height
  }
  return null
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = o(c, d, a)
  const d2 = o(c, d, b)
  const d3 = o(a, b, c)
  const d4 = o(a, b, d)
  return ((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12))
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

/** faces, the tree to unfold them along, and other trees worth trying (custom shapes) */
/** blocked: pairs of faces ("i-j", smaller first) that must never be joined in the layout (seams the user marked). */
type Solid = { faces: { name: string; id?: string; xyz: V3[] }[]; parent: number[]; alts?: number[][]; rows?: number[]; blocked?: Set<string> }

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

/**
 * A custom solid: the footprint at the base, each tier a copy of it scaled about
 * its centre (and optionally turned), and an optional roof point. Between rings
 * that aren't turned against each other every side is a flat trapezoid; between
 * turned rings each side is split into two flat triangles. `parent` gives the
 * preferred face to unfold each face from (the one below it in its column).
 */
function customSolid(p: ObjectParams): Solid {
  const faces: Solid['faces'] = []
  const parent: number[] = []
  const add = (name: string, xyz: V3[], par: number) => {
    faces.push({ name, xyz })
    parent.push(par)
    return faces.length - 1
  }
  let f = p.footprint ?? regularFootprint(6, 3)
  // one winding for every footprint: clockwise in (x, z)
  const area = f.reduce((s, a, i) => s + (a.x * f[(i + 1) % f.length].y - f[(i + 1) % f.length].x * a.y), 0)
  if (area > 0) f = [...f].reverse()
  const n = f.length
  // centre: area centroid, so scaling keeps the shape centred
  let cx = 0
  let cy = 0
  let A = 0
  for (let i = 0; i < n; i++) {
    const a = f[i]
    const b = f[(i + 1) % n]
    const c = a.x * b.y - b.x * a.y
    A += c
    cx += (a.x + b.x) * c
    cy += (a.y + b.y) * c
  }
  cx /= 3 * A
  cy /= 3 * A
  const ringAt = (scale: number, y: number, deg: number) => {
    const c = Math.cos((deg * Math.PI) / 180)
    const sn = Math.sin((deg * Math.PI) / 180)
    return f.map((q) => {
      const x = (q.x - cx) * scale
      const z = (q.y - cy) * scale
      return v(x * c - z * sn, y, x * sn + z * c)
    })
  }
  const tiers = p.tiers ?? []
  const rings: V3[][] = [ringAt(1, 0, 0)]
  const twist: number[] = [0]
  for (const t of tiers) {
    rings.push(ringAt(t.scale, t.height, t.twist ?? 0))
    twist.push(t.twist ?? 0)
  }
  const bands = rings.length - 1
  const tierName = (j: number) => (bands > 1 ? `, tier ${j + 1}` : '')
  // for each band and side: the face on the bottom edge and the face on the top edge of that side
  const lowFace: number[][] = []
  const highFace: number[][] = []
  // the faces of each side, for winding: which footprint edge they stand on
  const sideOf = new Map<number, number>()
  for (let j = 0; j < bands; j++) {
    const R0 = rings[j]
    const R1 = rings[j + 1]
    const split = Math.abs(twist[j + 1] - twist[j]) > 1e-9
    const lo: number[] = []
    const hi: number[] = []
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n
      const below = j > 0 ? highFace[j - 1][k] : -1
      if (!split) {
        const q = add(`Side ${k + 1}${tierName(j)}`, [R0[k], R0[k1], R1[k1], R1[k]], below)
        lo.push(q)
        hi.push(q)
        sideOf.set(q, k)
      } else {
        // split along the shorter diagonal
        const dA = vlen(vsub(R0[k], R1[k1]))
        const dB = vlen(vsub(R0[k1], R1[k]))
        let a: number
        let b: number
        if (dA <= dB) {
          a = add(`Side ${k + 1}${tierName(j)} (lower)`, [R0[k], R0[k1], R1[k1]], below)
          b = add(`Side ${k + 1}${tierName(j)} (upper)`, [R0[k], R1[k1], R1[k]], a)
        } else {
          a = add(`Side ${k + 1}${tierName(j)} (lower)`, [R0[k], R0[k1], R1[k]], below)
          b = add(`Side ${k + 1}${tierName(j)} (upper)`, [R0[k1], R1[k1], R1[k]], a)
        }
        lo.push(a)
        hi.push(b)
        sideOf.set(a, k)
        sideOf.set(b, k)
      }
    }
    lowFace.push(lo)
    highFace.push(hi)
  }
  const mid = Math.floor(n / 2)
  const topRing = rings[rings.length - 1]
  if (p.roofHeight > 0) {
    const apex = v(0, (tiers.length ? tiers[tiers.length - 1].height : 0) + p.roofHeight, 0)
    for (let k = 0; k < n; k++) {
      const q = add(`Roof ${k + 1}`, [topRing[k], topRing[(k + 1) % n], apex], bands ? highFace[bands - 1][k] : -1)
      sideOf.set(q, k)
    }
  } else if (p.top && bands) add('Top', [...topRing], highFace[bands - 1][mid])
  if (p.bottom) add('Bottom', [...rings[0]], bands ? lowFace[0][mid] : faces.findIndex((x) => x.name === `Roof ${mid + 1}`))
  // wind faces anticlockwise from outside: sides face away from the footprint, bottom down, top and roof up
  faces.forEach((fc, i) => {
    const nrm = faceNormal(fc.xyz)
    let out: number
    if (fc.name === 'Bottom') out = -nrm[1]
    else if (fc.name === 'Top') out = nrm[1]
    else {
      // every side stands on (or hangs from) an edge of a ring; all rings run the same way round,
      // so that edge, taken in ring order, says which way is out
      const k = sideOf.get(i)!
      const ks = fc.xyz.map((q) => q.map((x) => x.toFixed(9)).join(','))
      const kk = (q: V3) => q.map((x) => x.toFixed(9)).join(',')
      const ring = rings.find((r) => ks.includes(kk(r[k])) && ks.includes(kk(r[(k + 1) % n])))!
      const a = ring[k]
      const b = ring[(k + 1) % n]
      out = nrm[0] * -(b[2] - a[2]) + nrm[2] * (b[0] - a[0])
    }
    if (out < 0) fc.xyz = [fc.xyz[0], ...fc.xyz.slice(1).reverse()]
  })
  // the other way up: columns hang down from the top row (or the roof), which suits shapes wider at the bottom
  const hang = faces.map(() => -1)
  const roofIdx = (k: number) => faces.findIndex((x) => x.name === `Roof ${k + 1}`)
  for (let j = 0; j < bands; j++)
    for (let k = 0; k < n; k++) {
      const lo = lowFace[j][k]
      const hi = highFace[j][k]
      const above = j < bands - 1 ? lowFace[j + 1][k] : p.roofHeight > 0 ? roofIdx(k) : -1
      hang[hi] = above
      if (lo !== hi) hang[lo] = hi
    }
  faces.forEach((fc, i) => {
    if (fc.name === 'Bottom') hang[i] = bands ? lowFace[0][mid] : roofIdx(mid)
    if (fc.name === 'Top') hang[i] = highFace[bands - 1][mid]
  })
  // row by row: each row a strip round the ring, joined to the row below at its middle (lampshade patterns)
  const rowsPref = faces.map(() => -1)
  const chain = (order: number[], attach: number) => {
    const m = Math.floor(order.length / 2)
    order.forEach((f, i) => (rowsPref[f] = i === m ? attach : i < m ? order[i + 1] : order[i - 1]))
    return order[m]
  }
  let below = -1
  for (let j = 0; j < bands; j++) {
    const order: number[] = []
    for (let k = 0; k < n; k++) {
      const lo = lowFace[j][k]
      const hi = highFace[j][k]
      // a split side runs upper, lower round the ring, so neighbours share an edge
      if (lo === hi) order.push(lo)
      else {
        // put first whichever of the two shares an edge with the face before it
        const prev = order[order.length - 1]
        const shares = (x: number, y: number) => faces[x].xyz.filter((q) => faces[y].xyz.some((w) => vlen(vsub(q, w)) < 1e-9)).length >= 2
        order.push(...(prev === undefined || shares(hi, prev) ? [hi, lo] : [lo, hi]))
      }
    }
    const m = chain(order, below)
    below = highFace[j][order.indexOf(m) >= 0 ? (sideOf.get(m) ?? mid) : mid]
  }
  if (p.roofHeight > 0) chain(Array.from({ length: n }, (_, k) => roofIdx(k)), bands ? highFace[bands - 1][mid] : -1)
  faces.forEach((fc, i) => {
    if (fc.name === 'Bottom') rowsPref[i] = bands ? lowFace[0][mid] : roofIdx(mid)
    if (fc.name === 'Top') rowsPref[i] = highFace[bands - 1][mid]
  })
  return { faces, parent, alts: [hang], rows: rowsPref }
}

const area2 = (f: Pt[]) => f.reduce((s, a, i) => s + a.x * f[(i + 1) % f.length].y - f[(i + 1) % f.length].x * a.y, 0)
/** A direction as it runs in a face's own plane: a tiny edge can tilt out of it, which would lay the whole face out too narrow. */
const within = (d: V3, n: V3): V3 => {
  const k = vdot(d, n)
  return vnorm(vsub(d, [n[0] * k, n[1] * k, n[2] * k]))
}

/** A face drawn in a hair, so faces side by side don't count as overlapping. */
function shrink(f: Pt[]): Pt[] {
  const s = Math.sign(area2(f)) || 1
  const n = f.length
  const turn = (i: number) => {
    const a = f[(i + n - 1) % n], b = f[i], c = f[(i + 1) % n]
    return ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) * s
  }
  if (f.every((_, i) => turn(i) > -1e-9)) {
    const c = f.reduce((a, q) => P(a.x + q.x / n, a.y + q.y / n), P(0, 0))
    return f.map((q) => P(c.x + (q.x - c.x) * 0.995, c.y + (q.y - c.y) * 0.995))
  }
  // a face with a notch has no middle to shrink to: every edge moves in instead
  const inward = (a: Pt, b: Pt) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return P((-(b.y - a.y) / l) * s, ((b.x - a.x) / l) * s)
  }
  return f.map((q, i) => {
    const u = inward(f[(i + n - 1) % n], q), v = inward(q, f[(i + 1) % n])
    const k = 0.002 / Math.max(0.2, 1 + u.x * v.x + u.y * v.y)
    return P(q.x + (u.x + v.x) * k, q.y + (u.y + v.y) * k)
  })
}

/**
 * Lay faces flat one at a time, each turned out about an edge it shares with a
 * face already placed, trying its preferred neighbour first and then any other,
 * and keeping the first place where it overlaps nothing. Faces that fit nowhere
 * go to their preferred neighbour (and the net is reported as overlapping).
 */
function unfoldGreedy(s: Solid, prefer: number[] = s.parent, strict = false, apart = false): { net: Pt[][]; parts: number } {
  s = { ...s, parent: prefer }
  // which separate part of the layout each face is in
  const part: number[] = s.faces.map(() => -1)
  let parts = 0
  const N = s.faces.length
  const key = (a: V3) => a.map((x) => x.toFixed(6)).join(',')
  const keys = s.faces.map((f) => f.xyz.map(key))
  const edgeOwners = new Map<string, number[]>()
  keys.forEach((ks, i) =>
    ks.forEach((ka, j) => {
      const kb = ks[(j + 1) % ks.length]
      const e = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      edgeOwners.set(e, [...(edgeOwners.get(e) ?? []), i])
    }),
  )
  const neighbours = s.faces.map(() => new Set<number>())
  for (const o of edgeOwners.values()) for (const a of o) for (const b of o) if (a !== b && !s.blocked?.has(a < b ? `${a}-${b}` : `${b}-${a}`)) neighbours[a].add(b)
  const net: (Pt[] | null)[] = s.faces.map(() => null)
  const boxes: ({ x0: number; y0: number; x1: number; y1: number } | null)[] = s.faces.map(() => null)
  const small: (Pt[] | null)[] = s.faces.map(() => null)
  const box = (f: Pt[]) => ({ x0: Math.min(...f.map((q) => q.x)), y0: Math.min(...f.map((q) => q.y)), x1: Math.max(...f.map((q) => q.x)), y1: Math.max(...f.map((q) => q.y)) })
  const fits = (f: Pt[], inPart: number) => {
    const sf = shrink(f)
    const b = box(sf)
    for (let j = 0; j < N; j++) {
      if (part[j] !== inPart) continue
      const o = net[j]
      const ob = boxes[j]
      if (!o || !ob || ob.x1 < b.x0 || ob.x0 > b.x1 || ob.y1 < b.y0 || ob.y0 > b.y1) continue
      if (polygonsOverlap(sf, small[j]!)) return false
    }
    return true
  }
  const placeAbout = (i: number, par: number): Pt[] | null => {
    const pk = keys[par], ck = keys[i]
    const cf = s.faces[i].xyz
    // the edge they share, and which way the neighbour runs along it
    // (the longest, if there are several: a tiny one says little about direction)
    let at = -1, k0 = -1, k1 = -1, long = 0
    for (let j = 0; j < ck.length; j++) {
      const a = ck[j], b = ck[(j + 1) % ck.length]
      const k = pk.findIndex((x, q) => (x === b && pk[(q + 1) % pk.length] === a) || (x === a && pk[(q + 1) % pk.length] === b))
      const l = vlen(vsub(cf[(j + 1) % cf.length], cf[j]))
      if (k < 0 || l <= long * (1 + 1e-6)) continue
      at = j
      long = l
      const n = (k + 1) % pk.length
      ;[k0, k1] = pk[k] === a ? [k, n] : [n, k]
    }
    if (at < 0) return null
    const U = cf[at], W = cf[(at + 1) % cf.length]
    const pu = net[par]![k0], pw = net[par]![k1]
    const e3 = within(vsub(W, U), faceNormal(cf))
    const l = Math.hypot(pw.x - pu.x, pw.y - pu.y)
    const e2 = P((pw.x - pu.x) / l, (pw.y - pu.y) / l)
    // which side is out follows from how the neighbour is wound, so L-shaped and notched faces keep their shape
    const n3 = vcross(e3, faceNormal(cf))
    const turn = area2(net[par]!) > 0 ? 1 : -1
    const with_ = (k0 + 1) % pk.length === k1
    const out = with_ ? turn : -turn
    const n2 = P(e2.y * out, -e2.x * out)
    // the face lies on its own edge's inner side, away from the neighbour
    return cf.map((q, j) => {
      const d = vsub(q, U)
      const along = vdot(d, e3), h = -vdot(d, n3)
      const p = P(pu.x + e2.x * along + n2.x * h, pu.y + e2.y * along + n2.y * h)
      // a face that isn't perfectly flat comes out a hair different in size from one side to the other:
      // corners it shares with its neighbour are one point all the same, or the outline would come apart
      const k = pk.indexOf(ck[j])
      const to = k < 0 ? null : net[par]![k]
      return to && Math.hypot(to.x - p.x, to.y - p.y) < 1 / 32 ? to : p
    })
  }
  const put = (i: number, f: Pt[], inPart: number) => {
    net[i] = f
    part[i] = inPart
    small[i] = shrink(f)
    boxes[i] = box(small[i]!)
  }
  const putRoot = (i: number) => {
    const ps = s.faces[i].xyz
    const o = ps[0]
    const ex = within(vsub(ps[1], o), faceNormal(ps))
    const ey = vcross(ex, faceNormal(ps))
    put(i, ps.map((q) => P(vdot(vsub(q, o), ex), vdot(vsub(q, o), ey))), parts++)
  }
  if (apart) {
    s.faces.forEach((_, i) => putRoot(i))
    return { net: packParts(net as Pt[][], part, parts), parts }
  }
  // root: the preferred root nearest the middle of the list
  const roots = s.parent.map((p, i) => (p < 0 ? i : -1)).filter((i) => i >= 0)
  const root = roots[Math.floor(roots.length / 2)] ?? 0
  putRoot(root)
  // breadth first from the root, preferred links first
  let placed = 1
  while (placed < N) {
    let progress = false
    for (let i = 0; i < N; i++) {
      if (net[i]) continue
      const pref = s.parent[i]
      // strict: only the preferred neighbour (keeps rows whole), otherwise any placed neighbour will do
      const options = [...(pref >= 0 && net[pref] ? [pref] : []), ...(strict ? [] : [...neighbours[i]].filter((j) => j !== pref && net[j]))]
      if (!options.length) continue
      let done = false
      for (const par of options) {
        const f = placeAbout(i, par)
        if (f && fits(f, part[par])) {
          put(i, f, part[par])
          done = true
          break
        }
      }
      if (!done) continue
      placed++
      progress = true
    }
    if (!progress) {
      // the next face fits nowhere: it starts a separate part of the layout (its preferred neighbour first in line)
      const i = net.findIndex((x, k) => !x && net[s.parent[k]] !== undefined && s.parent[k] >= 0 && !!net[s.parent[k]])
      const j = i >= 0 ? i : net.findIndex((x, k) => !x && [...neighbours[k]].some((q) => net[q]))
      const k = j >= 0 ? j : net.findIndex((x) => !x)
      putRoot(k)
      placed++
    }
  }
  return { net: packParts(net as Pt[][], part, parts), parts }
}

/** Lay the separate parts out in rows, each turned to its smallest box, a little apart. */
function packParts(net: Pt[][], part: number[], parts: number): Pt[][] {
  if (parts <= 1) return net
  const GAP = 0.5
  const groups = Array.from({ length: parts }, (_, k) => part.map((p, i) => (p === k ? i : -1)).filter((i) => i >= 0))
  const tidied = groups.map((g) => ({ g, ...tidy(g.map((i) => net[i]), 0) }))
  const total = tidied.reduce((a, t) => a + (t.width + GAP) * (t.height + GAP), 0)
  const rowWidth = Math.max(Math.max(...tidied.map((t) => t.width)), Math.sqrt(total) * 1.15)
  // tallest first, filling rows left to right
  tidied.sort((a, b) => b.height - a.height)
  const out: Pt[][] = net.map((f) => f)
  let x = 0
  let y = 0
  let rowH = 0
  for (const t of tidied) {
    if (x > 0 && x + t.width > rowWidth) {
      x = 0
      y += rowH + GAP
      rowH = 0
    }
    t.g.forEach((i, k) => (out[i] = t.net[k].map((q) => P(q.x + x, q.y + y))))
    x += t.width + GAP
    rowH = Math.max(rowH, t.height)
  }
  return out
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

/**
 * A modelled mesh as faces to unfold. The preferred layout tree folds along the
 * longest edges first (long folds are easiest to hold while tacking) and never
 * across a marked seam; a second tree spreads out breadth first.
 */
function meshSolid(m: Mesh): Solid {
  const taken = new Set<string>()
  const parts = [...new Set(m.faces.map((f) => f.body))]
  const faces = m.faces.map((f) => {
    // names are printed: a second part's "Side 1" says which part it's on
    const label = faceLabel(f), part = parts.indexOf(f.body)
    const base = part > 0 && taken.has(label) ? `Part ${part + 1} ${label}` : label
    let name = base
    for (let k = 2; taken.has(name); k++) name = `${base} (${k})`
    taken.add(name)
    return { name, id: f.id, xyz: f.loop.map((i) => m.verts[i]) }
  })
  const seams = new Set(m.seams ?? [])
  const blocked = new Set<string>()
  const links: { a: number; b: number; w: number }[] = []
  for (const [k, e] of meshEdges(m)) {
    if (e.faces.length !== 2) continue
    const [a, b] = [Math.min(...e.faces), Math.max(...e.faces)]
    if (a === b) continue
    if (seams.has(k)) {
      blocked.add(`${a}-${b}`)
      continue
    }
    const pa = m.verts[e.a], pb = m.verts[e.b]
    links.push({ a, b, w: Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) })
  }
  const N = faces.length
  const area = (i: number) => {
    const ps = faces[i].xyz
    let n = v(0, 0, 0)
    for (let j = 0; j < ps.length; j++) n = vadd(n, vcross(ps[j], ps[(j + 1) % ps.length]))
    return vlen(n)
  }
  const adj = faces.map(() => [] as { to: number; w: number }[])
  for (const l of links) {
    adj[l.a].push({ to: l.b, w: l.w })
    adj[l.b].push({ to: l.a, w: l.w })
  }
  // Prim's tree on longest edges, from the biggest face of each part
  const prim = () => {
    const parent = faces.map(() => -2)
    const order = faces.map((_, i) => i).sort((x, y) => area(y) - area(x))
    for (const root of order) {
      if (parent[root] !== -2) continue
      parent[root] = -1
      const frontier: { from: number; to: number; w: number }[] = adj[root].map((e) => ({ from: root, to: e.to, w: e.w }))
      while (frontier.length) {
        let top = 0
        for (let i = 1; i < frontier.length; i++) if (frontier[i].w > frontier[top].w) top = i
        const e = frontier.splice(top, 1)[0]
        if (parent[e.to] !== -2) continue
        parent[e.to] = e.from
        for (const n of adj[e.to]) if (parent[n.to] === -2) frontier.push({ from: e.to, to: n.to, w: n.w })
      }
    }
    return parent
  }
  const bfs = () => {
    const parent = faces.map(() => -2)
    const order = faces.map((_, i) => i).sort((x, y) => area(y) - area(x))
    for (const root of order) {
      if (parent[root] !== -2) continue
      parent[root] = -1
      const q = [root]
      while (q.length) {
        const i = q.shift()!
        for (const n of adj[i]) if (parent[n.to] === -2) (parent[n.to] = i), q.push(n.to)
      }
    }
    return parent
  }
  const p1 = prim()
  return { faces, parent: p1, alts: N > 1 ? [bfs()] : [], blocked }
}

/** Turn the net to its smallest box, then move it to the origin. */
function tidy(net: Pt[][], margin: number): { net: Pt[][]; width: number; height: number } {
  // only the outermost corners set the box, and a direction need only be tried once
  const all = convexHull(net.flat())
  let best = { a: 0, area: Infinity }
  const angles = new Set<number>([0])
  const tried = new Set<number>()
  for (const f of net)
    for (let i = 0; i < f.length; i++) {
      const a = Math.atan2(f[(i + 1) % f.length].y - f[i].y, f[(i + 1) % f.length].x - f[i].x)
      const k = Math.round((((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) * 1e7)
      if (!tried.has(k)) tried.add(k), angles.add(a)
    }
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

/** parts: how many separate pieces the layout is in (1 = all joined by folds) */
export type BuiltObject = { shape: PanelShape; width: number; height: number; overlaps: boolean; parts: number }

/** The faces that lie on top of each other when an object is laid flat, by their place in the list. */
export function overlappingFaces(o: Object3D): number[] {
  const net = o.faces.map((f) => shrink(f.net))
  return net.flatMap((a, i) => (net.some((b, j) => j !== i && polygonsOverlap(a, b)) ? [i] : []))
}

function tidyNoTurn(net: Pt[][]): { net: Pt[][]; width: number; height: number } {
  const xs = net.flat().map((q) => q.x)
  const ys = net.flat().map((q) => q.y)
  const mx = Math.min(...xs)
  const my = Math.min(...ys)
  const r = (x: number) => Math.round(x * 1e9) / 1e9
  return { net: net.map((f) => f.map((q) => P(r(q.x - mx), r(q.y - my)))), width: r(Math.max(...xs) - mx), height: r(Math.max(...ys) - my) }
}

const built = new WeakMap<ObjectParams, BuiltObject>()

/** Build an object's panel: the net outline, its fold lines and the 3D faces. */
export function buildObject(p: ObjectParams): BuiltObject {
  let b = built.get(p)
  if (!b) built.set(p, (b = layOut(p)))
  return b
}

function layOut(p: ObjectParams): BuiltObject {
  if (p.kind === 'mesh') {
    if (!p.mesh) throw new Error('The model has no faces.')
    // an empty floor, or only drawings so far: a blank sheet until there is something to unfold
    if (!p.mesh.faces.length) return { shape: { kind: 'rect', object: { params: p, faces: [] } }, width: 12, height: 12, overlaps: false, parts: 0 }
    const full = evalModifiers(p.mesh, p.modifiers)
    // open faces close the solid but aren't glass
    const glass = full.faces.some((f) => f.open) ? { ...full, faces: full.faces.filter((f) => !f.open) } : full
    if (!glass.faces.length) throw new Error('Every face is open: there is no glass left to make.')
    const solid = meshSolid(glass)
    const tries = [solid.parent, ...(solid.alts ?? [])].map((pref) => {
      const u = unfoldGreedy(solid, pref, false)
      return { ...buildFrom(p, solid, u.net, u.parts > 1), parts: u.parts }
    })
    // whatever the shape, every piece laid out on its own always works
    if (tries.every((t) => t.overlaps)) {
      const u = unfoldGreedy(solid, solid.parent, false, true)
      const b = buildFrom(p, solid, u.net, true)
      tries.push({ ...b, overlaps: false, parts: u.parts })
    }
    const score = (t: (typeof tries)[0]) => (t.overlaps ? 1e9 : 0) + (t.parts === 1 ? 0 : 1e5 * t.parts) + t.width * t.height
    tries.sort((a, b) => score(a) - score(b))
    return tries[0]
  }
  if (p.kind === 'custom') {
    const err = customProblem(p)
    if (err) throw new Error(err)
    const solid = customSolid(p)
    // lay it out each way; keep one without overlaps (the most compact), else the first
    const prefs: [number[], boolean][] = [[solid.parent, false], ...(solid.alts ?? []).map((a): [number[], boolean] => [a, false])]
    if (solid.rows) prefs.push([solid.rows, true])
    const tries = prefs.map(([pref, strict]) => {
      const u = unfoldGreedy(solid, pref, strict)
      return { ...buildFrom(p, solid, u.net, u.parts > 1), parts: u.parts }
    })
    // one joined piece if possible; otherwise the tidiest: few parts in a small area
    const score = (t: (typeof tries)[0]) => (t.overlaps ? 1e9 : 0) + (t.parts === 1 ? 0 : 1e6) + t.width * t.height * (1 + 0.25 * (t.parts - 1))
    tries.sort((a, b) => score(a) - score(b))
    return tries[0]
  }
  const solid = solidFor(p)
  return { ...buildFrom(p, solid, unfold(solid)), parts: 1 }
}

function buildFrom(p: ObjectParams, solid: Solid, flat: Pt[][], packed = false): Omit<BuiltObject, 'parts'> {
  // a packed layout is already arranged; only move it to the origin
  const { net, width, height } = packed ? tidyNoTurn(flat) : tidy(flat, 0)
  const faces: ObjectFace[] = solid.faces.map((f, i) => ({ name: f.name, xyz: f.xyz, net: net[i], ...(f.id ? { id: f.id } : {}) }))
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
  // chain the boundary edges into loops (one per separate part)
  const path: { p0: Pt; p1: Pt }[] = []
  const ends = new Map<string, number[]>()
  const pk = (a: Pt) => `${Math.round(a.x * 1e4)},${Math.round(a.y * 1e4)}`
  boundary.forEach((e, i) => [e.a, e.b].forEach((q) => ends.set(pk(q), [...(ends.get(pk(q)) ?? []), i])))
  const taken = boundary.map(() => false)
  const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
  let broken = false
  for (let s = 0; s < boundary.length; s++) {
    if (taken[s]) continue
    taken[s] = true
    const first = boundary[s]
    const loop = [{ p0: first.a, p1: first.b }]
    while (!same(loop[loop.length - 1].p1, loop[0].p0)) {
      const end = loop[loop.length - 1].p1
      // corners that round to neighbouring cells still meet
      let i = -1
      for (let dx = -1; dx <= 1 && i < 0; dx++)
        for (let dy = -1; dy <= 1 && i < 0; dy++)
          i = (ends.get(`${Math.round(end.x * 1e4) + dx},${Math.round(end.y * 1e4) + dy}`) ?? []).find((k) => !taken[k] && (same(boundary[k].a, end) || same(boundary[k].b, end))) ?? -1
      if (i < 0) {
        broken = true
        break
      }
      taken[i] = true
      const cur = boundary[i]
      loop.push(same(cur.a, end) ? { p0: cur.a, p1: cur.b } : { p0: cur.b, p1: cur.a })
    }
    path.push(...loop)
  }
  let overlaps = broken
  const small = net.map(shrink)
  const bx = small.map((f) => ({ x0: Math.min(...f.map((q) => q.x)), y0: Math.min(...f.map((q) => q.y)), x1: Math.max(...f.map((q) => q.x)), y1: Math.max(...f.map((q) => q.y)) }))
  const byX = net.map((_, i) => i).sort((a, b) => bx[a].x0 - bx[b].x0)
  for (let a = 0; a < byX.length && !overlaps; a++)
    for (let b = a + 1; b < byX.length; b++) {
      const [i, j] = [byX[a], byX[b]]
      if (bx[j].x0 > bx[i].x1) break
      if (bx[j].y0 > bx[i].y1 || bx[j].y1 < bx[i].y0 || !polygonsOverlap(small[i], small[j])) continue
      overlaps = true
      break
    }
  const object: Object3D = { params: p, faces }
  return { shape: { kind: 'custom', path, folds, object }, width, height, overlaps }
}

// ---------------------------------------------------------------------------
// faces in the net

/** The 2D → 3D map for one face: a net point to where it sits on the object. */
export function faceTo3D(f: ObjectFace): (q: Pt) => V3 {
  const [i, j, k] = basisIdx(f.net)
  const [a, b, c] = [f.net[i], f.net[j], f.net[k]]
  const [A, B, C] = [f.xyz[i], f.xyz[j], f.xyz[k]]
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

/** Three corners of a face that are far from lying on one line (corner 0, the next distinct one, and the one making the biggest triangle). */
export function basisIdx(net: Pt[]): [number, number, number] {
  let j = 1
  while (j < net.length - 1 && Math.hypot(net[j].x - net[0].x, net[j].y - net[0].y) < 1e-9) j++
  let k = j + 1 < net.length ? j + 1 : 2
  let best = -1
  for (let t = 1; t < net.length; t++) {
    if (t === j) continue
    const a = Math.abs((net[j].x - net[0].x) * (net[t].y - net[0].y) - (net[j].y - net[0].y) * (net[t].x - net[0].x))
    if (a > best) {
      best = a
      k = t
    }
  }
  return [0, j, k]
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

export function affineFrom3(a: Pt, b: Pt, c: Pt, A: Pt, B: Pt, C: Pt): Affine {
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

export function facePanel(f: ObjectFace, id: IdFn): Panel {
  const lines: LeadLine[] = f.net.map((q, i) => ({ id: id(), p0: q, p1: f.net[(i + 1) % f.net.length] }))
  return { width: 0, height: 0, shape: { kind: 'rect' }, rect: false, lines, poly: f.net, polys: [f.net], folds: [] }
}

export const mapLine = (l: LeadLine, m: Affine, id: string, face = 0): LeadLine => ({
  id,
  // a copy on another face is a shape of its own
  ...(l.part ? { part: { ...l.part, of: `${l.part.of}~${face}` } } : {}),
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
    for (const { face, m } of matchingFaceMaps(o, from)) out.push(...clipLinesToPanel([mapLine(l, m, id(), face)], facePanel(o.faces[face], id), 'inside', id))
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
  for (const { face, m } of targets) added.push(...clipLinesToPanel(src.map((l) => mapLine(l, m, id(), face)), facePanel(o.faces[face], id), 'inside', id))
  const keptSeeds = assignments.filter((a) => !targets.some((t) => inFace(t.face, a.seed)))
  const newSeeds = assignments.filter((a) => inFace(from, a.seed)).flatMap((a) => targets.map(({ m }) => ({ ...a, id: `as_${id()}`, seed: applyAffine(m, a.seed) })))
  return { lines: [...keep, ...dedupeLines(added, keep)], assignments: [...keptSeeds, ...newSeeds] }
}

export type ProfileKind = 'drum' | 'empire' | 'bell' | 'dome' | 'tulip' | 'flare' | 'onion'
export const PROFILE_LABELS: Record<ProfileKind, string> = {
  drum: 'Drum',
  empire: 'Empire (cone)',
  bell: 'Bell',
  dome: 'Dome',
  tulip: 'Tulip',
  flare: 'Flared',
  onion: 'Onion',
}

/** Width at height t (0 = base, 1 = top), as a scale of the base, for each profile. */
export function profileScale(kind: ProfileKind, t: number, top: number): number {
  const lerp = 1 + (top - 1) * t
  switch (kind) {
    case 'drum':
      return 1
    case 'empire':
      return lerp
    case 'bell':
      return top + (1 - top) * (1 - t) ** 2
    case 'dome':
      return top + (1 - top) * Math.cos((t * Math.PI) / 2)
    case 'tulip':
      return lerp + 0.35 * Math.sin(Math.PI * t)
    case 'flare':
      // narrow at the base, opening out towards the top (top > 1 makes the most sense)
      return 1 + (top - 1) * t * t
    case 'onion':
      return lerp + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.25)) * (1 - t * 0.5)
  }
}

/**
 * Tiers that follow a lampshade profile: `rows` equal rows up to `height`, the
 * top `topScale` times the base width. `diamond` turns every other ring by half
 * a panel, so every row becomes a band of triangles.
 */
export function profileTiers(kind: ProfileKind, o: { rows: number; height: number; topScale: number; diamond: boolean; sides: number }): { height: number; scale: number; twist?: number }[] {
  const rows = Math.max(1, Math.min(24, Math.round(o.rows)))
  const top = kind === 'drum' ? 1 : Math.max(0.05, o.topScale)
  return Array.from({ length: rows }, (_, i) => {
    const t = (i + 1) / rows
    const tier: { height: number; scale: number; twist?: number } = { height: Math.round(o.height * t * 1e4) / 1e4, scale: Math.max(0.05, Math.round(profileScale(kind, t, top) * 1e4) / 1e4) }
    if (o.diamond && i % 2 === 0) tier.twist = Math.round((180 / o.sides) * 1e4) / 1e4
    return tier
  })
}
