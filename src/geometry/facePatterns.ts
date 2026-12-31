/**
 * Lead laid on one face of a 3D object: ready-made patterns that fill it, and
 * shapes drawn on it. Everything is worked out the way up the face is seen
 * (up on the object is up in the pattern) and returned in layout coordinates.
 */
import type { LeadLine, Object3D, ObjectFace, Pt } from '../model/types'
import { flattenLine } from './bezier'
import { splitByFace } from './camera3d'
import { faceNormal, facePanel, faceTo3D, matchingFaceMaps } from './object3d'
import { DEFAULT_MOTIF, isMotif, motif, placeMotif, type MotifKind, type MotifOptions } from './motifs'
import { offsetPolygon } from './offset'
import { centroid, pointInPolygon } from './polygon'
import { applyAffine, clipLinesToPanel, dedupeLines, ellipseLines, KAPPA, polygonLines, rectLines, shapeFromDrag, starLines, type Affine } from './shapes'
import { closestOnSegment, dist } from './vec'

type IdFn = () => string
const P = (x: number, y: number): Pt => ({ x, y })

export type FacePatternKind = 'grid' | 'diamonds' | 'bricks' | 'stripes' | 'waves' | 'scales' | 'petals' | 'ogee' | 'vine' | 'flowers' | 'flower' | 'sunburst' | 'medallion' | 'border' | 'plain'
export type FacePattern = {
  kind: FacePatternKind
  /** about how wide each piece is, inches */
  size: number
  /** sunburst: how many rays */
  rays: number
  /** sunburst: where they spread from */
  from: 'middle' | 'bottom'
  /** sunburst and medallion: the middle, as a part of the room there is */
  middle: number
  stripes: 'up' | 'across' | 'slant'
  /** flowers and leaves */
  motif: MotifOptions
  /** a border round any pattern */
  border: boolean
  /** its width, inches */
  borderWidth: number
}

export const FACE_PATTERNS: { id: FacePatternKind; label: string }[] = [
  { id: 'grid', label: 'Squares' },
  { id: 'diamonds', label: 'Diamonds' },
  { id: 'bricks', label: 'Bricks' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'waves', label: 'Waves' },
  { id: 'scales', label: 'Scales' },
  { id: 'petals', label: 'Petals' },
  { id: 'ogee', label: 'Ogee' },
  { id: 'vine', label: 'Vine' },
  { id: 'flowers', label: 'Flowers' },
  { id: 'flower', label: 'One flower' },
  { id: 'sunburst', label: 'Sunburst' },
  { id: 'medallion', label: 'Medallion' },
  { id: 'border', label: 'Border' },
  { id: 'plain', label: 'Plain' },
]

export const DEFAULT_PATTERN: FacePattern = { kind: 'diamonds', size: 1.5, rays: 12, from: 'middle', middle: 0.4, stripes: 'up', motif: DEFAULT_MOTIF, border: false, borderWidth: 0.5 }

/** Patterns made of pieces of a size, and those with a middle. */
export const TILED: FacePatternKind[] = ['grid', 'diamonds', 'bricks', 'stripes', 'waves', 'scales', 'petals', 'ogee', 'vine', 'flowers']

export type PatternScope = 'one' | 'match' | 'sides' | 'all'

/** The faces a pattern goes on when `face` is clicked. */
export function patternFaces(o: Object3D, face: number, scope: PatternScope): number[] {
  if (scope === 'one') return [face]
  if (scope === 'match') return [face, ...matchingFaceMaps(o, face).map((m) => m.face)]
  const all = o.faces.map((_, i) => i)
  return scope === 'all' ? all : all.filter((i) => i === face || Math.abs(faceNormal(o.faces[i].xyz)[1]) < 0.7)
}

/** Turn from the face's own upright axes (x right, y down as seen from outside) to the layout. */
export function uprightAxes(f: ObjectFace): Affine {
  const to3 = faceTo3D(f)
  const o = to3(P(0, 0)), x = to3(P(1, 0)), y = to3(P(0, 1))
  let u = P(x[1] - o[1], y[1] - o[1])
  if (Math.hypot(u.x, u.y) < 0.1) {
    // lying flat: square to its longest edge, with the back of the object up
    let best = 0
    f.net.forEach((a, i) => {
      const b = f.net[(i + 1) % f.net.length], l = dist(a, b)
      if (l > best + 1e-6) {
        best = l
        u = P(b.y - a.y, a.x - b.x)
      }
    })
    if (u.x * (x[2] - o[2]) + u.y * (y[2] - o[2]) > 0) u = P(-u.x, -u.y)
  }
  const l = Math.hypot(u.x, u.y)
  u = P(u.x / l, u.y / l)
  return [-u.y, u.x, -u.x, -u.y, 0, 0]
}

