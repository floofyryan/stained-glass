/**
 * Hardware fixed to the finished piece: hinges, hanging rings, feet and so on.
 * Each one is a kind, a size, and a point on the pattern. Those that belong on an
 * edge turn to face out of it by themselves. None of them changes what is cut.
 */
import type { Fitting, FittingKind, LeadLine, Object3D, Pt } from '../model/types'
import { objectJoints } from './assembly'
import { isCurve, nearestOnLine } from './bezier'
import { faceAt, matchingFaceMaps } from './object3d'
import { insidePanel, nearestOnEdge, type Panel } from './outline'
import { pointInPolygon } from './polygon'
import { applyAffine, pointAt, symmetryTransforms, type Affine, type Symmetry } from './shapes'
import { dist } from './vec'

type Size = { label: string; size: number }
const inches = (...l: [string, number][]): Size[] => l.map(([label, size]) => ({ label, size }))

export const FITTINGS: Record<FittingKind, { label: string; many: string; /** goes on an edge or a fold, facing out */ edge: boolean; /** what the size measures */ measure: string; sizes: Size[]; start: number; tip: string }> = {
  hinge: { label: 'Hinge', many: 'hinges', edge: true, measure: 'Length', sizes: inches(['3/4"', 0.75], ['1"', 1], ['1 1/2"', 1.5], ['2"', 2], ['3"', 3]), start: 1.5, tip: 'Goes along an edge, such as where a lid meets its box. Two hinges hold steadier than one.' },
  clasp: { label: 'Clasp', many: 'clasps', edge: true, measure: 'Size', sizes: inches(['1/2"', 0.5], ['3/4"', 0.75], ['1"', 1]), start: 0.75, tip: 'Goes on the edge opposite the hinges, to keep a lid shut.' },
  ring: { label: 'Hanging ring', many: 'hanging rings', edge: true, measure: 'Width', sizes: inches(['1/4"', 0.25], ['3/8"', 0.375], ['1/2"', 0.5], ['3/4"', 0.75]), start: 0.375, tip: 'Solder it where a lead line meets the edge. A ring on the edge alone can pull away.' },
  hook: { label: 'Hook', many: 'hooks', edge: true, measure: 'Length', sizes: inches(['1/2"', 0.5], ['3/4"', 0.75], ['1"', 1], ['1 1/2"', 1.5]), start: 0.75, tip: 'Solder it where a lead line meets the edge. A hook on the edge alone can pull away.' },
  foot: { label: 'Ball foot', many: 'ball feet', edge: true, measure: 'Width', sizes: inches(['1/4"', 0.25], ['3/8"', 0.375], ['1/2"', 0.5], ['3/4"', 0.75]), start: 0.375, tip: 'Goes on the bottom edge, near each corner, so a box or lamp stands clear of the table.' },
  knob: { label: 'Knob', many: 'knobs', edge: false, measure: 'Width', sizes: inches(['3/8"', 0.375], ['1/2"', 0.5], ['3/4"', 0.75], ['1"', 1]), start: 0.5, tip: 'A handle for a lid or a door. Put it on a lead line, so it can be soldered.' },
  gem: { label: 'Glass gem', many: 'glass gems', edge: false, measure: 'Width', sizes: inches(['1/2"', 0.5], ['3/4"', 0.75], ['1"', 1], ['1 1/2"', 1.5]), start: 0.75, tip: 'A glass nugget or jewel fixed on top of the glass. Handy for flower centres and eyes.' },
}
export const FITTING_KINDS = Object.keys(FITTINGS) as FittingKind[]
export const GEM_COLOR = '#2f6fbf'

export const fittingSize = (kind: FittingKind, size: number) => FITTINGS[kind].sizes.find((s) => Math.abs(s.size - size) < 1e-4)?.label ?? `${Math.round(size * 1000) / 1000}"`

const P = (x: number, y: number): Pt => ({ x, y })
const rad = Math.PI / 180

// ---------------------------------------------------------------------------
// where one goes

const edges = (panel: Panel): LeadLine[] => [...panel.lines, ...panel.folds]

/** The angle that faces along `up`; 0 is up the screen. */
const facing = (up: Pt) => {
  const a = Math.round((Math.atan2(up.x, -up.y) / rad) * 1000) / 1000
  return a === -180 ? 180 : a + 0
}

