/** Where a drawing goes, what's drawn there, and what the pointer lines up with. */
import { facesInPlane, curvePoints, curveSegments, inRegion, regionsOn, type Region } from '../../../features/regions'
import { faceFrame, FLOOR, samePlane, to2, to3 } from '../../../features/frame'
import { refFace } from '../../../features/refs'
import type { FaceRef } from '../../../features/types'
import { faceVerts } from '../../../mesh/mesh'
import { vadd, vdot, vsub } from '../../../mesh/v3'
import type { Frame, Mesh, Pt, Sketch, V3 } from '../../../model/types'
import type { ViewCtx } from '../../viewport/types'

export type Plane = { frame: Frame; on: FaceRef | null; label: string }

/** Where a screen point lands on a plane (inches in its frame), or null if it's seen edge-on. */
export const onPlane = (ctx: ViewCtx, f: Frame, q: Pt): Pt | null =>
  ctx.cam.unproject({ name: '', net: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], xyz: [f.o, vadd(f.o, f.u), vadd(f.o, f.v)] }, q.x * ctx.dpr, q.y * ctx.dpr)

/** Inches per screen pixel at a point. */
export const ippAt = (ctx: ViewCtx, p: V3) => ctx.dpr / (ctx.cam.scale * ctx.cam.depth(p).k)

/** With no face under the pointer: the floor, or an upright plane when you're looking along the floor. */
export function openPlane(ctx: ViewCtx): Plane {
  const e = ctx.cam.basis.toEye
  if (Math.abs(e[1]) > 0.17) return { frame: FLOOR, on: null, label: 'floor' }
  const side = Math.abs(e[0]) > Math.abs(e[2])
  const n: V3 = side ? [Math.sign(e[0]), 0, 0] : [0, 0, Math.sign(e[2]) || 1]
  return { frame: { o: [0, 0, 0], n, v: [0, 1, 0], u: side ? [0, 0, -n[0]] : [n[2], 0, 0] }, on: null, label: 'upright plane' }
}

const live = (s: Sketch) => !s.used

export type ShownRegion = Region & { key: string }
const regionCache = new WeakMap<Mesh, ShownRegion[]>()
/** Every drawn area that can be picked. What's left of a face round a drawing counts as the face, not an area. */
export function drawnRegions(m: Mesh): ShownRegion[] {
  let out = regionCache.get(m)
  if (out) return out
  out = []
  const planes: Frame[] = []
  for (const s of m.sketches ?? []) if (live(s) && !s.guide && !planes.some((f) => samePlane(f, s.frame))) planes.push(s.frame)
  for (const f of planes) {
    const areas = facesInPlane(m, f).map((i) => {
      const ps = faceVerts(m, m.faces[i]).map((p) => to2(f, p))
      return Math.abs(shoelace(ps))
    })
    for (const r of regionsOn(m, f)) {
      const whole = Math.abs(shoelace(r.outer))
      if (r.holes.length && areas.some((a) => Math.abs(a - whole) < 1e-3)) continue
      out.push({ ...r, key: `${r.curves.join('+')}@${r.at.x.toFixed(2)},${r.at.y.toFixed(2)}` })
    }
  }
  regionCache.set(m, out)
  return out
}
const shoelace = (p: Pt[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2

/** Is a point on a plane in front of whatever face is under the pointer? */
const inFront = (ctx: ViewCtx, p: V3, hit: V3 | null) => !hit || ctx.cam.depth(p).z >= ctx.cam.depth(hit).z - 0.02

export function pickRegion(ctx: ViewCtx, m: Mesh, q: Pt, hit: V3 | null): ShownRegion | null {
  let best: ShownRegion | null = null
  let bz = -Infinity
  for (const r of drawnRegions(m)) {
    const p = onPlane(ctx, r.frame, q)
    if (!p || !inRegion(r, p)) continue
    const at = to3(r.frame, p)
    if (!inFront(ctx, at, hit)) continue
    const z = ctx.cam.depth(at).z + (best && best.area > r.area ? 1e-6 : 0)
    if (z > bz) (bz = z), (best = r)
  }
  return best
}

export function pickCurve(ctx: ViewCtx, m: Mesh, q: Pt, hit: V3 | null, r = 6): Sketch | null {
  let best: Sketch | null = null
  let bd = r
  for (const s of (m.sketches ?? []).filter(live)) {
    if (hit) {
      const p = onPlane(ctx, s.frame, q)
      if (!p || !inFront(ctx, to3(s.frame, p), hit)) continue
    }
    for (const [a, b] of curveSegments(s.curve)) {
      const d = segDist(q, ctx.toScreen(to3(s.frame, a)), ctx.toScreen(to3(s.frame, b)))
      if (d < bd) (bd = d), (best = s)
    }
  }
  return best
}

export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y)
}

