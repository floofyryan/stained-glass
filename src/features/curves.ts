/** What drawn shapes look like as straight lines (glass has straight edges here), and ways of changing them. */
import type { Mesh, Pt, Sketch, SketchCurve } from '../model/types'
import { faceVerts } from '../mesh/mesh'
import { newell, vdot, vsub } from '../mesh/v3'
import { samePlane, to2, to3 } from './frame'

const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k })
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x
const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const unit = (a: Pt): Pt => {
  const l = Math.hypot(a.x, a.y) || 1
  return { x: a.x / l, y: a.y / l }
}
const area = (p: Pt[]) => p.reduce((s, a, i) => s + cross(a, p[(i + 1) % p.length]), 0) / 2
const neat = (ps: Pt[], closed: boolean) => {
  const out = ps.filter((p, i) => !i || far(p, ps[i - 1]) > 1e-6)
  if (closed && out.length > 1 && far(out[0], out[out.length - 1]) <= 1e-6) out.pop()
  return out
}

export const isClosedCurve = (c: SketchCurve): boolean => (c.kind === 'offset' ? isClosedCurve(c.of) : c.kind === 'path' || c.kind === 'curve' ? c.closed : c.kind !== 'arc')

/** A drawn shape's corners (rectangles, polygons and slots run anticlockwise). */
export function curvePoints(c: SketchCurve): Pt[] {
  switch (c.kind) {
    case 'rect': return rounded([{ x: c.x - c.w / 2, y: c.y - c.h / 2 }, { x: c.x + c.w / 2, y: c.y - c.h / 2 }, { x: c.x + c.w / 2, y: c.y + c.h / 2 }, { x: c.x - c.w / 2, y: c.y + c.h / 2 }], true, c.round, c.sides)
    case 'poly': return Array.from({ length: c.sides }, (_, i) => {
      const a = ((c.turn + (360 * i) / c.sides) * Math.PI) / 180
      return { x: c.x + c.r * Math.cos(a), y: c.y + c.r * Math.sin(a) }
    })
    case 'path': return rounded(c.pts, c.closed, c.round, c.sides)
    case 'arc': return arcPoints(c.a, c.b, c.bulge, c.sides)
    case 'slot': {
      const d = unit(sub(c.b, c.a)), n = { x: -d.y, y: d.x }, r = c.w / 2
      const end = (at: Pt, s: number) => Array.from({ length: c.sides + 1 }, (_, i) => {
        const t = -Math.PI / 2 + (Math.PI * i) / c.sides
        return add(add(at, d, s * r * Math.cos(t)), n, s * r * Math.sin(t))
      })
      return neat([...end(c.b, 1), ...end(c.a, -1)], true)
    }
    case 'curve': return through(c.pts, c.closed, c.sides)
    case 'offset': return offsetPoints(curvePoints(c.of), isClosedCurve(c.of), c.d) ?? curvePoints(c.of)
  }
}

/** Why a drawn shape can't be made as asked, or null. */
export const curveProblem = (c: SketchCurve): string | null =>
  c.kind !== 'offset' ? null : curveProblem(c.of) ?? (offsetPoints(curvePoints(c.of), isClosedCurve(c.of), c.d) ? null : 'That’s too far: the lines would run into each other. Try a smaller distance.')

function arcPoints(a: Pt, b: Pt, bulge: number, sides: number): Pt[] {
  const chord = far(a, b)
  if (Math.abs(bulge) < 1e-4 || chord < 1e-6) return [a, b]
  const d = unit(sub(b, a)), n = { x: -d.y, y: d.x }
  const R = (chord * chord / 4 + bulge * bulge) / (2 * Math.abs(bulge))
  const o = add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, n, bulge - Math.sign(bulge) * R)
  const from = Math.atan2(a.y - o.y, a.x - o.x), sweep = -4 * Math.atan((2 * bulge) / chord)
  return Array.from({ length: sides + 1 }, (_, i) => {
    if (i === 0 || i === sides) return i ? b : a
    const t = from + (sweep * i) / sides
    return { x: o.x + R * Math.cos(t), y: o.y + R * Math.sin(t) }
  })
}

