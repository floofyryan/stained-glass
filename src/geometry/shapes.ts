/**
 * Shape, symmetry and border helpers. All produce plain lead lines (straight
 * or cubic), so the rest of the app treats them like hand-drawn lines.
 */
import type { LeadLine, Pt } from '../model/types'
import { cubicAt, isCurve, nearestOnLine, splitLine } from './bezier'
import type { Panel } from './outline'
import { pointInPolygon, rayCast } from './polygon'

type IdFn = () => string

// ---------------------------------------------------------------------------
// shapes

export type ShapeKind = 'rect' | 'ellipse' | 'polygon' | 'star'
export type ShapeOptions = { sides: number; innerRatio: number; fromCenter: boolean; constrain: boolean }

/** Bézier circle constant: a quarter ellipse as one cubic, max radial error 0.027%. */
export const KAPPA = 0.5522847498307936

const P = (x: number, y: number): Pt => ({ x, y })
export const pointAt = (l: LeadLine, t: number): Pt => (isCurve(l) ? cubicAt([l.p0, l.c1!, l.c2!, l.p1], t) : { x: l.p0.x + (l.p1.x - l.p0.x) * t, y: l.p0.y + (l.p1.y - l.p0.y) * t })

export function rectLines(a: Pt, b: Pt, id: IdFn): LeadLine[] {
  const x0 = Math.min(a.x, b.x)
  const x1 = Math.max(a.x, b.x)
  const y0 = Math.min(a.y, b.y)
  const y1 = Math.max(a.y, b.y)
  const c = [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
  return c.map((p, i) => ({ id: id(), p0: p, p1: c[(i + 1) % 4] }))
}

export function ellipseLines(c: Pt, rx: number, ry: number, id: IdFn): LeadLine[] {
  const k = KAPPA
  const pts = [P(c.x + rx, c.y), P(c.x, c.y + ry), P(c.x - rx, c.y), P(c.x, c.y - ry)]
  // handles: tangent directions at each quadrant point (going clockwise on screen)
  const out: LeadLine[] = []
  const tan = [P(0, ry), P(-rx, 0), P(0, -ry), P(rx, 0)]
  for (let i = 0; i < 4; i++) {
    const p0 = pts[i]
    const p1 = pts[(i + 1) % 4]
    const t0 = tan[i]
    const t1 = tan[(i + 1) % 4]
    out.push({ id: id(), p0, c1: P(p0.x + t0.x * k, p0.y + t0.y * k), c2: P(p1.x - t1.x * k, p1.y - t1.y * k), p1 })
  }
  return out
}

export function polygonLines(c: Pt, r: number, sides: number, rotation: number, id: IdFn): LeadLine[] {
  const n = Math.max(3, Math.round(sides))
  const pts = Array.from({ length: n }, (_, i) => {
    const a = rotation + (i * 2 * Math.PI) / n
    return P(c.x + r * Math.cos(a), c.y + r * Math.sin(a))
  })
  return pts.map((p, i) => ({ id: id(), p0: p, p1: pts[(i + 1) % n] }))
}

export function starLines(c: Pt, rOuter: number, rInner: number, points: number, rotation: number, id: IdFn): LeadLine[] {
  const n = Math.max(3, Math.round(points))
  const pts: Pt[] = []
  for (let i = 0; i < 2 * n; i++) {
    const a = rotation + (i * Math.PI) / n
    const r = i % 2 === 0 ? rOuter : rInner
    pts.push(P(c.x + r * Math.cos(a), c.y + r * Math.sin(a)))
  }
  return pts.map((p, i) => ({ id: id(), p0: p, p1: pts[(i + 1) % pts.length] }))
}

/**
 * Lines for a shape dragged from `a` to `b`. Rectangles and ellipses span the
 * drag box (or grow from the centre); polygons and stars grow from the centre
 * with the first point towards the pointer.
 */
export function shapeFromDrag(kind: ShapeKind, a: Pt, b: Pt, o: ShapeOptions, id: IdFn): LeadLine[] {
  if (kind === 'polygon' || kind === 'star') {
    const r = Math.hypot(b.x - a.x, b.y - a.y)
    if (r < 1e-3) return []
    let rot = Math.atan2(b.y - a.y, b.x - a.x)
    if (o.constrain) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12)
    return kind === 'polygon' ? polygonLines(a, r, o.sides, rot, id) : starLines(a, r, r * o.innerRatio, o.sides, rot, id)
  }
  let dx = b.x - a.x
  let dy = b.y - a.y
  if (o.constrain) {
    const m = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * m
    dy = Math.sign(dy || 1) * m
  }
  const p0 = o.fromCenter ? P(a.x - dx, a.y - dy) : a
  const p1 = P(a.x + dx, a.y + dy)
  if (Math.abs(p1.x - p0.x) < 1e-3 || Math.abs(p1.y - p0.y) < 1e-3) return []
  if (kind === 'rect') return rectLines(p0, p1, id)
  return ellipseLines(P((p0.x + p1.x) / 2, (p0.y + p1.y) / 2), Math.abs(p1.x - p0.x) / 2, Math.abs(p1.y - p0.y) / 2, id)
}