const inverse = (m: Affine): Affine => [m[0], m[2], m[1], m[3], 0, 0]
const turn = (l: LeadLine, m: Affine): LeadLine => ({ ...l, p0: applyAffine(m, l.p0), p1: applyAffine(m, l.p1), ...(l.c1 ? { c1: applyAffine(m, l.c1), c2: applyAffine(m, l.c2!) } : {}) })

/** Corners only: points part-way along a straight edge left out. */
function corners(poly: Pt[]): Pt[] {
  return poly.filter((b, i) => {
    const a = poly[(i + poly.length - 1) % poly.length], c = poly[(i + 1) % poly.length]
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    return Math.abs(cr) > 1e-4 * dist(a, b) * dist(b, c)
  })
}

const edgeGap = (poly: Pt[], p: Pt) => Math.min(...poly.map((a, i) => closestOnSegment(p, a, poly[(i + 1) % poly.length]).d))

/** The middle of a face: its centre, or the roomiest spot when the centre is outside it. */
function middleOf(poly: Pt[]): Pt {
  const c = centroid(poly)
  if (pointInPolygon(c, poly)) return c
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  let best = poly[0], room = -1
  for (let i = 1; i < 24; i++)
    for (let j = 1; j < 24; j++) {
      const p = P(x0 + ((x1 - x0) * i) / 24, y0 + ((y1 - y0) * j) / 24)
      if (!pointInPolygon(p, poly)) continue
      const d = edgeGap(poly, p)
      if (d > room) {
        room = d
        best = p
      }
    }
  return best
}

const panelFor = (poly: Pt[], id: IdFn) => facePanel({ net: poly } as ObjectFace, id)

/** The lead lines of a pattern filling a face. */
export function facePattern(f: ObjectFace, s: FacePattern, id: IdFn): LeadLine[] {
  if (s.kind === 'plain') return []
  const m = uprightAxes(f)
  const outer = f.net.map((q) => applyAffine(inverse(m), q))
  const out: LeadLine[] = []
  let poly = outer
  if (s.border || s.kind === 'border') {
    const ring = corners(outer)
    const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y)
    // on a small face the border gives way before it fills it
    let w = Math.min(Math.max(0.125, s.borderWidth), Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.3)
    const sign = signOf(ring)
    let inner: Pt[] | null = null
    for (let k = 0; k < 6 && !inner; k++, w /= 1.5) {
      const r = offsetPolygon(ring, sign * w)
      if (r && r.length === ring.length && r.every((p) => pointInPolygon(p, ring))) inner = r
    }
    if (inner) {
      inner.forEach((p, i) => out.push({ id: id(), p0: p, p1: inner![(i + 1) % inner!.length] }, { id: id(), p0: p, p1: ring[i] }))
      poly = inner
    }
  }
  if (s.kind !== 'border') out.push(...clipLinesToPanel(fill(poly, s, id), panelFor(poly, id), 'inside', id))
  return dedupeLines(out).map((l) => turn(l, m))
}

const signOf = (p: Pt[]) => (p.reduce((a, q, i) => a + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0) >= 0 ? 1 : -1)