// ---- lining up ---------------------------------------------------------------

type Spots = { pts: { p: Pt; label: string; rank: number }[]; segs: { a: Pt; b: Pt; label: string }[] }
const spotCache = new WeakMap<Mesh, { frame: Frame; spots: Spots }[]>()

/** Everything on a plane worth lining up with. */
function spotsOn(m: Mesh, f: Frame): Spots {
  const list = spotCache.get(m) ?? []
  const old = list.find((x) => samePlane(x.frame, f) && x.frame.o === f.o)
  if (old) return old.spots
  const spots: Spots = { pts: [], segs: [] }
  const seg = (a: Pt, b: Pt, label: string) => {
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return
    spots.segs.push({ a, b, label })
    spots.pts.push({ p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, label: 'midpoint', rank: 1 })
  }
  // corners of the shape on this plane, and the edges between them
  for (const face of m.faces) {
    const ps = faceVerts(m, face)
    const on = ps.map((p) => Math.abs(vdot(vsub(p, f.o), f.n)) < 2e-3)
    const q = ps.map((p) => to2(f, p))
    q.forEach((p, i) => {
      if (!on[i]) return
      spots.pts.push({ p, label: 'endpoint', rank: 0 })
      const j = (i + 1) % q.length
      if (on[j]) seg(p, q[j], 'on edge')
    })
    if (on.every(Boolean)) {
      const xs = q.map((p) => p.x), ys = q.map((p) => p.y)
      spots.pts.push({ p: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }, label: 'centre', rank: 0 })
    }
  }
  if (!facesInPlane(m, f).length) spots.pts.push({ p: { x: 0, y: 0 }, label: 'centre', rank: 0 })
  for (const s of (m.sketches ?? []).filter(live)) {
    if (!samePlane(s.frame, f) && !samePlane({ ...s.frame, n: [-s.frame.n[0], -s.frame.n[1], -s.frame.n[2]] }, f)) continue
    const at = (p: Pt) => to2(f, to3(s.frame, p))
    for (const p of curvePoints(s.curve)) spots.pts.push({ p: at(p), label: 'endpoint', rank: 0 })
    for (const [a, b] of curveSegments(s.curve)) seg(at(a), at(b), s.guide ? 'on guide' : 'on line')
    if (s.curve.kind !== 'path') spots.pts.push({ p: at({ x: s.curve.x, y: s.curve.y }), label: 'centre', rank: 0 })
  }
  for (let i = 0; i < spots.segs.length && spots.segs.length < 80; i++)
    for (let j = i + 1; j < spots.segs.length; j++) {
      const x = cross(spots.segs[i], spots.segs[j])
      if (x && !spots.pts.some((s) => s.label === 'endpoint' && Math.hypot(s.p.x - x.x, s.p.y - x.y) < 1e-4)) spots.pts.push({ p: x, label: 'crossing', rank: 0 })
    }
  spotCache.set(m, [...list, { frame: f, spots }])
  return spots
}
function cross(s: { a: Pt; b: Pt }, t: { a: Pt; b: Pt }): Pt | null {
  const d = { x: s.b.x - s.a.x, y: s.b.y - s.a.y }, e = { x: t.b.x - t.a.x, y: t.b.y - t.a.y }
  const den = d.x * e.y - d.y * e.x
  if (Math.abs(den) < 1e-9) return null
  const u = ((t.a.x - s.a.x) * e.y - (t.a.y - s.a.y) * e.x) / den, v = ((t.a.x - s.a.x) * d.y - (t.a.y - s.a.y) * d.x) / den
  return u < -1e-6 || u > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6 ? null : { x: s.a.x + d.x * u, y: s.a.y + d.y * u }
}

/** A neat step for the zoom: about 5 pixels, never finer than 1/16". */
export function neatStep(ipp: number): number {
  for (const s of [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1]) if (s >= ipp * 5) return s
  return 1
}

export type Snap = { p: Pt; label?: string; guide?: [Pt, Pt] }
export type SnapOpts = {
  /** the last point, for angles and lengths */
  from?: Pt | null
  /** points of the shape being drawn */
  own?: Pt[]
  /** keep to left–right (u) or up–down (v) */
  lock?: 'u' | 'v' | null
  /** hold off everything but the locked direction */
  free?: boolean
}