// ---------------------------------------------------------------------------
// affine transforms

/** [a, b, c, d, e, f] maps (x, y) to (a x + c y + e, b x + d y + f), as in SVG. */
export type Affine = [number, number, number, number, number, number]
export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0]

export const applyAffine = (m: Affine, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })
export const multiply = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

/** The map that undoes m. */
export function invert([a, b, c, d, e, f]: Affine): Affine {
  const k = a * d - b * c
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]
}

export function transformLine(l: LeadLine, m: Affine, id: string): LeadLine {
  const out: LeadLine = { id, p0: applyAffine(m, l.p0), p1: applyAffine(m, l.p1) }
  if (isCurve(l)) {
    out.c1 = applyAffine(m, l.c1!)
    out.c2 = applyAffine(m, l.c2!)
  }
  return out
}

/** Rotation by `deg` about c, then optionally mirrored across the line through c at angle `mirrorDeg`. */
function aboutCenter(c: Pt, lin: [number, number, number, number]): Affine {
  // snap 0, ±1 and ±½ so mirrored copies land exactly
  const [a, b, cc, d] = lin.map((v) => {
    const r = Math.round(v * 2) / 2
    return Math.abs(v - r) < 1e-12 ? r : v
  })
  return [a, b, cc, d, c.x - a * c.x - cc * c.y, c.y - b * c.x - d * c.y]
}
const rotation = (deg: number): [number, number, number, number] => {
  const t = (deg * Math.PI) / 180
  return [Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t)]
}
const reflection = (deg: number): [number, number, number, number] => {
  const t = (2 * deg * Math.PI) / 180
  return [Math.cos(t), Math.sin(t), Math.sin(t), -Math.cos(t)]
}

// ---------------------------------------------------------------------------
// symmetry

/** 'faces': a 3D object's lines repeat on every matching face (handled in object3d.ts) */
export type SymmetryMode = 'off' | 'mirror-x' | 'mirror-y' | 'mirror-xy' | 'radial' | 'faces'
export type Symmetry = { mode: SymmetryMode; count: number; mirror: boolean }

/** Every copy a line gets, identity first. mirror-x mirrors left↔right (across the vertical centre line). */
export function symmetryTransforms(s: Symmetry, c: Pt): Affine[] {
  switch (s.mode) {
    case 'off':
    case 'faces':
      return [IDENTITY]
    case 'mirror-x':
      return [IDENTITY, aboutCenter(c, reflection(90))]
    case 'mirror-y':
      return [IDENTITY, aboutCenter(c, reflection(0))]
    case 'mirror-xy':
      return [IDENTITY, aboutCenter(c, reflection(90)), aboutCenter(c, reflection(0)), aboutCenter(c, rotation(180))]
    case 'radial': {
      const n = Math.max(2, Math.min(64, Math.round(s.count)))
      const out: Affine[] = []
      for (let k = 0; k < n; k++) out.push(k === 0 ? IDENTITY : aboutCenter(c, rotation((360 * k) / n)))
      // kaleidoscope: also mirror across the first spoke (straight up from the centre) and rotate that
      if (s.mirror) for (let k = 0; k < n; k++) out.push(aboutCenter(c, mulLin(rotation((360 * k) / n), reflection(-90))))
      return out
    }
  }
}
const mulLin = (m: [number, number, number, number], n: [number, number, number, number]): [number, number, number, number] => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
]