/**
 * Where a fitting lands when it is put down at `p`: on the glass, and for the
 * kinds that belong on an edge, on the edge or fold within reach, facing out.
 */
export function seat(kind: FittingKind, size: number, p: Pt, panel: Panel, reach: number, angle = 0): { at: Pt; angle: number } {
  const out = !insidePanel(panel, p) && nearestOnEdge(panel, p).d > 1e-6
  if (!FITTINGS[kind].edge) return { at: out ? nearestOnEdge(panel, p).point : p, angle }
  let best: { l: LeadLine; t: number; point: Pt; d: number } | null = null
  for (const l of edges(panel)) {
    const n = nearestOnLine(l, p)
    if (!best || n.d < best.d - 1e-9) best = { l, ...n }
  }
  if (!best || (best.d > reach && !out)) return { at: p, angle }
  const { l } = best
  let { t } = best
  const len = dist(l.p0, l.p1)
  if (!isCurve(l) && (kind === 'hinge' || kind === 'clasp') && len > 1e-6) {
    // all of its length on the edge
    const half = Math.min(0.5, size / 2 / len)
    t = Math.min(1 - half, Math.max(half, t))
  }
  const at = pointAt(l, t)
  const a = pointAt(l, Math.max(0, t - 1e-3))
  const b = pointAt(l, Math.min(1, t + 1e-3))
  const d = dist(a, b) || 1
  let up = P((b.y - a.y) / d, -(b.x - a.x) / d)
  const inside = (k: number) => insidePanel(panel, P(at.x + up.x * k, at.y + up.y * k))
  // out of the panel; on a fold, away from the side it was put down on
  if (inside(0.02) && !inside(-0.02)) up = P(-up.x, -up.y)
  else if (inside(0.02) === inside(-0.02) && (p.x - at.x) * up.x + (p.y - at.y) * up.y > 1e-9) up = P(-up.x, -up.y)
  return { at, angle: facing(up) }
}

const upOf = (f: { angle: number }) => P(Math.sin(f.angle * rad), -Math.cos(f.angle * rad))
/** Its own measurements to the pattern. */
const matrix = (f: { at: Pt; angle: number }): Affine => {
  const c = Math.cos(f.angle * rad)
  const s = Math.sin(f.angle * rad)
  return [c, s, -s, c, f.at.x, f.at.y]
}
/** Fittings carried by a map, turning with it. */
export const movedFittings = (fs: Fitting[], m: Affine): Fitting[] => fs.map((f) => moved(f, m))

const moved = (f: Fitting, m: Affine): Fitting => {
  const u = upOf(f)
  const o = applyAffine(m, P(0, 0))
  const v = applyAffine(m, u)
  return { ...f, at: applyAffine(m, f.at), angle: facing(P(v.x - o.x, v.y - o.y)) }
}

/** The symmetric copies of some fittings, leaving out any that would land on one already there. */
export function repeatFittings(fs: Fitting[], s: Symmetry, panel: Panel, object: Object3D | undefined, existing: Fitting[], id: () => string): Fitting[] {
  const out: Fitting[] = []
  const add = (f: Fitting) => {
    const u = upOf(f)
    if (!insidePanel(panel, f.at) && !insidePanel(panel, P(f.at.x - u.x * 0.02, f.at.y - u.y * 0.02))) return
    if (![...existing, ...fs, ...out].some((o) => o.kind === f.kind && dist(o.at, f.at) < 0.05)) out.push({ ...f, id: id() })
  }
  for (const f of fs) for (const m of copyMaps(f, s, panel, object)) add(moved(f, m))
  return out
}

/** Where symmetry puts the copies of a fitting. */
function copyMaps(f: Fitting, s: Symmetry, panel: Panel, object?: Object3D): Affine[] {
  if (s.mode === 'off') return []
  if (s.mode !== 'faces') return symmetryTransforms(s, P(panel.width / 2, panel.height / 2)).slice(1)
  const face = object ? faceOf(object, f) : -1
  return face >= 0 ? matchingFaceMaps(object!, face).map((x) => x.m) : []
}

/** Fitting `id` is where symmetry puts fitting `from`; `follow` is where it goes when that one has moved. */
export type FittingTwin = { from: string; id: string; follow: (now: Fitting) => Fitting }