/** Corners rounded off, as far as the lines beside them allow. */
function rounded(ps: Pt[], closed: boolean, r = 0, sides = 3): Pt[] {
  if (r < 1e-4 || ps.length < 3) return ps
  const out: Pt[] = []
  ps.forEach((p, i) => {
    if (!closed && (i === 0 || i === ps.length - 1)) return out.push(p)
    const a = ps[(i - 1 + ps.length) % ps.length], b = ps[(i + 1) % ps.length]
    const u = unit(sub(p, a)), v = unit(sub(b, p))
    const turn = Math.atan2(cross(u, v), dot(u, v)), half = Math.tan(Math.abs(turn) / 2)
    if (Math.abs(turn) < 1e-3 || Math.abs(turn) > 3.1) return out.push(p)
    const t = Math.min(r * half, far(a, p) / 2, far(p, b) / 2)
    const p0 = add(p, u, -t), p1 = add(p, v, t)
    // how far the middle of the round stands off the line between its ends
    const bulge = -Math.sign(turn) * (far(p0, p1) / 2) * Math.tan(Math.abs(turn) / 4)
    return out.push(...arcPoints(p0, p1, bulge, sides))
  })
  return neat(out, closed)
}

/** A smooth curve through points. */
function through(ps: Pt[], closed: boolean, sides: number): Pt[] {
  if (ps.length < 3) return ps
  const at = (i: number) => (closed ? ps[(i + ps.length) % ps.length] : i < 0 ? add(ps[0], sub(ps[0], ps[1])) : i >= ps.length ? add(ps[ps.length - 1], sub(ps[ps.length - 1], ps[ps.length - 2])) : ps[i])
  const out: Pt[] = []
  const spans = closed ? ps.length : ps.length - 1
  for (let i = 0; i < spans; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let k = 0; k < sides; k++) {
      const t = k / sides
      const f = (w: 'x' | 'y') => 0.5 * (2 * b[w] + (c[w] - a[w]) * t + (2 * a[w] - 5 * b[w] + 4 * c[w] - d[w]) * t * t + (3 * b[w] - a[w] - 3 * c[w] + d[w]) * t * t * t)
      out.push({ x: f('x'), y: f('y') })
    }
  }
  if (!closed) out.push(ps[ps.length - 1])
  return neat(out, closed)
}

/** Lines moved sideways: out (+) or in (−) for a closed shape, left (+) or right for an open one. Null when nothing sensible is left. */
export function offsetPoints(ps: Pt[], closed: boolean, d: number): Pt[] | null {
  if (Math.abs(d) < 1e-9) return ps
  if (ps.length < 2) return null
  const s = closed ? -Math.sign(area(ps)) : 1
  let L = ps.slice(0, closed ? undefined : -1).map((a, i) => {
    const u = unit(sub(ps[(i + 1) % ps.length], a))
    return { p: add(a, { x: -u.y, y: u.x }, s * d), u }
  }).filter((l) => l.u.x || l.u.y)
  const last = ps[ps.length - 1]
  for (;;) {
    if (L.length < (closed ? 3 : 1)) return null
    const meet = (a: (typeof L)[0], b: (typeof L)[0]): Pt | null => {
      const k = cross(a.u, b.u)
      if (Math.abs(k) < 1e-6) return dot(a.u, b.u) > 0 && Math.abs(cross(a.u, sub(b.p, a.p))) < 1e-4 ? b.p : null
      return add(a.p, a.u, cross(sub(b.p, a.p), b.u) / k)
    }
    const end = L[L.length - 1]
    const v = closed ? L.map((l, i) => meet(L[(i - 1 + L.length) % L.length], l)) : [L[0].p, ...L.slice(1).map((l, i) => meet(L[i], l)), add(end.p, end.u, dot(sub(last, end.p), end.u))]
    if (v.some((p) => !p)) return null
    const out = v as Pt[]
    // a line that has shrunk to nothing goes, and its neighbours meet instead
    const keep = L.filter((l, i) => dot(sub(out[(i + 1) % out.length], out[i]), l.u) > 1e-6)
    if (keep.length === L.length) return selfCrosses(out, closed) || (closed && area(out) * area(ps) <= 0) ? null : out
    L = keep
  }
}
function selfCrosses(p: Pt[], closed: boolean) {
  const n = closed ? p.length : p.length - 1
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (closed && i === 0 && j === n - 1) continue
      if (crossing(p[i], p[i + 1], p[j], p[(j + 1) % p.length])) return true
    }
  return false
}
/** Where one line crosses another: how far along each, 0 to 1. */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt, tol = 0): [number, number] | null {
  const u = sub(b, a), v = sub(d, c), k = cross(u, v)
  if (Math.abs(k) < 1e-9) return null
  const s = cross(sub(c, a), v) / k, t = cross(sub(c, a), u) / k
  return s < -tol || s > 1 + tol || t < -tol || t > 1 + tol ? null : [s, t]
}