export type SymmetryGuides = {
  /** where copies flip over: whole lines through the centre */
  mirrors: [Pt, Pt][]
  /** where a copy is only turned: lines out from the centre */
  turns: [Pt, Pt][]
}

/** The lines to show for a symmetry setting on a w × h panel. Mirror lines reach `past` beyond it at each end. */
export function symmetryGuides(s: Symmetry, w: number, h: number, past = 0): SymmetryGuides {
  const out = (deg: number, extra: number): Pt => {
    const t = (deg * Math.PI) / 180
    const [x, y] = [Math.cos(t), Math.sin(t)].map((v) => (Math.abs(v) < 1e-12 ? 0 : v))
    const r = Math.min(x ? w / 2 / Math.abs(x) : Infinity, y ? h / 2 / Math.abs(y) : Infinity) + extra
    return P(w / 2 + x * r, h / 2 + y * r)
  }
  const mirror = (deg: number): [Pt, Pt] => [out(deg, past), out(deg + 180, past)]
  switch (s.mode) {
    case 'off':
    case 'faces':
      return { mirrors: [], turns: [] }
    case 'mirror-x':
      return { mirrors: [mirror(-90)], turns: [] }
    case 'mirror-y':
      return { mirrors: [mirror(0)], turns: [] }
    case 'mirror-xy':
      return { mirrors: [mirror(-90), mirror(0)], turns: [] }
    case 'radial': {
      const n = Math.max(2, Math.min(64, Math.round(s.count)))
      const each = <T,>(f: (k: number) => T) => Array.from({ length: n }, (_, k) => f(k))
      // with mirroring, there is a mirror line on every copy and one between each two; each runs right across
      return s.mirror ? { mirrors: each((k) => mirror(-90 + (180 * k) / n)), turns: [] } : { mirrors: [], turns: each((k) => [P(w / 2, h / 2), out(-90 + (360 * k) / n, 0)]) }
    }
  }
}

const near = (a: Pt, b: Pt, tol: number) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol

/** Same geometry, either direction (a straight cubic matches a straight line). */
export function sameLine(a: LeadLine, b: LeadLine, tol = 1e-6): boolean {
  const fwd = near(a.p0, b.p0, tol) && near(a.p1, b.p1, tol)
  const rev = near(a.p0, b.p1, tol) && near(a.p1, b.p0, tol)
  if (!fwd && !rev) return false
  if (!isCurve(a) && !isCurve(b)) return true
  // compare the shapes, not the parametrisation
  const t2 = Math.max(tol * 10, 1e-5)
  for (const t of [0.2, 0.4, 0.5, 0.6, 0.8]) {
    if (nearestOnLine(b, pointAt(a, t)).d > t2) return false
    if (nearestOnLine(a, pointAt(b, t)).d > t2) return false
  }
  return true
}

/** True if every sample along `l` lies on one of `others` (so adding `l` would draw over existing lead). */
export function coveredBy(l: LeadLine, others: LeadLine[], tol = 2e-3): boolean {
  if (!others.length) return false
  const minX = Math.min(l.p0.x, l.p1.x, l.c1?.x ?? Infinity, l.c2?.x ?? Infinity) - tol
  const maxX = Math.max(l.p0.x, l.p1.x, l.c1?.x ?? -Infinity, l.c2?.x ?? -Infinity) + tol
  const minY = Math.min(l.p0.y, l.p1.y, l.c1?.y ?? Infinity, l.c2?.y ?? Infinity) - tol
  const maxY = Math.max(l.p0.y, l.p1.y, l.c1?.y ?? -Infinity, l.c2?.y ?? -Infinity) + tol
  const cands = others.filter((o) => {
    const ox0 = Math.min(o.p0.x, o.p1.x, o.c1?.x ?? Infinity, o.c2?.x ?? Infinity)
    const ox1 = Math.max(o.p0.x, o.p1.x, o.c1?.x ?? -Infinity, o.c2?.x ?? -Infinity)
    const oy0 = Math.min(o.p0.y, o.p1.y, o.c1?.y ?? Infinity, o.c2?.y ?? Infinity)
    const oy1 = Math.max(o.p0.y, o.p1.y, o.c1?.y ?? -Infinity, o.c2?.y ?? -Infinity)
    return ox1 >= minX && ox0 <= maxX && oy1 >= minY && oy0 <= maxY
  })
  if (!cands.length) return false
  for (let i = 0; i <= 10; i++) {
    const p = pointAt(l, i / 10)
    if (!cands.some((o) => nearestOnLine(o, p).d <= tol)) return false
  }
  return true
}

