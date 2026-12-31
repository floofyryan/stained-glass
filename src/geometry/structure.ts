/**
 * How a large flat panel holds together: reinforcing bars, which hinge lines
 * they stop from folding, and a rough weight. These are rules of thumb for
 * planning a build, not an engineering check.
 */
import type { Bar, Project, Pt, SeamMethod, StructureLimits } from '../model/types'
import { fmtIn } from '../model/units'
import { perimeter, pointInShape, type Poly } from './polygon'
import { add, cross, dist, dot, lerp, norm, scale, segmentDistance, segmentIntersection, sub } from './vec'

export type Edge = [Pt, Pt]
export const NO_BARS: Bar[] = []

/** width a bar is drawn at (in) */
export const BAR_WIDTH = 0.375
/** a bar this close to a line counts as lying along it, or through a joint (in) */
export const BAR_NEAR = 0.3
/** how far past a hinge line a bar has to be fixed, on both sides, to brace it (in) */
export const BAR_REACH = 1
/** share of a hinge line that bars laid along it must cover */
const ALONG = 0.9

/** What bars and breaks do to the panel, for the hinge checks. */
export type Structure = {
  bars: Bar[]
  /** the breaks between sections */
  cuts: Edge[]
  /** everything a bar can be fixed to: the lead and the edge */
  lead: Edge[]
}

/** Where along a bar (0 to 1) it crosses the lead or the edge, which is where it can be soldered. */
export function fixings(bar: Bar, lead: Edge[]): number[] {
  const out: number[] = []
  for (const [p, q] of lead) {
    const hit = segmentIntersection(bar.a, bar.b, p, q)
    if (hit) out.push(hit.t)
    // an end placed on a curve can stop a hair short of it
    if (segmentDistance(bar.a, p, q) < 0.05) out.push(0)
    if (segmentDistance(bar.b, p, q) < 0.05) out.push(1)
  }
  return out.sort((a, b) => a - b).filter((t, i, l) => !i || t - l[i - 1] > 1e-6)
}

/** Is the bar fixed far enough out on both sides of the line through p along dir? It stops at a break: the next section is a separate panel. */
function bracedAcross(bar: Bar, at: number, p: Pt, dir: Pt, s: Structure): boolean {
  const off = (t: number) => cross(dir, sub(lerp(bar.a, bar.b, t), p))
  const ts = fixings(bar, s.lead)
  const ends = fixings(bar, s.cuts)
  const lo = Math.max(0, ...ends.filter((t) => t < at - 1e-6))
  const hi = Math.min(1, ...ends.filter((t) => t > at + 1e-6))
  const reach = [...ts, ...ends].filter((t) => t >= lo - 1e-9 && t <= hi + 1e-9).map(off)
  return reach.some((v) => v >= BAR_REACH - 1e-6) && reach.some((v) => v <= -BAR_REACH + 1e-6)
}

/**
 * Can the panel still fold along a–b? A bar stops it when it crosses the line
 * and is fixed to lead on both sides, or when bars lie along nearly all of it.
 * A bar anywhere else makes no difference.
 */
export function lineBraced(a: Pt, b: Pt, s: Structure): boolean {
  const dir = norm(sub(b, a))
  const L = dist(a, b)
  const along: [number, number][] = []
  for (const bar of s.bars) {
    if (dist(bar.a, bar.b) < 1e-6) continue
    if ([bar.a, bar.b].every((q) => Math.abs(cross(dir, sub(q, a))) <= BAR_NEAR)) {
      const t = [dot(dir, sub(bar.a, a)), dot(dir, sub(bar.b, a))].sort((x, y) => x - y)
      along.push([Math.max(0, t[0]), Math.min(L, t[1])])
      continue
    }
    const hit = segmentIntersection(bar.a, bar.b, a, b)
    if (hit && bracedAcross(bar, hit.t, a, dir, s)) return true
  }
  along.sort((x, y) => x[0] - y[0])
  let covered = 0
  let end = 0
  for (const [t0, t1] of along) {
    covered += Math.max(0, t1 - Math.max(t0, end))
    end = Math.max(end, t1)
  }
  return covered >= ALONG * L
}

/** A bar running through a four-way joint, and on past it both ways. */
export function jointBraced(p: Pt, bars: Bar[]): boolean {
  return bars.some((b) => segmentDistance(p, b.a, b.b) <= BAR_NEAR && dist(b.a, p) >= BAR_REACH && dist(b.b, p) >= BAR_REACH && dot(sub(b.a, p), sub(b.b, p)) < 0)
}

export const onCut = (p: Pt, cuts: Edge[], tol = 0.02) => cuts.some(([a, b]) => segmentDistance(p, a, b) < tol)

/** Divide a straight run where section breaks cross it, leaving out the parts that are the break itself. */
export function splitAtCuts(a: Pt, b: Pt, cuts: Edge[], tol = 0.02): Edge[] {
  if (!cuts.length) return [[a, b]]
  const L = dist(a, b)
  const dir = norm(sub(b, a))
  const ts = [0, L]
  for (const [p, q] of cuts) {
    const hit = segmentIntersection(a, b, p, q)
    if (hit) ts.push(hit.t * L)
    for (const e of [p, q]) if (segmentDistance(e, a, b) < tol) ts.push(Math.max(0, Math.min(L, dot(dir, sub(e, a)))))
  }
  ts.sort((x, y) => x - y)
  const out: Edge[] = []
  let from = 0
  for (const t of ts) {
    if (t - from <= tol) continue
    const e: Edge = [add(a, scale(dir, from)), add(a, scale(dir, t))]
    if (!onCut(lerp(e[0], e[1], 0.5), cuts, tol)) out.push(e)
    from = t
  }
  return out
}