/** The same shape seen in a mirror standing on the middle of its plane: left–right (x) or up–down (y). */
export function mirrorCurve(c: SketchCurve, way: 'x' | 'y'): SketchCurve {
  const f = (p: Pt): Pt => (way === 'x' ? { x: -p.x, y: p.y } : { x: p.x, y: -p.y })
  switch (c.kind) {
    case 'rect': return { ...c, ...f(c) }
    case 'poly': return { ...c, ...f(c), turn: way === 'x' ? 180 - c.turn : -c.turn }
    case 'path': case 'curve': return { ...c, pts: c.pts.map(f) }
    case 'arc': return { ...c, a: f(c.a), b: f(c.b), bulge: -c.bulge }
    case 'slot': return { ...c, a: f(c.a), b: f(c.b) }
    case 'offset': return { ...c, of: mirrorCurve(c.of, way), d: isClosedCurve(c.of) ? c.d : -c.d }
  }
}

/** What trimming a drawing at a point takes away (as far as the next line each way), and what's left of it. */
export function trimAt(m: Mesh, s: Sketch, at: Pt): { gone: Pt[]; left: Pt[][] } {
  const ps = curvePoints(s.curve), closed = isClosedCurve(s.curve)
  const n = closed ? ps.length : ps.length - 1
  const P = (i: number) => ps[((i % ps.length) + ps.length) % ps.length]
  const others: [Pt, Pt][] = []
  for (const o of m.sketches ?? []) {
    if (o.id === s.id || o.used || !samePlane(o.frame, s.frame)) continue
    const q = curvePoints(o.curve).map((p) => to2(s.frame, to3(o.frame, p)))
    q.forEach((p, i) => (i < q.length - 1 || isClosedCurve(o.curve)) && others.push([p, q[(i + 1) % q.length]]))
  }
  for (const f of m.faces) {
    const v = faceVerts(m, f)
    if (Math.abs(vdot(newell(v), s.frame.n)) < 1 - 1e-6 || v.some((p) => Math.abs(vdot(vsub(p, s.frame.o), s.frame.n)) > 2e-3)) continue
    const q = v.map((p) => to2(s.frame, p))
    q.forEach((p, i) => others.push([p, q[(i + 1) % q.length]]))
  }
  // places along the drawing, as "line number + how far along it"
  const cuts: number[] = []
  let here = 0, best = Infinity
  for (let i = 0; i < n; i++) {
    const a = P(i), b = P(i + 1), u = sub(b, a)
    const t = Math.max(0, Math.min(1, dot(sub(at, a), u) / (dot(u, u) || 1)))
    const d = far(at, add(a, u, t))
    if (d < best) (best = d), (here = i + t)
    for (const [c, e] of others) {
      const x = crossing(a, b, c, e, 1e-6)
      if (x) cuts.push(i + Math.max(0, Math.min(1, x[0])))
    }
    for (let j = i + 2; j < n; j++) {
      if (closed && i === 0 && j === n - 1) continue
      const x = crossing(a, b, P(j), P(j + 1))
      if (x) cuts.push(i + x[0], j + x[1])
    }
  }
  const spot = (t: number) => {
    const i = Math.floor(t)
    return i === t ? P(i) : add(P(i), sub(P(i + 1), P(i)), t - i)
  }
  const run = (a: number, b: number) => {
    const out = [spot(a)]
    for (let i = Math.floor(a) + 1; i < b; i++) out.push(P(i))
    return neat([...out, spot(b)], false)
  }
  const real = (list: Pt[][]) => list.filter((q) => q.length > 1)
  if (!closed) {
    const inner = cuts.filter((t) => t > 1e-6 && t < n - 1e-6)
    const lo = Math.max(0, ...inner.filter((t) => t <= here)), hi = Math.min(n, ...inner.filter((t) => t > here))
    return { gone: run(lo, hi), left: real([lo > 0 ? run(0, lo) : [], hi < n ? run(hi, n) : []]) }
  }
  const round = [...new Set(cuts.map((t) => Math.round((t % n) * 1e7) / 1e7))].sort((a, b) => a - b)
  if (round.length < 2) return { gone: [...ps, ps[0]], left: [] }
  const hi = round.find((t) => t > here) ?? round[0] + n
  const lo = [...round].reverse().find((t) => t <= here) ?? round[round.length - 1] - n
  return { gone: lo < 0 ? run(lo + n, hi + n) : run(lo, hi), left: real([hi >= n ? run(hi - n, lo) : lo < 0 ? run(hi, lo + n) : run(hi, lo + n)]) }
}