/** Remove lines that duplicate (or lie entirely along) an earlier line or one in `existing`. */
export function dedupeLines(lines: LeadLine[], existing: LeadLine[] = [], tol = 1e-6): LeadLine[] {
  const kept: LeadLine[] = []
  const key = (p: Pt) => `${Math.round(p.x / 0.01)},${Math.round(p.y / 0.01)}`
  const index = new Map<string, LeadLine[]>()
  const addIdx = (l: LeadLine) => {
    for (const k of [key(l.p0), key(l.p1)]) {
      const list = index.get(k) ?? []
      list.push(l)
      index.set(k, list)
    }
  }
  existing.forEach(addIdx)
  for (const l of lines) {
    if (near(l.p0, l.p1, tol) && !isCurve(l)) continue
    const cands = index.get(key(l.p0)) ?? []
    if (cands.some((o) => sameLine(o, l, tol))) continue
    if (coveredBy(l, [...existing, ...kept], Math.max(tol, 2e-3))) continue
    kept.push(l)
    addIdx(l)
  }
  return kept
}

/**
 * The copies symmetry adds for newly drawn lines: transformed, kept inside the
 * panel, and without any that would draw over existing lead. A straight line
 * drawn to the panel edge reaches the edge in every copy (radial copies of a
 * line to the top edge would otherwise stop short of the sides).
 */
export function symmetricCopies(lines: LeadLine[], s: Symmetry, W: number, H: number, existing: LeadLine[], id: IdFn, panel?: Panel): LeadLine[] {
  const ms = symmetryTransforms(s, P(W / 2, H / 2)).slice(1)
  if (!ms.length) return []
  if (panel && !panel.rect) return shapedCopies(lines, ms, panel, existing, id)
  const onBorder = (p: Pt) => Math.abs(p.x) < 1e-6 || Math.abs(p.y) < 1e-6 || Math.abs(p.x - W) < 1e-6 || Math.abs(p.y - H) < 1e-6
  const copies: LeadLine[] = []
  for (const m of ms)
    for (const l of lines) {
      let c = transformLine(l, m, id())
      if (!isCurve(c)) {
        if (onBorder(l.p1) && !onBorder(c.p1)) c = { ...c, p1: toBorder(c.p0, c.p1, W, H) }
        if (onBorder(l.p0) && !onBorder(c.p0)) c = { ...c, p0: toBorder(c.p1, c.p0, W, H) }
      }
      copies.push(c)
    }
  const inside = clipLinesToRect(copies, { x0: 0, y0: 0, x1: W, y1: H }, 'inside', id)
  return dedupeLines(inside, [...existing, ...lines])
}

function edgeDist(panel: Panel, p: Pt): { point: Pt; d: number } {
  let best = { point: p, d: Infinity }
  for (const l of panel.lines) {
    const n = nearestOnLine(l, p)
    if (n.d < best.d) best = { point: n.point, d: n.d }
  }
  return best
}

/** Extend the ray from a through b to the panel's (shaped) edge; b if the edge comes first. */
export function toEdge(a: Pt, b: Pt, panel: Panel): Pt {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return b
  const hits: { point: Pt; t: number }[] = []
  let from = a
  let travelled = 0
  // every crossing along the ray, so a start outside a concave part still works
  for (let k = 0; k < 8; k++) {
    const h = rayCast(from, { x: dx / len, y: dy / len }, panel.polys, 1e-7)
    if (!h) break
    travelled += h.t
    hits.push({ point: h.point, t: travelled })
    from = h.point
  }
  const beyond = hits.find((h) => h.t > len - 1e-6)
  if (!beyond) return b
  return edgeDist(panel, beyond.point).point
}