function fill(poly: Pt[], s: FacePattern, id: IdFn): LeadLine[] {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const w = x1 - x0, h = y1 - y0
  const size = Math.max(0.25, s.size)
  const parts = (len: number, each: number) => Math.max(1, Math.min(60, Math.round(len / each)))
  const out: LeadLine[] = []
  const line = (a: Pt, b: Pt) => void out.push({ id: id(), p0: a, p1: b })
  switch (s.kind) {
    case 'grid': {
      const n = parts(w, size), k = parts(h, size)
      for (let i = 1; i < n; i++) line(P(x0 + (w * i) / n, y0), P(x0 + (w * i) / n, y1))
      for (let j = 1; j < k; j++) line(P(x0, y0 + (h * j) / k), P(x1, y0 + (h * j) / k))
      break
    }
    case 'diamonds': {
      const n = parts(w, size), k = parts(h, size * 1.5)
      const cw = w / n, ch = h / k
      const at = (u: number, v: number) => P(x0 + u * cw, y0 + v * ch)
      // u + v = c and u - v = c, across the whole box
      for (let c = 1; c < n + k; c++) line(at(Math.max(0, c - k), Math.min(k, c)), at(Math.min(n, c), Math.max(0, c - n)))
      for (let c = 1 - k; c < n; c++) line(at(Math.max(0, c), Math.max(0, -c)), at(Math.min(n, c + k), Math.min(k, n - c)))
      break
    }
    case 'bricks': {
      const n = parts(w, size), k = parts(h, size / 2)
      for (let j = 0; j < k; j++) {
        const a = y0 + (h * j) / k, b = y0 + (h * (j + 1)) / k
        if (j) line(P(x0, a), P(x1, a))
        for (let i = j % 2 ? 0.5 : 1; i < n; i++) line(P(x0 + (w * i) / n, a), P(x0 + (w * i) / n, b))
      }
      break
    }
    case 'stripes': {
      if (s.stripes === 'up') for (let i = 1, n = parts(w, size); i < n; i++) line(P(x0 + (w * i) / n, y0), P(x0 + (w * i) / n, y1))
      else if (s.stripes === 'across') for (let i = 1, n = parts(h, size); i < n; i++) line(P(x0, y0 + (h * i) / n), P(x1, y0 + (h * i) / n))
      else for (let i = 1, n = parts((w + h) / Math.SQRT2, size), d = (w + h) / n; i < n; i++) line(P(x0 + d * i, y0), P(x0 + d * i - h, y1))
      break
    }
    case 'waves': {
      const n = parts(h, size), k = Math.max(2, parts(w, size * 1.5))
      const step = w / k, lift = ((h / n) * 0.3) / 0.75
      for (let j = 1; j < n; j++) {
        const y = y0 + (h * j) / n
        for (let i = 0; i < k; i++) {
          const x = x0 + i * step, d = i % 2 ? lift : -lift
          out.push({ id: id(), p0: P(x, y), c1: P(x + step * 0.3642, y + d), c2: P(x + step * 0.6358, y + d), p1: P(x + step, y) })
        }
      }
      break
    }
    case 'scales': {
      // rows of rounds, each hanging between the two above it
      const n = parts(w, size), cw = w / n, k = parts(h, cw / 2), ch = h / k
      for (let j = 0; j < k; j++)
        for (let i = j % 2 ? -1 : 0; i < n; i++) {
          const x = x0 + (i + (j % 2 ? 0.5 : 0)) * cw, y = y0 + j * ch, a = P(x, y), b = P(x + cw / 2, y + ch), c = P(x + cw, y)
          out.push({ id: id(), p0: a, c1: P(a.x, y + ch * KAPPA), c2: P(b.x - (cw / 2) * KAPPA, b.y), p1: b }, { id: id(), p0: b, c1: P(b.x + (cw / 2) * KAPPA, b.y), c2: P(c.x, y + ch * KAPPA), p1: c })
        }
      break
    }
    case 'petals': {
      // four petals meeting at every corner of a grid
      const n = parts(w, size * 1.4), k = parts(h, size * 1.4), cw = w / n, ch = h / k
      const lens = (a: Pt, b: Pt) => {
        const dx = b.x - a.x, dy = b.y - a.y, f = 0.12 + 0.2 * s.motif.full
        for (const q of [f, -f]) out.push({ id: id(), p0: a, c1: P(a.x + dx * 0.27 - dy * q, a.y + dy * 0.27 + dx * q), c2: P(a.x + dx * 0.73 - dy * q, a.y + dy * 0.73 + dx * q), p1: b })
      }
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= k; j++) {
          if (i < n) lens(P(x0 + i * cw, y0 + j * ch), P(x0 + (i + 1) * cw, y0 + j * ch))
          if (j < k) lens(P(x0 + i * cw, y0 + j * ch), P(x0 + i * cw, y0 + (j + 1) * ch))
        }
      break
    }
    case 'ogee': {
      // upright waves that touch their neighbours, first one side, then the other
      const n = parts(w, size * 1.2), k = Math.max(2, parts(h, size)), cw = w / n, ch = h / k
      for (let i = 0; i <= n; i++)
        for (let j = 0; j < k; j++) {
          const lean = (i + j) % 2 ? cw / 2 : -cw / 2
          const a = P(x0 + i * cw + lean, y0 + j * ch), b = P(x0 + i * cw - lean, y0 + (j + 1) * ch)
          out.push({ id: id(), p0: a, c1: P(a.x, a.y + ch * 0.45), c2: P(b.x, b.y - ch * 0.45), p1: b })
        }
      break
    }
    case 'vine': {
      // stems up the face, with leaves whose tips meet the next stem's
      const n = parts(w, size * 2), k = parts(h, size), cw = w / n, ch = h / k
      const r = Math.min(cw * 0.42, ch * 0.9) / 2
      for (let i = 0; i < n; i++) {
        const x = x0 + (i + 0.5) * cw, way = i % 2 ? -1 : 1
        for (let j = 0; j < k; j++) {
          const a = P(x, y1 - j * ch), b = P(x, y1 - (j + 1) * ch), side = (j % 2 ? -1 : 1) * way
          const m = P(x + side * cw * 0.05, (a.y + b.y) / 2), v = ch * 0.17
          out.push({ id: id(), p0: a, c1: P(x - side * cw * 0.05, a.y - v), c2: P(m.x, m.y + v), p1: m }, { id: id(), p0: m, c1: P(m.x, m.y - v), c2: P(x - side * cw * 0.05, b.y + v), p1: b })
          const leaf = placeMotif(motif('leaf', s.motif, id), P(m.x + side * r, m.y), r, side > 0 ? 0 : Math.PI)
          out.push(...leaf.lines)
          line(P(m.x + side * 2 * r, m.y), P(x + (side * cw) / 2, m.y))
        }
      }
      break
    }
    case 'flowers': {
      const n = parts(w, size * 2.2), k = parts(h, size * 2.2), cw = w / n, ch = h / k, r = Math.min(cw, ch) * 0.44
      const petals = s.motif.petals > 6 ? 8 : 4
      for (let i = 0; i < n; i++)
        for (let j = 0; j < k; j++) {
          const c = P(x0 + (i + 0.5) * cw, y0 + (j + 0.5) * ch)
          const f = placeMotif(motif('flower', { ...s.motif, petals }, id), c, r, -Math.PI / 2)
          out.push(...f.lines)
          f.tips.forEach((t, q) => {
            if (q % (petals / 4)) return
            const dx = Math.sign(Math.round((t.x - c.x) * 1e6)), dy = Math.sign(Math.round((t.y - c.y) * 1e6))
            line(t, P(dx ? c.x + (dx * cw) / 2 : t.x, dy ? c.y + (dy * ch) / 2 : t.y))
          })
        }
      break
    }
    case 'flower': {
      const c = middleOf(poly), r = edgeGap(poly, c) * Math.max(0.3, Math.min(0.95, s.middle + 0.3))
      const f = placeMotif(motif('flower', s.motif, id), c, r, -Math.PI / 2)
      out.push(...f.lines)
      for (const t of f.tips) {
        const d = dist(t, c)
        line(t, P(c.x + ((t.x - c.x) / d) * (w + h), c.y + ((t.y - c.y) / d) * (w + h)))
      }
      break
    }
    case 'sunburst':
    case 'medallion': {
      const burst = s.kind === 'sunburst', bottom = burst && s.from === 'bottom'
      let c = middleOf(poly), room = edgeGap(poly, c)
      if (bottom) {
        const low = poly.filter((p) => p.y > y1 - 0.05).map((p) => p.x)
        c = P((Math.min(...low) + Math.max(...low)) / 2, y1)
        room = Math.min(w / 2, h)
      }
      const r = room * Math.max(0.15, Math.min(0.9, s.middle))
      const far = w + h
      out.push(...tagged(ellipseLines(c, r, r, id), 1, id))
      const cs = corners(poly)
      const angles =
        burst || cs.length > 8
          ? Array.from({ length: burst ? Math.max(3, Math.round(s.rays)) : 8 }, (_, i, ) => (bottom ? -Math.PI + (Math.PI * (i + 1)) / (Math.round(s.rays) + 1) : -Math.PI / 2 + (2 * Math.PI * i) / (burst ? Math.max(3, Math.round(s.rays)) : 8)))
          : cs.map((p) => Math.atan2(p.y - c.y, p.x - c.x))
      for (const a of angles) line(P(c.x + r * Math.cos(a), c.y + r * Math.sin(a)), P(c.x + far * Math.cos(a), c.y + far * Math.sin(a)))
      break
    }
  }
  return out
}

