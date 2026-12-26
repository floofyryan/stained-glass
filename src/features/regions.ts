/** The closed areas of what's drawn on a plane, including those closed off by the edges of the faces there. */
import { detectPieces } from '../geometry/regions'
import { pointInPolygon } from '../geometry/polygon'
import { faceVerts } from '../mesh/mesh'
import { newell, vdot, vsub } from '../mesh/v3'
import type { Frame, LeadLine, Mesh, Pt, Sketch, SketchCurve } from '../model/types'
import { samePlane, to2, to3 } from './frame'
import type { RegionRef } from './types'

/** outer and holes both run with the area on their left; curves: which drawings (or 'edge') bound it */
export type Region = { outer: Pt[]; holes: Pt[][]; area: number; at: Pt; curves: string[]; frame: Frame }

/** A drawn shape's corners (polygons run anticlockwise). */
export function curvePoints(c: SketchCurve): Pt[] {
  if (c.kind === 'rect') return [{ x: c.x - c.w / 2, y: c.y - c.h / 2 }, { x: c.x + c.w / 2, y: c.y - c.h / 2 }, { x: c.x + c.w / 2, y: c.y + c.h / 2 }, { x: c.x - c.w / 2, y: c.y + c.h / 2 }]
  if (c.kind === 'poly') return Array.from({ length: c.sides }, (_, i) => {
    const a = ((c.turn + (360 * i) / c.sides) * Math.PI) / 180
    return { x: c.x + c.r * Math.cos(a), y: c.y + c.r * Math.sin(a) }
  })
  return c.pts
}
export const isClosedCurve = (c: SketchCurve) => c.kind !== 'path' || c.closed

export function curveSegments(c: SketchCurve): [Pt, Pt][] {
  const ps = curvePoints(c)
  const out: [Pt, Pt][] = ps.slice(1).map((p, i) => [ps[i], p])
  if (isClosedCurve(c)) out.push([ps[ps.length - 1], ps[0]])
  return out
}

/** A sketch's lines, seen in another frame of the same plane. */
export const segmentsIn = (f: Frame, s: Sketch): [Pt, Pt][] => curveSegments(s.curve).map(([a, b]) => [to2(f, to3(s.frame, a)), to2(f, to3(s.frame, b))])

const signed = (p: Pt[]) => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0) / 2
export const wind = (p: Pt[], ccw: boolean) => (signed(p) > 0 === ccw ? p : [...p].reverse())

const onSeg = (p: Pt, [a, b]: [Pt, Pt], tol = 2e-3) => {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2))
  return Math.hypot(a.x + t * (b.x - a.x) - p.x, a.y + t * (b.y - a.y) - p.y) < tol
}

/** Areas made by lines, some of which are named. Lines are [name, from, to]. */
export function areasOf(lines: [string, Pt, Pt][], frame: Frame): Region[] {
  if (!lines.length) return []
  const xs = lines.flatMap(([, a, b]) => [a.x, b.x]), ys = lines.flatMap(([, a, b]) => [a.y, b.y])
  const x0 = Math.min(...xs) - 1, y0 = Math.min(...ys) - 1
  const W = Math.max(...xs) + 1 - x0, H = Math.max(...ys) + 1 - y0
  const lead: LeadLine[] = lines.map(([, a, b], i) => ({ id: `l${i}`, p0: { x: a.x - x0, y: a.y - y0 }, p1: { x: b.x - x0, y: b.y - y0 } }))
  const r = detectPieces(W, H, lead, { tolerance: 2e-4, gapDistance: 1e-3 })
  const back = (p: Pt): Pt => {
    const q = { x: p.x + x0, y: p.y + y0 }
    // the exact corner it came from, not one worked out from crossings
    for (const [, a, b] of lines) for (const e of [a, b]) if (Math.abs(e.x - q.x) < 3e-4 && Math.abs(e.y - q.y) < 3e-4) return e
    return q
  }
  const out: Region[] = []
  for (const p of r.pieces) {
    if (p.edgeKinds.includes('border')) continue
    const outer = wind(p.outer.map(back), true), holes = p.holes.map((h) => wind(h.map(back), false))
    const names = new Set<string>()
    for (const l of [outer, ...holes])
      l.forEach((a, i) => {
        const b = l[(i + 1) % l.length]
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        for (const [n, s, e] of lines) if (onSeg(m, [s, e])) names.add(n)
      })
    out.push({ outer, holes, area: p.area, at: { x: p.label.x + x0, y: p.label.y + y0 }, curves: [...names].sort(), frame })
  }
  return out
}

/** Faces lying in a plane and facing the same way (or, for a drawing under a shape, either way). */
export function facesInPlane(m: Mesh, f: Frame): number[] {
  return m.faces.flatMap((x, i) => {
    const ps = faceVerts(m, x)
    return vdot(newell(ps), f.n) > 1 - 1e-6 && ps.every((p) => Math.abs(vdot(vsub(p, f.o), f.n)) < 2e-3) ? [i] : []
  })
}

/** Every closed area on a drawing's plane that a drawing helps to bound. */
export function regionsOn(m: Mesh, frame: Frame, sketches: Sketch[] = (m.sketches ?? []).filter((s) => !s.used && !s.guide)): Region[] {
  const here = sketches.filter((s) => samePlane(frame, s.frame))
  if (!here.length) return []
  const lines: [string, Pt, Pt][] = here.flatMap((s) => segmentsIn(frame, s).map(([a, b]) => [s.id, a, b] as [string, Pt, Pt]))
  const faces = facesInPlane(m, frame).map((i) => faceVerts(m, m.faces[i]).map((p) => to2(frame, p)))
  for (const ps of faces) ps.forEach((a, i) => lines.push(['edge', a, ps[(i + 1) % ps.length]]))
  return areasOf(lines, frame).filter((r) => r.curves.some((c) => c !== 'edge'))
}

export const inRegion = (r: Region, p: Pt) => pointInPolygon(p, r.outer) && !r.holes.some((h) => pointInPolygon(p, h))

export function refRegion(r: Region, sketches: Sketch[]): RegionRef {
  const curves = r.curves
  const s = sketches.find((x) => curves.includes(x.id) && samePlane(r.frame, x.frame)) ?? sketches[0]
  return { sketch: s.id, at: to2(s.frame, to3(r.frame, r.at)), curves }
}

/** Find a remembered area again: the one with the same lines round it, then the one round the same spot. */
export function findRegion(m: Mesh, ref: RegionRef): Region | { error: string } {
  const all = m.sketches ?? []
  const s = all.find((x) => x.id === ref.sketch)
  if (!s) return { error: 'The drawing this was made from is gone.' }
  // drawings that weren't there when it was picked don't divide it up, and used ones still count
  const list = regionsOn(m, s.frame, all.filter((x) => !x.guide && ref.curves.includes(x.id)))
  if (!list.length) return { error: 'The drawing no longer closes off an area.' }
  const want = new Set(ref.curves)
  const score = (r: Region) => {
    const both = r.curves.filter((c) => want.has(c)).length
    return both / (want.size + r.curves.length - both) + (inRegion(r, ref.at) ? 0.5 : 0) - Math.min(0.2, Math.hypot(r.at.x - ref.at.x, r.at.y - ref.at.y) * 1e-3)
  }
  return list.reduce((a, b) => (score(b) > score(a) ? b : a))
}