function shapedCopies(lines: LeadLine[], ms: Affine[], panel: Panel, existing: LeadLine[], id: IdFn): LeadLine[] {
  const onBorder = (p: Pt) => edgeDist(panel, p).d < 1e-5
  const copies: LeadLine[] = []
  for (const m of ms)
    for (const l of lines) {
      let c = transformLine(l, m, id())
      if (!isCurve(c)) {
        if (onBorder(l.p1) && !onBorder(c.p1)) c = { ...c, p1: toEdge(c.p0, c.p1, panel) }
        if (onBorder(l.p0) && !onBorder(c.p0)) c = { ...c, p0: toEdge(c.p1, c.p0, panel) }
      }
      copies.push(c)
    }
  return dedupeLines(clipLinesToPanel(copies, panel, 'inside', id), [...existing, ...lines])
}

/**
 * Cut lines where they cross the panel's outline and keep the parts inside (or
 * outside). Parts lying along the outline are dropped; cut ends land exactly on it.
 */
export function clipLinesToPanel(lines: LeadLine[], panel: Panel, keep: 'inside' | 'outside', id: IdFn): LeadLine[] {
  if (panel.rect) return clipLinesToRect(lines, { x0: 0, y0: 0, x1: panel.width, y1: panel.height }, keep, id)
  const inside = (p: Pt) => panel.polys.some((q) => pointInPolygon(p, q))
  const out: LeadLine[] = []
  for (const l of lines) {
    const approxLen = Math.hypot(l.p1.x - l.p0.x, l.p1.y - l.p0.y) + (l.c1 ? Math.hypot(l.c1.x - l.p0.x, l.c1.y - l.p0.y) + Math.hypot(l.p1.x - l.c2!.x, l.p1.y - l.c2!.y) : 0)
    const N = Math.max(16, Math.min(400, Math.ceil(approxLen / 0.03)))
    const ts: number[] = []
    let prevT = 0
    let prevIn = inside(pointAt(l, 0))
    for (let i = 1; i <= N; i++) {
      const t = i / N
      const now = inside(pointAt(l, t))
      if (now !== prevIn) {
        let lo = prevT
        let hi = t
        for (let k = 0; k < 40; k++) {
          const m = (lo + hi) / 2
          if (inside(pointAt(l, m)) === prevIn) lo = m
          else hi = m
        }
        ts.push((lo + hi) / 2)
      }
      prevT = t
      prevIn = now
    }
    for (const part of splitLineAt(l, ts, id)) {
      const samples = [0.5, 0.3, 0.7, 0.1, 0.9].map((t) => pointAt(part, t))
      const off = samples.find((q) => edgeDist(panel, q).d > 1e-4)
      if (!off) continue // runs along the outline
      if ((keep === 'inside') !== inside(off)) continue
      const snap = (q: Pt) => {
        const e = edgeDist(panel, q)
        return e.d < 3e-3 ? e.point : q
      }
      out.push({ ...part, p0: snap(part.p0), p1: snap(part.p1) })
    }
  }
  return out
}

/** Extend the ray from a through b until it meets the panel edge. */
function toBorder(a: Pt, b: Pt, W: number, H: number): Pt {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t = Infinity
  if (dx > 1e-12) t = Math.min(t, (W - a.x) / dx)
  if (dx < -1e-12) t = Math.min(t, -a.x / dx)
  if (dy > 1e-12) t = Math.min(t, (H - a.y) / dy)
  if (dy < -1e-12) t = Math.min(t, -a.y / dy)
  if (!Number.isFinite(t) || t < 1) return b
  const p = { x: a.x + dx * t, y: a.y + dy * t }
  return { x: Math.abs(p.x) < 1e-9 ? 0 : Math.abs(p.x - W) < 1e-9 ? W : p.x, y: Math.abs(p.y) < 1e-9 ? 0 : Math.abs(p.y - H) < 1e-9 ? H : p.y }
}

// ---------------------------------------------------------------------------
// clipping lines to a rectangle

export type RectBox = { x0: number; y0: number; x1: number; y1: number }