/** The fittings that match these by symmetry. Ones picked together with their own twins have none: they just move as asked. */
export function twinFittings(own: Fitting[], all: Fitting[], s: Symmetry, panel: Panel, object?: Object3D): FittingTwin[] {
  const twins = own.flatMap((f) =>
    copyMaps(f, s, panel, object).flatMap((m) => {
      const c = moved(f, m)
      const t = all.find((o) => o.id !== f.id && o.kind === f.kind && Math.abs(o.size - f.size) < 1e-6 && dist(o.at, c.at) < 0.05)
      return t ? [{ from: f.id, id: t.id, follow: (now: Fitting): Fitting => ({ ...t, ...pick(moved(now, m)) }) }] : []
    }),
  )
  return twins.some((t) => own.some((f) => f.id === t.id)) ? [] : twins
}
const pick = ({ at, angle }: Fitting) => ({ at, angle })

/** The face a fitting is on: the one behind it, when it sits on an edge. */
function faceOf(o: Object3D, f: Fitting): number {
  const u = upOf(f)
  const i = faceAt(o, FITTINGS[f.kind].edge ? P(f.at.x - u.x * 0.02, f.at.y - u.y * 0.02) : f.at)
  return i >= 0 ? i : faceAt(o, f.at)
}

/** Fittings on a panel of a new size or shape: those on the old edge go to the new one, those left outside go. */
export function refitFittings(fs: Fitting[], from: Panel, to: Panel): Fitting[] {
  return fs.flatMap((f) => {
    const onEdge = nearestOnEdge(from, f.at).d < 0.02
    if (!onEdge) return insidePanel(to, f.at) ? [f] : []
    const p = P(Math.abs(f.at.x - from.width) < 0.02 ? to.width : f.at.x, Math.abs(f.at.y - from.height) < 0.02 ? to.height : f.at.y)
    const q = nearestOnEdge(to, p).point
    return [{ ...f, ...(FITTINGS[f.kind].edge ? seat(f.kind, f.size, q, to, 0.05, f.angle) : { at: q }) }]
  })
}

/** Fittings carried with a design that moves by `map`; ones on the panel's edge stay there. */
export const shiftFittings = (fs: Fitting[], map: (p: Pt) => Pt, stay?: Panel): Fitting[] => fs.map((f) => (stay && nearestOnEdge(stay, f.at).d < 0.02 ? f : { ...f, at: map(f.at) }))

/** Fittings on a 3D object that has changed, on the same faces and edges: `point` is where a spot on the old pattern has gone (see carry.ts). */
export function carryFittings(fs: Fitting[], point: (q: Pt) => Pt | null): Fitting[] {
  return fs.flatMap((f) => {
    const u = upOf(f)
    // two points on the face behind it give its new place and the way it faces
    const step = FITTINGS[f.kind].edge ? 0.02 : 0
    const a = point(P(f.at.x - u.x * step, f.at.y - u.y * step))
    const b = point(P(f.at.x - u.x * (step + 0.02), f.at.y - u.y * (step + 0.02)))
    if (!a || !b) return []
    const v = P((a.x - b.x) / 0.02, (a.y - b.y) / 0.02)
    return [{ ...f, at: P(a.x + v.x * step, a.y + v.y * step), angle: facing(v) }]
  })
}

// ---------------------------------------------------------------------------
// what they look like

export type Metal = 'metal' | 'dark' | 'light' | 'gem'
export type FittingShape = {
  pts: Pt[]
  closed: boolean
  fill?: Metal
  /** a wire of this thickness along the points */
  wire?: number
  /** this part lies on the glass across the edge */
  over?: boolean
}

const box = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const ball = (cx: number, cy: number, r: number, from = 0, to = 360, n = 28) =>
  Array.from({ length: n + (to - from < 360 ? 1 : 0) }, (_, i) => {
    const a = (from + ((to - from) * i) / n) * rad
    return P(cx + Math.sin(a) * r, cy - Math.cos(a) * r)
  })