/** Take the lead off a face. A line that runs on over other faces keeps the rest of itself. */
export function clearFace(lines: LeadLine[], o: Object3D, face: number, id: IdFn): LeadLine[] {
  return lines.flatMap((l) => {
    const on = splitByFace(o, l).map((p) => p.face)
    if (!on.includes(face)) return [l]
    return on.every((f) => f === face) ? [] : clipLinesToPanel([l], facePanel(o.faces[face], id), 'outside', id)
  })
}

/** Put a pattern on faces, in place of what's drawn there (or on top of it). */
export function applyPattern(lines: LeadLine[], o: Object3D, faces: number[], s: FacePattern, keep: boolean, id: IdFn): LeadLine[] {
  let out = lines
  for (const i of faces) {
    if (!keep || s.kind === 'plain') out = clearFace(out, o, i, id)
    out = [...out, ...dedupeLines(facePattern(o.faces[i], s, id), out)]
  }
  return out
}

/** Lines kept to one face, cut where they'd run off it. */
export const clipToFace = (lines: LeadLine[], o: Object3D, face: number, id: IdFn) => {
  const panel = facePanel(o.faces[face], id)
  return lines.flatMap((l) => clipLinesToPanel([l], panel, 'inside', id).map((x) => (l.part ? { ...x, part: l.part } : x)))
}