/** The point under the pointer, moved onto what it's nearly lined up with. */
export function snapTo(ctx: ViewCtx, m: Mesh, f: Frame, q: Pt, o: SnapOpts = {}): Snap | null {
  const raw = onPlane(ctx, f, q)
  if (!raw) return null
  const ipp = ippAt(ctx, to3(f, raw))
  const near = ipp * 9
  const spots = spotsOn(m, f)
  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
  const step = neatStep(ipp)
  const neat = (x: number) => Math.round(x / step) * step
  const { from, lock } = o
  if (lock && from) {
    // along the locked direction, level with whatever is near
    const p = lock === 'u' ? { x: raw.x, y: from.y } : { x: from.x, y: raw.y }
    const k = lock === 'u' ? 'x' : 'y'
    const level = spots.pts.filter((s) => Math.abs(s.p[k] - p[k]) < near).sort((a, b) => Math.abs(a.p[k] - p[k]) - Math.abs(b.p[k] - p[k]))[0]
    const at = { ...p, [k]: level ? level.p[k] : from[k] + neat(p[k] - from[k]) }
    return { p: at, label: level ? `level with ${level.label}` : 'locked', guide: level ? [level.p, at] : [from, at] }
  }
  if (o.free) return { p: raw }
  // points first
  let best: Snap | null = null
  let bd = near
  for (const s of [...(o.own ?? []).map((p) => ({ p, label: 'endpoint', rank: 0 })), ...spots.pts]) {
    const d = dist(s.p, raw) + s.rank * ipp * 2
    if (d < bd) (bd = d), (best = { p: s.p, label: s.label })
  }
  if (best) return best
  // then an edge or line
  let seg: { a: Pt; b: Pt; label: string } | null = null
  bd = ipp * 7
  for (const s of spots.segs) {
    const d = segDist(raw, s.a, s.b)
    if (d < bd) (bd = d), (seg = s)
  }
  if (seg) {
    const dx = seg.b.x - seg.a.x, dy = seg.b.y - seg.a.y, L = Math.hypot(dx, dy)
    if (from) {
      // where square or level from the last point meets the edge
      const meets = [{ p: cross({ a: { x: from.x, y: from.y - 1e3 }, b: { x: from.x, y: from.y + 1e3 } }, seg), l: 'straight, on edge' }, { p: cross({ a: { x: from.x - 1e3, y: from.y }, b: { x: from.x + 1e3, y: from.y } }, seg), l: 'level, on edge' }]
      const t0 = ((from.x - seg.a.x) * dx + (from.y - seg.a.y) * dy) / (L * L)
      if (t0 > 0 && t0 < 1) meets.push({ p: { x: seg.a.x + dx * t0, y: seg.a.y + dy * t0 }, l: 'square to edge' })
      for (const x of meets) if (x.p && dist(x.p, raw) < near && dist(x.p, from) > near) return { p: x.p, label: x.l, guide: [from, x.p] }
    }
    const t = Math.max(0, Math.min(L, neat(((raw.x - seg.a.x) * dx + (raw.y - seg.a.y) * dy) / L)))
    return { p: { x: seg.a.x + (dx / L) * t, y: seg.a.y + (dy / L) * t }, label: seg.label }
  }
  // then directions from the last point
  if (from && dist(from, raw) > near * 1.5) {
    const dirs: { d: Pt; label: string }[] = [{ d: { x: 1, y: 0 }, label: 'level' }, { d: { x: 0, y: 1 }, label: 'straight up' }]
    for (const s of spots.segs) {
      const L = dist(s.a, s.b), d = { x: (s.b.x - s.a.x) / L, y: (s.b.y - s.a.y) / L }
      if (Math.abs(d.x) < 1e-6 || Math.abs(d.y) < 1e-6) continue
      dirs.push({ d, label: 'parallel' }, { d: { x: -d.y, y: d.x }, label: 'square to edge' })
    }
    const r = { x: raw.x - from.x, y: raw.y - from.y }
    for (const { d, label } of dirs) {
      if (Math.abs(r.x * d.y - r.y * d.x) > ipp * 7) continue
      const t = neat(r.x * d.x + r.y * d.y)
      const p = { x: from.x + d.x * t, y: from.y + d.y * t }
      return { p, label, guide: [from, p] }
    }
  }
  // then level with a point, either way
  let p = { x: from ? from.x + neat(raw.x - from.x) : neat(raw.x), y: from ? from.y + neat(raw.y - from.y) : neat(raw.y) }
  let out: Snap = { p }
  for (const k of ['x', 'y'] as const) {
    const s = spots.pts.filter((x) => Math.abs(x.p[k] - raw[k]) < ipp * 5).sort((a, b) => Math.abs(a.p[k] - raw[k]) - Math.abs(b.p[k] - raw[k]))[0]
    if (!s) continue
    p = { ...p, [k]: s.p[k] }
    out = { p, label: `level with ${s.label}`, guide: [s.p, p] }
  }
  return out
}

export const facePlane = (m: Mesh, i: number): Plane => ({ frame: faceFrame(m, m.faces[i]), on: refFace(m, m.faces[i]), label: 'face' })