function cubicCoord(l: LeadLine, axis: 'x' | 'y'): [number, number, number, number] {
  return [l.p0[axis], l.c1![axis], l.c2![axis], l.p1[axis]]
}

/** Parameters in (0, 1) where a cubic's coordinate crosses v. */
function cubicCrossings(c: [number, number, number, number], v: number): number[] {
  const f = (t: number) => {
    const m = 1 - t
    return m * m * m * c[0] + 3 * m * m * t * c[1] + 3 * m * t * t * c[2] + t * t * t * c[3] - v
  }
  const N = 64
  const out: number[] = []
  let ta = 0
  let fa = f(0)
  for (let i = 1; i <= N; i++) {
    const tb = i / N
    const fb = f(tb)
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      let lo = ta
      let hi = tb
      let flo = fa
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2
        const fm = f(mid)
        if ((flo < 0 && fm < 0) || (flo > 0 && fm > 0)) {
          lo = mid
          flo = fm
        } else hi = mid
      }
      out.push((lo + hi) / 2)
    }
    ta = tb
    fa = fb
  }
  return out
}

/** Split a line at several parameters (sorted, in (0,1)). */
export function splitLineAt(l: LeadLine, ts: number[], id: IdFn): LeadLine[] {
  const sorted = [...new Set(ts)].filter((t) => t > 1e-9 && t < 1 - 1e-9).sort((a, b) => a - b)
  const out: LeadLine[] = []
  let rest = l
  let start = 0
  for (const t of sorted) {
    const local = (t - start) / (1 - start)
    const [a, b] = splitLine(rest, local, id(), id())
    out.push(a)
    rest = b
    start = t
  }
  out.push(sorted.length ? rest : l)
  return out
}


/**
 * Cut lines at a rectangle's edges and keep the parts inside (or outside).
 * Parts lying on the rectangle's edge itself are dropped either way.
 */
export function clipLinesToRect(lines: LeadLine[], r: RectBox, keep: 'inside' | 'outside', id: IdFn): LeadLine[] {
  const eps = 1e-7
  const out: LeadLine[] = []
  for (const l of lines) {
    const ts: number[] = []
    for (const [axis, v] of [
      ['x', r.x0],
      ['x', r.x1],
      ['y', r.y0],
      ['y', r.y1],
    ] as const) {
      if (isCurve(l)) ts.push(...cubicCrossings(cubicCoord(l, axis), v))
      else {
        const a = l.p0[axis]
        const b = l.p1[axis]
        if ((a - v) * (b - v) < 0) ts.push((v - a) / (b - a))
      }
    }
    // only crossings that actually lie on the rectangle's boundary
    const onEdge = ts.filter((t) => {
      const p = pointAt(l, t)
      return p.x >= r.x0 - eps && p.x <= r.x1 + eps && p.y >= r.y0 - eps && p.y <= r.y1 + eps
    })
    for (const part of splitLineAt(l, onEdge, id)) {
      const m = pointAt(part, 0.5)
      const strictlyIn = m.x > r.x0 + eps && m.x < r.x1 - eps && m.y > r.y0 + eps && m.y < r.y1 - eps
      const onBoundary = !strictlyIn && m.x >= r.x0 - eps && m.x <= r.x1 + eps && m.y >= r.y0 - eps && m.y <= r.y1 + eps
      if (onBoundary) {
        // a part running along the edge (e.g. the old panel border) is dropped; a part that just touches is judged by a second sample
        const q = pointAt(part, 0.3)
        const qIn = q.x > r.x0 + eps && q.x < r.x1 - eps && q.y > r.y0 + eps && q.y < r.y1 - eps
        const alongEdge = [0.1, 0.3, 0.7, 0.9].every((t) => {
          const s = pointAt(part, t)
          return Math.abs(s.x - r.x0) < 1e-6 || Math.abs(s.x - r.x1) < 1e-6 || Math.abs(s.y - r.y0) < 1e-6 || Math.abs(s.y - r.y1) < 1e-6
        })
        if (alongEdge) continue
        if ((keep === 'inside') === qIn) out.push(snapEnds(part, r))
        continue
      }
      if ((keep === 'inside') === strictlyIn) out.push(snapEnds(part, r))
    }
  }
  return out
}