/** A curve from a to b, bent to pass by `via` half-way. */
export function bentLine(a: Pt, b: Pt, via: Pt, id: string): LeadLine {
  const q = P(2 * via.x - (a.x + b.x) / 2, 2 * via.y - (a.y + b.y) / 2)
  if (Math.abs((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) < 1e-3 * dist(a, b)) return { id, p0: a, p1: b }
  const to = (p: Pt) => P(p.x + ((q.x - p.x) * 2) / 3, p.y + ((q.y - p.y) * 2) / 3)
  return { id, p0: a, c1: to(a), c2: to(b), p1: b }
}

/** Mark lines as one shape: `each` lines, repeated round. */
function tagged(ls: LeadLine[], each: number, id: IdFn): LeadLine[] {
  const of = id()
  return ls.map((l, i) => ({ ...l, part: { of, k: i % each, turn: Math.floor(i / each), n: ls.length / each } }))
}

export type FaceShapeKind = 'circle' | 'rect' | 'polygon' | 'star' | MotifKind
export type FaceShape = { kind: FaceShapeKind; sides: number; motif: MotifOptions; /** run lead from it out to the edges, so it can be cut */ join: boolean }

/**
 * A shape drawn on a face from `a` to `b` (layout points): rectangles corner to
 * corner, the rest out from the middle. Joined, each point has a line on to the
 * next lead or the edge, so the glass round it isn't one piece with a hole.
 */
export function faceShape(o: Object3D, face: number, a: Pt, b: Pt, s: FaceShape, even: boolean, lines: LeadLine[], id: IdFn): LeadLine[] {
  const m = uprightAxes(o.faces[face]), back = inverse(m)
  const p = applyAffine(back, a), q = applyAffine(back, b)
  const r = dist(p, q)
  if (r < 0.05) return []
  let c = p, own: LeadLine[], tips: Pt[] | null = null
  if (s.kind === 'rect') {
    own = shapeFromDrag('rect', p, q, { sides: 4, innerRatio: 0.5, fromCenter: false, constrain: even }, id)
    if (!own.length) return []
    c = P((own[0].p0.x + own[1].p1.x) / 2, (own[0].p0.y + own[1].p1.y) / 2)
    own = tagged(rectLines(own[0].p0, own[1].p1, id), 2, id)
  } else if (s.kind === 'circle') own = tagged(ellipseLines(p, r, r, id), 1, id)
  else {
    let turnBy = Math.atan2(q.y - p.y, q.x - p.x)
    if (even) turnBy = Math.round(turnBy / (Math.PI / 12)) * (Math.PI / 12)
    if (isMotif(s.kind)) {
      const made = placeMotif(motif(s.kind, s.motif, id), p, r, turnBy)
      own = made.lines
      tips = made.tips
    } else own = s.kind === 'polygon' ? tagged(polygonLines(p, r, s.sides, turnBy, id), 1, id) : tagged(starLines(p, r, r * 0.45, s.sides, turnBy, id), 2, id)
  }
  const shape = clipToFace(own.map((l) => turn(l, m)), o, face, id)
  if (!s.join) return shape
  const net = o.faces[face].net
  const segs: [Pt, Pt][] = net.map((x, i) => [x, net[(i + 1) % net.length]])
  for (const l of lines) {
    const f = flattenLine(l, 0.001)
    for (let i = 1; i < f.length; i++) segs.push([f[i - 1], f[i]])
  }
  const mid = applyAffine(m, c)
  const out: LeadLine[] = []
  const of = own[0].part!.of
  const starts = tips ?? own.filter((_, i) => s.kind !== 'star' || i % 2 === 0).map((l) => l.p0)
  starts.forEach((t, k) => {
    const from = applyAffine(m, t)
    if (!pointInPolygon(from, net) || segs.some(([x, y]) => closestOnSegment(from, x, y).d < 0.02)) return
    const d = dist(from, mid)
    const end = firstHit(from, P((from.x - mid.x) / d, (from.y - mid.y) / d), segs)
    if (end) out.push({ id: id(), p0: from, p1: end, part: { of, k, turn: 0, n: 1, join: true } })
  })
  return [...shape, ...out]
}

/** A shape's been moved or sized: the lead joining it to the edge runs straight out from it again. */
export function rejoin(o: Object3D, face: number, lines: LeadLine[], edits: Map<string, LeadLine>, was: Pt, middle: Pt): Map<string, LeadLine> {
  const own = new Set([...edits.values()].flatMap((l) => (l.part ? [l.part.of] : [])))
  const net = o.faces[face].net
  const segs: [Pt, Pt][] = net.map((x, i) => [x, net[(i + 1) % net.length]])
  const near = lines.filter((l) => !(l.part && own.has(l.part.of)))
  for (const l of near) {
    const f = flattenLine(l, 0.001)
    for (let i = 1; i < f.length; i++) segs.push([f[i - 1], f[i]])
  }
  const out = new Map(edits)
  for (const l of lines) {
    if (!l.part?.join || !own.has(l.part.of)) continue
    // only lead still running straight out: one that's been changed by hand is left to follow
    const a = Math.atan2(l.p0.y - was.y, l.p0.x - was.x), b = Math.atan2(l.p1.y - l.p0.y, l.p1.x - l.p0.x)
    if (l.c1 || Math.cos(a - b) < 0.9995) continue
    const end = lines.find((x) => edits.has(x.id) && (dist(x.p0, l.p0) < 1e-3 || dist(x.p1, l.p0) < 1e-3))
    if (!end) continue
    const e = edits.get(end.id)!, from = dist(end.p0, l.p0) < 1e-3 ? e.p0 : e.p1, d = dist(from, middle)
    if (d < 1e-6) continue
    const u = P((from.x - middle.x) / d, (from.y - middle.y) / d)
    const to = pointInPolygon(from, net) ? firstHit(from, u, segs) : null
    // past the edge there's nothing to join; it's cut off with the rest
    out.set(l.id, { ...l, p0: from, p1: to ?? P(from.x + u.x * 0.02, from.y + u.y * 0.02) })
  }
  return out
}

function firstHit(p: Pt, d: Pt, segs: [Pt, Pt][]): Pt | null {
  let t = Infinity
  for (const [a, b] of segs) {
    const ex = b.x - a.x, ey = b.y - a.y
    const den = d.x * ey - d.y * ex
    if (Math.abs(den) < 1e-12) continue
    const k = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den
    const u = ((a.x - p.x) * d.y - (a.y - p.y) * d.x) / den
    if (k > 1e-6 && k < t && u > -1e-9 && u < 1 + 1e-9) t = k
  }
  return t < Infinity ? P(p.x + d.x * t, p.y + d.y * t) : null
}