/** A fitting drawn about its own point: y up (negative) is out of the edge. */
export function fittingShapes(kind: FittingKind, s: number): FittingShape[] {
  const r = s / 2
  switch (kind) {
    case 'hinge': {
      const leaf = Math.min(0.42, Math.max(0.2, s * 0.22))
      const pin = 0.055
      const dots = [-1, 0, 1].map((k) => k * s * 0.32)
      return [
        { pts: box(-r, 0, r, leaf), closed: true, fill: 'metal' },
        { pts: box(-r, -leaf, r, 0), closed: true, fill: 'metal', over: true },
        ...dots.flatMap((x): FittingShape[] => [
          { pts: ball(x, leaf * 0.6, 0.035, 0, 360, 12), closed: true, fill: 'dark' },
          { pts: ball(x, -leaf * 0.6, 0.035, 0, 360, 12), closed: true, fill: 'dark', over: true },
        ]),
        { pts: box(-r, -pin, r, pin), closed: true, fill: 'light' },
        ...[-0.3, -0.1, 0.1, 0.3].map((k): FittingShape => ({ pts: [P(s * k, -pin), P(s * k, pin)], closed: false, wire: 0.015, fill: 'dark' })),
      ]
    }
    case 'clasp':
      return [
        { pts: box(-r * 0.7, 0.05, r * 0.7, s * 0.42), closed: true, fill: 'metal' },
        { pts: box(-r * 0.7, -s * 0.42, r * 0.7, -0.05), closed: true, fill: 'metal', over: true },
        { pts: box(-r * 0.26, 0, r * 0.26, s * 0.3), closed: true, fill: 'light' },
        { pts: box(-r * 0.26, -s * 0.24, r * 0.26, 0), closed: true, fill: 'light', over: true },
        { pts: ball(0, s * 0.24, s * 0.09, 0, 360, 16), closed: true, fill: 'dark' },
      ]
    case 'ring':
      return [
        { pts: [P(-0.1, 0), P(0.1, 0)], closed: false, wire: 0.07, fill: 'dark' },
        { pts: ball(0, -r - 0.03, r), closed: true, wire: 0.06, fill: 'metal' },
      ]
    case 'hook':
      return [
        { pts: [P(-0.1, 0), P(0.1, 0)], closed: false, wire: 0.07, fill: 'dark' },
        { pts: [P(0, 0.06), P(0, -s * 0.42), ...ball(s * 0.22, -s * 0.7, s * 0.24, 235, 480, 20)], closed: false, wire: 0.06, fill: 'metal' },
      ]
    case 'foot':
      return [
        { pts: ball(0, -r - 0.04, r), closed: true, fill: 'metal' },
        { pts: ball(-r * 0.3, -r * 1.35 - 0.04, r * 0.28, 0, 360, 14), closed: true, fill: 'light' },
        { pts: box(-r * 0.75, -0.06, r * 0.75, 0.05), closed: true, fill: 'dark' },
      ]
    case 'knob':
      return [
        { pts: ball(0, 0, r), closed: true, fill: 'dark' },
        { pts: ball(0, 0, r * 0.82), closed: true, fill: 'metal' },
        { pts: ball(-r * 0.26, -r * 0.28, r * 0.28, 0, 360, 14), closed: true, fill: 'light' },
      ]
    case 'gem':
      return [
        { pts: ball(0, 0, r), closed: true, fill: 'gem' },
        { pts: ball(-r * 0.3, -r * 0.34, r * 0.24, 0, 360, 14), closed: true, fill: 'light' },
      ]
  }
}

export type PlacedShape = FittingShape & { /** the fitting it is part of */ of: Fitting; /** 3D objects: the face it lies on */ face: number }

/**
 * Every shape of every fitting, in place on the pattern. On a 3D object the half
 * of a hinge that lies across an edge goes to the face it is soldered to, which
 * may be somewhere else on the pattern.
 */
export function placedShapes(fs: Fitting[], object?: Object3D): PlacedShape[] {
  return fs.flatMap((f) => {
    const m = matrix(f)
    const face = object ? faceOf(object, f) : -1
    const shapes = fittingShapes(f.kind, f.size)
    const across = face >= 0 && shapes.some((s) => s.over) ? acrossEdge(object!, face, f.at) : null
    return shapes.map((s): PlacedShape => {
      const pts = s.pts.map((p) => applyAffine(m, p))
      return s.over && across ? { ...s, of: f, face: across.face, pts: pts.map(across.map) } : { ...s, of: f, face, pts }
    })
  })
}