/** The parts of a bar that lie inside a shape. */
export function barInside(bar: Bar, outer: Poly, holes: Poly[] = []): Edge[] {
  const ring = (r: Poly): Edge[] => r.map((p, i) => [p, r[(i + 1) % r.length]])
  const ts = [0, ...fixings(bar, [outer, ...holes].flatMap(ring)), 1]
  const out: Edge[] = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-6 || !pointInShape(lerp(bar.a, bar.b, (ts[i] + ts[i + 1]) / 2), outer, holes)) continue
    out.push([lerp(bar.a, bar.b, ts[i]), lerp(bar.a, bar.b, ts[i + 1])])
  }
  return out
}

/** Carry bars and section names through a change that moves the whole design (resizing, fitting a border). */
export function moveStructure(p: Project, f: (q: Pt) => Pt): Partial<Project> {
  return {
    ...(p.bars ? { bars: p.bars.map((b) => ({ ...b, a: f(b.a), b: f(b.b) })) } : {}),
    ...(p.paint ? { paint: p.paint.map((s) => ({ ...s, pts: s.pts.map((q) => f(q)) })) } : {}),
    ...(p.sectionNames ? { sectionNames: p.sectionNames.map((s) => ({ ...s, seed: f(s.seed) })) } : {}),
  }
}

// ---------------------------------------------------------------------------
// weight

/**
 * Rounded figures for typical materials: 1/8 in glass, a solder bead on both
 * faces of a foil seam, 3/16 in lead came, a metal channel round the edge and
 * flat steel bar. Real materials vary, so the total is only a guide.
 */
export const WEIGHTS = {
  /** lb per square foot */
  glass: 1.6,
  /** lb per foot */
  seam: { foil: 0.07, came: 0.15 } as Record<SeamMethod, number>,
  edge: 0.15,
  bar: 0.16,
}

export type Weight = { glass: number; metal: number; total: number; /** in */ seamLength: number; edgeLength: number; barLength: number }

/** Rough weight (lb) of pieces built together inside one outline. Each inner seam is shared by two pieces. */
export function estimateWeight(shape: { outer: Poly; holes: Poly[] }, pieces: { outer: Poly; holes: Poly[]; area: number }[], bars: Bar[], method: SeamMethod): Weight {
  const around = (s: { outer: Poly; holes: Poly[] }) => [s.outer, ...s.holes].reduce((t, r) => t + perimeter(r), 0)
  const edgeLength = around(shape)
  const seamLength = Math.max(0, (pieces.reduce((t, p) => t + around(p), 0) - edgeLength) / 2)
  const barLength = bars.flatMap((b) => barInside(b, shape.outer, shape.holes)).reduce((t, [a, b]) => t + dist(a, b), 0)
  const glass = (pieces.reduce((t, p) => t + p.area, 0) / 144) * WEIGHTS.glass
  const metal = (seamLength * WEIGHTS.seam[method] + edgeLength * WEIGHTS.edge + barLength * WEIGHTS.bar) / 12
  return { glass, metal, total: glass + metal, seamLength, edgeLength, barLength }
}

// ---------------------------------------------------------------------------
// size

export type Advice = { tone: 'ok' | 'note' | 'warn'; text: string }

/** Is the bar fixed in at least two well separated places? */
export function barFixed(bar: Bar, lead: Edge[]): boolean {
  const ts = fixings(bar, lead)
  return ts.length > 1 && (ts[ts.length - 1] - ts[0]) * dist(bar.a, bar.b) >= BAR_REACH
}

/**
 * Whether something this big is worth splitting or bracing, going by the limits
 * the user set. It never says that a panel is strong enough.
 */
export function sizeAdvice(what: { outer: Poly; holes: Poly[]; width: number; height: number; weight: number }, bars: Bar[], limits: StructureLimits, one: string): Advice {
  const long = Math.max(what.width, what.height) > limits.maxSide
  const heavy = what.weight > limits.maxWeight
  // only bars that reach a good way across this part count
  const short = Math.min(what.width, what.height)
  const across = bars.filter((b) => barInside(b, what.outer, what.holes).reduce((t, [p, q]) => t + dist(p, q), 0) >= short / 2).length
  if (long && !across)
    return { tone: 'warn', text: `This ${one} is longer than ${fmtIn(limits.maxSide)}${heavy ? ` and about ${Math.round(what.weight)} lb` : ''}. ${one === 'section' ? 'Consider smaller sections or a reinforcing bar.' : 'Plan on sections, reinforcing bars or both.'}` }
  if (heavy) return { tone: 'warn', text: `This ${one} is about ${Math.round(what.weight)} lb, which is a lot to lift and hang in one piece. ${one === 'section' ? 'Smaller sections' : 'Sections'} would make it lighter to handle.` }
  if (long) return { tone: 'note', text: `This ${one} is longer than ${fmtIn(limits.maxSide)} and has ${across} bar${across === 1 ? '' : 's'} across it. Ask an experienced builder or installer whether that is enough.` }
  return { tone: 'ok', text: 'Within the size limits you set.' }
}