/** Put cut ends exactly on the rectangle's edge so they attach cleanly. */
function snapEnds(l: LeadLine, r: RectBox): LeadLine {
  const s = (p: Pt): Pt => {
    const q = { ...p }
    for (const v of [r.x0, r.x1]) if (Math.abs(q.x - v) < 1e-6) q.x = v
    for (const v of [r.y0, r.y1]) if (Math.abs(q.y - v) < 1e-6) q.y = v
    return q
  }
  return { ...l, p0: s(l.p0), p1: s(l.p1) }
}

// ---------------------------------------------------------------------------
// border

export type BorderDesign = 'fit' | 'clip' | 'keep'

/**
 * Lines for a border band `width` in from the panel edge, with square or
 * mitred corners (so the band is never one ring-shaped piece), and what to do
 * with the lines already drawn: shrink them to fit inside, cut them at the
 * border, or leave them crossing it.
 */
export function addBorder(
  W: number,
  H: number,
  lines: LeadLine[],
  width: number,
  corners: 'square' | 'mitre',
  design: BorderDesign,
  id: IdFn,
): { lines: LeadLine[]; map?: (p: Pt) => Pt; inner: RectBox } {
  const b = Math.max(0.05, Math.min(width, Math.min(W, H) / 2 - 0.05))
  const inner: RectBox = { x0: b, y0: b, x1: W - b, y1: H - b }
  let kept = lines
  let map: ((p: Pt) => Pt) | undefined
  if (design === 'clip') kept = clipLinesToRect(lines, inner, 'inside', id)
  else if (design === 'fit') {
    const sx = (W - 2 * b) / W
    const sy = (H - 2 * b) / H
    map = (p: Pt) => ({ x: b + p.x * sx, y: b + p.y * sy })
    kept = lines.map((l) => {
      const nl: LeadLine = { ...l, p0: map!(l.p0), p1: map!(l.p1) }
      if (isCurve(l)) {
        nl.c1 = map!(l.c1!)
        nl.c2 = map!(l.c2!)
      }
      return nl
    })
  }
  const frame = rectLines(P(inner.x0, inner.y0), P(inner.x1, inner.y1), id)
  const extra: LeadLine[] = []
  if (corners === 'mitre')
    for (const [cx, cy, ex, ey] of [
      [inner.x0, inner.y0, 0, 0],
      [inner.x1, inner.y0, W, 0],
      [inner.x1, inner.y1, W, H],
      [inner.x0, inner.y1, 0, H],
    ])
      extra.push({ id: id(), p0: P(cx, cy), p1: P(ex, ey) })
  else
    for (const [cx, cy, ex, ey] of [
      [inner.x0, inner.y0, 0, 0],
      [inner.x1, inner.y0, W, 0],
      [inner.x1, inner.y1, W, H],
      [inner.x0, inner.y1, 0, H],
    ])
      extra.push({ id: id(), p0: P(cx, cy), p1: P(ex, cy) }, { id: id(), p0: P(cx, cy), p1: P(cx, ey) })
  return { lines: [...kept, ...dedupeLines([...frame, ...extra], kept)], map, inner }
}

/**
 * Fit existing lines to a new panel outline: straight lines that ended on the
 * old edge are stretched to the new one, then everything is cut at the new edge.
 */
export function refitLines(lines: LeadLine[], from: Panel, to: Panel, id: IdFn): LeadLine[] {
  const onOld = (p: Pt) => edgeDist(from, p).d < 1e-4
  const onNew = (p: Pt) => edgeDist(to, p).d < 1e-4
  const inNew = (p: Pt) => (to.rect ? p.x > 0 && p.y > 0 && p.x < to.width && p.y < to.height : to.polys.some((q) => pointInPolygon(p, q)))
  const stretched = lines.map((l) => {
    if (isCurve(l)) return l
    let c = l
    if (onOld(l.p1) && !onNew(l.p1) && inNew(l.p1)) c = { ...c, p1: toEdge(c.p0, c.p1, to) }
    if (onOld(l.p0) && !onNew(l.p0) && inNew(l.p0)) c = { ...c, p0: toEdge(c.p1, c.p0, to) }
    return c
  })
  return clipLinesToPanel(stretched, to, 'inside', id)
}