/** For a point on a face's edge: the face it joins there, and where points past the edge come on that face. */
function acrossEdge(o: Object3D, face: number, at: Pt): { face: number; map: (p: Pt) => Pt } | null {
  const net = o.faces[face].net
  let i = -1
  let bd = 0.03
  net.forEach((a, k) => {
    const d = nearestOnLine({ id: '', p0: a, p1: net[(k + 1) % net.length] }, at).d
    if (d < bd) [bd, i] = [d, k]
  })
  const j = i < 0 ? undefined : objectJoints(o).find((x) => (x.a === face && x.ai === i) || (x.b === face && x.bi === i))
  if (!j || j.b === null) return null
  const [other, k] = j.a === face && j.ai === i ? [j.b, j.bi!] : [j.a, j.ai]
  if (j.kind === 'fold') return { face: other, map: (p) => p }
  const g = o.faces[other]
  const [a0, a1] = [net[i], net[(i + 1) % net.length]]
  let [b0, b1] = [g.net[k], g.net[(k + 1) % g.net.length]]
  // the same corner of the object at both starts
  const gap = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  if (gap(o.faces[face].xyz[i], g.xyz[k]) > gap(o.faces[face].xyz[i], g.xyz[(k + 1) % g.xyz.length])) [b0, b1] = [b1, b0]
  const L = dist(a0, a1) || 1
  const ua = P((a1.x - a0.x) / L, (a1.y - a0.y) / L)
  const ub = P((b1.x - b0.x) / L, (b1.y - b0.y) / L)
  let nb = P(-ub.y, ub.x)
  const mid = P((b0.x + b1.x) / 2, (b0.y + b1.y) / 2)
  if (!pointInPolygon(P(mid.x + nb.x * 0.01, mid.y + nb.y * 0.01), g.net)) nb = P(-nb.x, -nb.y)
  return {
    face: other,
    map: (p) => {
      const d = P(p.x - a0.x, p.y - a0.y)
      const along = d.x * ua.x + d.y * ua.y
      const past = Math.abs(d.x * ua.y - d.y * ua.x)
      return P(b0.x + ub.x * along + nb.x * past, b0.y + ub.y * along + nb.y * past)
    },
  }
}

/** How far a fitting reaches from its own point. */
export function fittingBox(kind: FittingKind, size: number) {
  const all = fittingShapes(kind, size).flatMap((s) => s.pts)
  const x = Math.max(...all.map((q) => Math.abs(q.x)))
  return { x0: -x, x1: x, y0: Math.min(...all.map((q) => q.y)), y1: Math.max(...all.map((q) => q.y)) }
}

/** Is this point on the fitting, or within `reach` of it? */
export function onFitting(f: Fitting, p: Pt, reach: number): boolean {
  const u = upOf(f)
  const d = P(p.x - f.at.x, p.y - f.at.y)
  const x = Math.abs(-d.x * u.y + d.y * u.x)
  const y = -(d.x * u.x + d.y * u.y)
  const b = fittingBox(f.kind, f.size)
  return x <= b.x1 + reach && y >= b.y0 - reach && y <= b.y1 + reach
}

/** How many of each to buy, in the order of the list. */
export function fittingTotals(fs: Fitting[]): { kind: FittingKind; size: number; count: number }[] {
  const out = new Map<string, { kind: FittingKind; size: number; count: number }>()
  for (const f of fs) {
    const k = `${f.kind}:${f.size.toFixed(4)}`
    const t = out.get(k) ?? { kind: f.kind, size: f.size, count: 0 }
    t.count++
    out.set(k, t)
  }
  return [...out.values()].sort((a, b) => FITTING_KINDS.indexOf(a.kind) - FITTING_KINDS.indexOf(b.kind) || a.size - b.size)
}

/** “2 hinges, 1 1/2"” */
export const countText = (t: { kind: FittingKind; size: number; count: number }) => `${t.count} ${t.count === 1 ? FITTINGS[t.kind].label.toLowerCase() : FITTINGS[t.kind].many}, ${fittingSize(t.kind, t.size)}`

/** Colours for drawing them. */
export const METALS: Record<Exclude<Metal, 'gem'>, string> = { metal: '#c9a45c', dark: '#6f5526', light: '#eed9a6' }
export const shapeColor = (s: PlacedShape) => (s.fill === 'gem' ? (s.of.color ?? GEM_COLOR) : METALS[(s.fill as Exclude<Metal, 'gem'>) ?? 'metal'])
