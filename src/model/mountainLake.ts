/**
 * Mountain Lake at any size: a sunset behind snowy peaks, across a lake,
 * between two pines. The picture is composed to suit the opening (more rings,
 * ripples and branches in a bigger one, nearer and taller in an upright one),
 * then every colour area is cut into pieces that can really be made.
 */
import { splitLine } from '../geometry/bezier'
import { cutUp, faultOf, POOR, sharpCorners, type CutStyle } from '../geometry/cutUp'
import { checkPieces, checkStructure } from '../geometry/checks'
import { nearestOnEdge, panelOf } from '../geometry/outline'
import { assignmentsByPiece, detectPieces, type Piece } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { pointAt } from '../geometry/shapes'
import { bbox, centroid, pointInShape, rayCast } from '../geometry/polygon'
import { dist, norm, sub } from '../geometry/vec'
import { uid } from './defaults'
import { circle, heightAt, line, mid, P, sag, Scene, through } from './patterns'
import { STARTS } from './mountainLakeStarts'
import { bigSheets, glassFor } from './windowGlass'
import type { LeadLine, PanelShape, Project, Pt } from './types'
import { formatFraction } from './units'

/** A repeatable stream of numbers from 0 to 1, so a size always gives the same window. */
function random(seed: number) {
  let a = seed * 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const DOWN = () => P(0, 1)

/** The picture's colour areas, before they are cut into pieces. */
function compose(W: number, H: number, shape: PanelShape | undefined, seeds: number[]) {
  /** nudge a measurement by up to `by` either way; each part of the picture has its own stream, and seed 0 is as drawn */
  let rnd = random(0)
  let seed = 0
  let now = 0
  const part = (k: number) => {
    now = k
    seed = seeds[k]
    rnd = random(seed * 16 + k)
  }
  const style = (c: CutStyle) => {
    styles.push(c)
    parts.push(now)
  }
  const near = (v: number, by: number) => v + (seed ? (rnd() * 2 - 1) * by : 0)
  const panel = panelOf(W, H, shape)
  const styles: CutStyle[] = []
  /** which part of the picture each layer belongs to */
  const parts: number[] = []
  // bigger windows take somewhat bigger pieces, up to what 12 in glass allows
  const size = 24 * clamp(Math.sqrt((W * H) / 3456), 0.85, 1.5)
  const tall = H / W

  part(0)
  const horizon = near(H * (tall > 1 ? 0.6 : 0.64), H * 0.012)
  const bankY = horizon + near(clamp((H - horizon) * 0.54, 6.8, 40), 0.5)
  const foldY = H - near(clamp(H * 0.085, 3.8, 8), 0.3)

  // where the pines stand: the peaks are placed to suit them
  const hill = (y: number, d: number[]) => through(d.map((v, i) => P(-4 + (i * (W + 8)) / (d.length - 1), y + v)))
  const fold = hill(foldY, [0.2, -0.5, 0.9, 0.5, -0.9, 0])
  /** lowest a treetop has to start to stay clear of an arched top */
  const clear = (x: number, half: number, top: number) => {
    let y = top
    while (y < H / 2 && [P(x, y), P(x - half * 0.75, y + 7), P(x + half * 0.75, y + 7)].some((q) => q.x > 0 && q.x < W && (nearestOnEdge(panel, q).d < 3.2 || !pointInShape(q, panel.poly)))) y += 0.5
    return y
  }
  const plant = (x: number, half: number, highest: number) => {
    const foot = heightAt(fold, x) - near(3.1, 0.3)
    const top = clear(x, half, highest)
    const tiers = Math.max(3, Math.round((foot - top) / clamp(half, 5.4, 7.4)))
    // the more branches, the plainer the taper, so the treetop never gets too thin to cut
    const [bunch, slim] = tiers > 7 ? [1, 0.42] : [0.88, 0.36]
    // set the height so the far shore meets it half way down a branch, clear of the tips
    const place = (h: number) => tiers * ((horizon - foot + h) / h) ** (1 / bunch)
    let h = foot - top
    for (let d = 0; d < 3.2; d += 0.2) {
      const off = Math.abs((place(foot - top - d) % 1) - 0.5)
      if (off < Math.abs((place(h) % 1) - 0.5) - 0.02) h = foot - top - d
    }
    return { x, foot, tiers, y: (k: number) => foot - h + h * (k / tiers) ** bunch, reach: (k: number) => half * (slim + (1 - slim) * (k / tiers)) }
  }
  const edge = clamp(W * 0.042, 3.1, 6)
  part(6)
  const halfL = near(clamp(W * 0.094, 4.4, 9), 0.5)
  const leftPine = plant(halfL + near(edge, 0.5), halfL, near(H * 0.11, 1.6))
  part(7)
  const halfR = near(clamp(W * 0.074, 4, 7.5), 0.5)
  const rightPine = plant(W - halfR - near(edge, 0.5), halfR, near(H * 0.315, 2.2))

  // the two snowy peaks
  const peakH = (share: number, wide: number) => Math.min(share * H, wide * W)
  part(3)
  const peakL = P(near(Math.max(W * 0.345, leftPine.x + halfL + 2.5), W * 0.03), horizon - near(peakH(0.47, 0.6), 1.8))
  part(4)
  const peakR = P(near(rightPine.x - 0.5, 1.2), horizon - near(peakH(0.4, 0.5), 1.8))
  /** how far their facing sides run out for each inch down */
  const FALL = [0.82, 0.86]
  const across = FALL[0] + FALL[1]
  const valley = (peakR.x - peakL.x + FALL[0] * peakL.y + FALL[1] * peakR.y) / across
  const valleyX = peakL.x + FALL[0] * (valley - peakL.y)

  // sky: rings of light round the sun
  part(9)
  const r0 = near(clamp(Math.min(W, H) * 0.092, 3, 5.2), 0.4)
  part(1)
  // well up out of the valley between the peaks
  const sunY = Math.min(near(H * 0.42, H * 0.02), valley - 1.15 * r0)
  const open = Math.max(0, ((valley - sunY) * across) / 2 - r0)
  const sun = P(clamp(near(W * 0.597, W * 0.015), valleyX - open, valleyX + open), sunY)
  part(8)
  const far = Math.max(Math.hypot(sun.x, sun.y), Math.hypot(W - sun.x, sun.y))
  const rings = [r0]
  /** how badly a ring grazes the arched top, which would leave long thin points between the two */
  const rim = Array.from({ length: 49 }, (_, i) => (i * Math.PI) / 48).map((a) => {
    const rise = shape?.rise ?? 0
    return { p: P((W / 2) * (1 - Math.cos(a)), rise * (1 - Math.sin(a))), along: norm(P((W / 2) * Math.sin(a), -rise * Math.cos(a))) }
  })
  const grazes = (r: number) =>
    rim.reduce((worst, { p, along }) => {
      const d = dist(p, sun)
      const cross = Math.abs((p.x - sun.x) * along.x + (p.y - sun.y) * along.y) / d
      return Math.abs(d - r) < 1.3 ? Math.max(worst, 0.5 - cross) : worst
    }, 0)
  while (rings[rings.length - 1] < far - 2) {
    const r = rings[rings.length - 1] + near(clamp(5.4 + rings.length * 0.55, 5, 9), 0.6)
    const cost = (shift: number) => grazes(r + shift) * 10 + Math.abs(shift) * 0.4
    rings.push(r + (shape ? [0, 0.6, -0.6, 1.2, -1.2, 1.8, 2.4, 3].reduce((a, b) => (cost(b) < cost(a) ? b : a)) : 0))
  }
  const skyGlass = ['amber', 'peach', 'rose', 'lilac', 'sky', 'sky']
  const s = new Scene(W, H, (p) => {
    const ring = rings.findIndex((r) => dist(p, sun) < r)
    if (ring === 0) return 'g12_sun'
    return `g12_${ring < 0 ? 'sky' : skyGlass[Math.min(5, Math.floor(((ring - 1) * 6) / (rings.length - 1)))]}`
  }, shape)
  s.add(...rings.flatMap((r) => circle(sun, r)))
  style({ along: (p) => norm(sub(p, sun)), size })

  // mountains, far to near
  const mountain = (peak: Pt, spreadL: number | Pt[], spreadR: number, snow: [number, number], down: Pt | null, paint: (side: 'left' | 'right') => string) => {
    const base = horizon + 2
    const h = base - peak.y
    /** the left-hand edge going down, from below the peak to the foot */
    const slope = typeof spreadL === 'number' ? [P(peak.x - spreadL * h, base)] : spreadL
    const left = (t: number) => mid(peak, slope[0], Math.min(1, (t * h) / (slope[0].y - peak.y)))
    const right = P(peak.x + spreadR * h, base)
    // the ridge curves down to one side, or makes for a treetop in front of it
    const curve = sag(peak, P(peak.x + 0.12 * h, base), 0.03 * h)
    const bend = down && (down.y - peak.y) / h
    const ridge = (t: number) => (down === null || bend === null ? pointAt(curve, t) : t < bend ? mid(peak, down, t / bend) : P(down.x, peak.y + t * h))
    const inside: LeadLine[] = bend === null ? [curve] : bend > 0 ? [line(peak, ridge(bend)), line(ridge(bend), ridge(1))] : [line(P(down!.x, peak.y), ridge(1))]
    if (snow[0]) {
      inside.push(line(ridge(snow[0]), left(snow[0])))
      inside.push(line(ridge(snow[1]), mid(peak, right, snow[1])))
    }
    s.cover([line(peak, right), ...[right, ...slope.toReversed(), peak].slice(1).map((q, i, all) => line(i ? all[i - 1] : right, q))], (p) => {
      const t = (p.y - peak.y) / h
      const side = p.x < ridge(clamp(t, 0, 1)).x ? 'left' : 'right'
      return t < (side === 'left' ? snow[0] : snow[1]) ? 'g12_snow' : paint(side)
    }, inside)
    style({ along: (p) => norm(sub(p, P(peak.x, peak.y - 2))), size: size * 1.1 })
  }
  part(2)
  const distant = P(near(W * 0.712, W * 0.03), horizon - near(peakH(0.21, 0.24), 1.5))
  // left out where the nearer two hide all but a scrap of it
  if (distant.y < valley - 4.5) mountain(distant, 1.2, 1.2, [0, 0], null, (side) => (side === 'left' ? 'g12_lilac' : 'g12_violet'))
  part(3)
  const base = horizon + 2
  let slope: number | Pt[] = 0.92
  if (peakL.x - slope * (base - peakL.y) < leftPine.x + halfL + 3) {
    // its long side comes down to the tip of a branch, so no scrap of sky is caught between them
    const { x, y, reach, tiers } = leftPine
    const tip = (k: number, side: 1 | -1) => P(x + side * reach(k), y(k))
    const steep = (k: number) => (peakL.x - tip(k, 1).x) / Math.max(0.1, y(k) - peakL.y)
    let k = 1
    for (let i = 2; i <= tiers; i++) if (Math.abs(Math.log(steep(i) / 0.85)) < Math.abs(Math.log(steep(k) / 0.85))) k = i
    const run = clamp(steep(k), 0.5, 1.4)
    // behind the pine it goes on down to a branch on the other side, unless that's nearly at the water
    let j = k
    while (j < tiers && y(j) < y(k) + (0.6 * (reach(k) + reach(j))) / run) j++
    const out = tip(j, -1)
    const beyond = P(-4, out.y + (out.x + 4) / run)
    slope = [tip(k, 1), P(x, y(k))]
    if (out.y + out.x / run < horizon - 3.5) slope.push(P(x, y(j)), out, beyond, P(-4, base))
    else slope.push(P(x, base))
  }
  mountain(peakL, slope, FALL[0], [near(0.32, 0.03), near(0.25, 0.03)], null, (side) => (side === 'left' ? 'g12_cobalt' : 'g12_slate'))
  part(4)
  mountain(peakR, FALL[1], 1, [near(0.3, 0.03), near(0.32, 0.03)], P(rightPine.x, rightPine.y(0)), (side) => (side === 'left' ? 'g12_slate' : 'g12_cobalt'))

  // the bank meets each pine half way down a branch, and dips between them
  part(5)
  const bankAt = ({ tiers, y }: typeof leftPine) => {
    let best = 0
    for (let k = tiers; k > 1; k--) {
      const m = (y(k) + y(k - 1)) / 2
      if (!best || Math.abs(m - bankY) < Math.abs(best - bankY)) best = m
    }
    return best
  }
  const [bankL, bankR] = [bankAt(leftPine), bankAt(rightPine)]
  const dip = Math.max(bankL, bankR, bankY) + near(1.1, 0.5)
  const gap = rightPine.x - leftPine.x
  const bank = through([P(-4, bankL - 0.3), P(leftPine.x, bankL), P(leftPine.x + gap * 0.36, dip), P(leftPine.x + gap * 0.62, dip - 0.3), P(rightPine.x, bankR), P(W + 4, bankR - 0.3)])

  // lake: ripples, with the sun's path across it
  const wave = (y: number, a: number, ph: number) => {
    const n = Math.max(5, Math.round(W / 10) + 1)
    return through(Array.from({ length: n + 1 }, (_, i) => P(-4 + (i * (W + 8)) / n, y + a * Math.sin(i * 1.9 + ph))))
  }
  const band = (top: LeadLine[]) => [...top, line(top[top.length - 1].p1, P(W + 4, H + 12)), line(P(W + 4, H + 12), P(-4, H + 12)), line(P(-4, H + 12), top[0].p0)]
  // rows of water down to where the bank first rises, which leaves the last row somewhat deeper
  const depth = Math.min(bankL, bankR) - 0.4 - horizon
  const rows = Math.max(1, Math.round(depth / clamp(H * 0.075, 4.2, 6)))
  const ripples: LeadLine[] = []
  for (let k = 1; k < rows; k++) ripples.push(...wave(near(horizon + (depth * k) / rows, 0.3), 0.35, k * 1.1))
  s.cover(band(wave(horizon, 0.25, 0)), (p) => {
    const d = Math.abs(p.x - sun.x) / W
    return d < 0.08 ? 'g12_sun' : d < 0.16 ? 'g12_amber' : d < 0.29 ? 'g12_rose' : 'g12_teal'
  }, ripples)
  style({ along: DOWN, size })

  // meadow, with the pines rooted behind the front of it
  s.cover(band(bank), 'g12_leaf')
  style({ along: DOWN, size })

  const pine = ({ x, foot, tiers, y, reach }: ReturnType<typeof plant>) => {
    s.cover([line(P(x - 1.05, foot - 1), P(x + 1.05, foot - 1)), line(P(x + 1.05, foot - 1), P(x + 1.25, foot + 12)), line(P(x + 1.25, foot + 12), P(x - 1.25, foot + 12)), line(P(x - 1.25, foot + 12), P(x - 1.05, foot - 1))], 'g12_bark')
    style({ along: DOWN, size })
    for (let k = tiers; k >= 1; k--) {
      const b = reach(k)
      const a = k === 1 ? 0 : reach(k - 1) * 0.55
      const loop = [line(P(x - a, y(k - 1)), P(x - b, y(k))), sag(P(x - b, y(k)), P(x + b, y(k)), 0.5), line(P(x + b, y(k)), P(x + a, y(k - 1)))]
      if (a) loop.push(sag(P(x + a, y(k - 1)), P(x - a, y(k - 1)), -0.5 * (a / reach(k - 1))))
      s.cover(loop, 'g12_pine')
      style({ along: DOWN, size })
    }
  }
  part(6)
  pine(leftPine)
  part(7)
  pine(rightPine)
  part(5)
  s.cover(band(fold), 'g12_moss')
  style({ along: DOWN, size })
  return { s, styles, parts }
}

/** Take out joints inside one area of the picture (a ring, a ripple) wherever they leave a scrap beside them. */
function tidy(s: Scene, limit: number): { lines: LeadLine[]; areas: Piece[]; joints: Pt[] } | null {
  let lines = s.clipped()
  // a shaped top is drawn as lead in a plain rectangle, which is quicker, and what falls outside it left out
  const panel = panelOf(s.W, s.H, s.shape)
  const find = (ls: LeadLine[]) => {
    if (panel.rect) return detectPieces(s.W, s.H, ls)
    const all = detectPieces(s.W, s.H, [...ls, ...panel.lines])
    return { ...all, pieces: all.pieces.filter((p) => pointInShape(p.label, panel.poly)) }
  }
  const at = (pieces: Piece[], p: Pt) => pieces.findIndex((x) => pointInShape(p, x.outer, x.holes))
  let found = find(lines)
  /** drop lines joined to nothing: crumbs left where three shapes meet at a corner */
  const sweep = () => {
    if (!found.dangling.length) return
    const loose = (p: Pt) => found.dangling.some((d) => d.some((q) => dist(p, q) < 0.012))
    lines = lines.filter((l) => !(loose(l.p0) && loose(l.p1)))
    found = find(lines)
  }
  /** the picture's own joints: lines with the same shape both sides */
  const sides = (l: LeadLine) => {
    const m = pointAt(l, 0.5)
    const d = norm(sub(pointAt(l, 0.51), m))
    return [P(m.x - d.y * 0.04, m.y + d.x * 0.04), P(m.x + d.y * 0.04, m.y - d.x * 0.04)]
  }
  const isJoint = (l: LeadLine) => {
    const [q, r] = sides(l)
    return s.layerAt(q) === s.layerAt(r)
  }
  /** Where a ring or ripple runs into an edge at too fine an angle, turn it square to the edge a little before. */
  function blunt() {
    let changed = false
    for (const area of found.pieces) {
      const { poly, at } = sharpCorners(area.outer)
      for (const i of at) {
        const l = lines.find((x) => (dist(x.p0, poly[i]) < 0.02 || dist(x.p1, poly[i]) < 0.02) && dist(x.p0, x.p1) > 4 && isJoint(x))
        if (!l) continue
        const fromEnd = dist(l.p1, poly[i]) < 0.02
        const len = dist(l.p0, l.p1)
        for (let back = 1; back < len - 2.5; back += 0.25) {
          const t = fromEnd ? 1 - back / len : back / len
          const p = pointAt(l, t)
          const d = norm(sub(pointAt(l, t + 0.01), p))
          const way = [P(-d.y, d.x), P(d.y, -d.x)].find((w) => pointInShape(P(p.x + w.x * 0.05, p.y + w.y * 0.05), poly))
          const hit = way && rayCast(p, way, [poly], 0.06)
          if (!hit || hit.t < 1.7) continue
          if (hit.t > 3) break
          const [a, b] = splitLine(l, t, `${l.id}a`, `${l.id}b`)
          lines = [...lines.filter((x) => x !== l), fromEnd ? a : b, line(p, hit.point)]
          changed = true
          break
        }
      }
    }
    if (changed) found = find(lines)
  }
  sweep()
  blunt()
  const kept = new Set<LeadLine>()
  for (let round = 0; round < 6; round++) {
    const { pieces } = found
    const poor = pieces.map((p) => faultOf(p.outer))
    if (poor.every((f) => f < POOR)) break
    type Join = { lines: LeadLine[]; len: number; a: number; b: number }
    const between = new Map<string, Join>()
    for (const l of lines) {
      const [q, r] = sides(l)
      if (kept.has(l) || s.layerAt(q) !== s.layerAt(r)) continue
      const [a, b] = [at(pieces, q), at(pieces, r)].sort((x, y) => x - y)
      if (a < 0 || a === b) continue
      const e = between.get(`${a},${b}`) ?? { lines: [], len: 0, a, b }
      e.lines.push(l)
      e.len += dist(l.p0, l.p1)
      between.set(`${a},${b}`, e)
    }
    if (!round) {
      // areas shut in by the picture itself stay as they are: with too many poor ones, there's no more to do
      const free = new Set([...between.values()].flatMap((e) => [e.a, e.b]))
      if (pieces.reduce((t, p, i) => t + (free.has(i) ? 0 : poorness(p.outer)), 0) > limit) return null
    }
    const used = new Set<number>()
    const tries: Join[] = []
    pieces.forEach((_, i) => {
      if (poor[i] < POOR || used.has(i)) return
      // a long line is part of the picture: only ones round a scrap can go
      const best = [...between.values()].filter((e) => (e.a === i || e.b === i) && !used.has(e.a) && !used.has(e.b) && (e.len < 9 || Math.min(pieces[e.a].area, pieces[e.b].area) < (s.layerAt(pieces[i].label) ? 45 : 32))).sort((x, y) => y.len - x.len)[0]
      if (!best) return
      used.add(best.a).add(best.b)
      tries.push(best)
    })
    if (!tries.length) break
    const without = (joins: Join[]) => lines.filter((l) => !joins.some((j) => j.lines.includes(l)))
    let next = find(without(tries))
    // put back any that didn't help
    const helped = tries.filter((j) => {
      const joined = next.pieces[at(next.pieces, pieces[j.a].label)]
      const ok = joined && faultOf(joined.outer) < poor[j.a] + poor[j.b] - 4
      if (!ok) for (const l of j.lines) kept.add(l)
      return ok
    })
    if (helped.length < tries.length) next = find(without(helped))
    lines = without(helped)
    found = next
  }
  blunt()
  sweep()
  const meets = new Array(found.graph.verts.length).fill(0)
  for (const [a, b] of found.graph.edges) {
    meets[a]++
    meets[b]++
  }
  return { lines, areas: found.pieces, joints: found.graph.verts.filter((_, i) => meets[i] > 2) }
}


/** The parts of the picture that meet round an area: moving one of them is what could mend it. */
function partsRound(d: Draft, area: Piece): number[] {
  const out = new Set<number>()
  area.outer.forEach((p, i) => {
    const q = area.outer[(i + 1) % area.outer.length]
    const m = mid(p, q)
    const e = norm(sub(q, p))
    for (const side of [0.05, -0.05]) out.add(d.parts[d.s.layerAt(P(m.x - e.y * side, m.y + e.x * side))])
  })
  // the rings can move on their own, with the sun, or as it grows
  if (out.has(8)) out.add(1).add(9)
  return [...out]
}

/** How bad an area or piece is, if bad enough to matter. */
const poorness = (p: Pt[]) => (faultOf(p) >= POOR ? faultOf(p) : 0)

type Draft = ReturnType<typeof compose> & NonNullable<ReturnType<typeof tidy>> & { rough: number }
function draft(W: number, H: number, shape: PanelShape | undefined, seeds: number[], limit = Infinity): Draft | null {
  const c = compose(W, H, shape, seeds)
  const t = tidy(c.s, limit)
  return t && { ...c, ...t, rough: t.areas.reduce((sum, a) => sum + poorness(a.outer), 0) }
}

type Cutting = { cuts: [Pt, Pt][]; pieces: Pt[][]; made: Pt[] }

/** Cut every area into pieces. Areas met before, unchanged, are remembered. */
function cutAll(d: Draft, seen: Map<string, Cutting>) {
  const joints = [...d.joints]
  const cuts: [Pt, Pt][] = []
  let fault = 0
  const poor: Pt[] = []
  for (const a of d.areas) {
    const box = bbox(a.outer)
    const by = joints.filter((j) => j.x > box.minX - 1.2 && j.x < box.maxX + 1.2 && j.y > box.minY - 1.2 && j.y < box.maxY + 1.2)
    const layer = d.s.layerAt(a.label)
    const key = `${layer}:${[...a.outer, ...by].map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')}`
    let c = seen.get(key)
    if (!c) {
      const made = [...by]
      const plan = cutUp(a.outer, a.holes, { ...d.styles[layer], whole: d.s.glassAt(a.label) === 'g12_sun' && layer === 0 }, made)
      c = { cuts: plan.cuts.map((q) => [q.a, q.b]), pieces: plan.pieces, made: made.slice(by.length) }
      seen.set(key, c)
    }
    joints.push(...c.made)
    cuts.push(...c.cuts)
    for (const p of c.pieces) {
      const f = poorness(p)
      if (!f) continue
      fault += f
      poor.push(centroid(p))
    }
  }
  return { cuts, fault, poor }
}

/** What the app's own Check step would say about it. */
function check(p: Project) {
  const panel = panelOf(p.width, p.height, p.shape)
  const { pieces, graph, dangling, gaps } = detectPieces(p.width, p.height, p.lines, panel.rect ? {} : { outline: panel.lines })
  const issues = [
    ...checkPieces({ pieces, cutting: cuttingPieces(pieces, p.seams), assigned: assignmentsByPiece(pieces, p.assignments), library: bigSheets(), settings: p.checks, layout: p.layout }),
    ...checkStructure(p.width, p.height, p.lines, graph, p.checks, panel.rect ? undefined : (q) => nearestOnEdge(panel, q).d < 0.02),
  ]
  return { pieces, faults: [...issues.map((i) => i.at), ...dangling.map((d) => d[0]), ...gaps.map((g) => g.at)] }
}

export type WindowSize = { width: number; height: number; shape?: PanelShape }
export type MountainLake = {
  project: Project
  /** each piece with the glass it's cut from, for a picture of the finished window */
  pieces: { outer: Pt[]; holes: Pt[][]; glassId: string }[]
  /** the smallest piece (sq in) */
  smallest: number
  /** places the Check step would flag: 0 when the design is ready to build */
  problems: number
  /** where each part of the picture ended up, to carry on from */
  seeds: number[]
  /** 0 when every piece is a good size and shape */
  score: number
}

/** Sizes the picture can be composed for (in). */
export const WINDOW_RANGE = { min: 36, max: 108 }
export const DEFAULT_WINDOW: WindowSize = { width: 72, height: 48 }
/** How high an arched top can rise in a window (in). */
export const archRange = (width: number, height: number) => ({ min: 6, max: Math.floor(Math.min(width * 0.6, height * 0.5)) })
/** An arched top: a half circle where there's room for one, unless a height is given. */
export const archTop = (width: number, height: number, rise = width / 2): PanelShape => {
  const { min, max } = archRange(width, height)
  return { kind: 'arch', rise: clamp(rise, min, max) }
}

/** Why a size can't be made, or null when it can. */
export function windowError({ width, height, shape }: WindowSize): string | null {
  const { min, max } = WINDOW_RANGE
  if (!(width >= min && width <= max && height >= min && height <= max)) return `This picture works from ${min} to ${max} in each way.`
  if (shape && shape.kind !== 'rect' && shape.kind !== 'arch') return 'This picture fits a rectangle or an arched top.'
  return null
}

/** Tuned layouts for the sizes nearest this one: good places to start from. */
function startsFor({ width, height, shape }: WindowSize): number[][] {
  const off = ([w, h]: [number, number, string]) => Math.hypot(w - width, h - height)
  const near = [...STARTS[shape?.kind === 'arch' ? 'arch' : 'rect']].sort((a, b) => off(a) - off(b)).slice(0, 4)
  return near.map(([, , nudges]) => nudges.split('.').map(Number))
}

type Try = { draft: Draft; seeds: number[]; score: number; poor: Pt[]; cuts?: LeadLine[]; made?: Made }
type Made = Omit<MountainLake, 'seeds' | 'score'>

/** Bigger windows take longer to try, so they get fewer goes. */
const triesFor = ({ width, height }: WindowSize) => Math.round(clamp((11 * 4500) / (width * height), 5, 14))

/**
 * Compose the window for a size, moving one part of the picture at a time until
 * every piece is good. It gives up after `work` tries with the best so far.
 * Pausing after each try, it can run without holding up the page. Each `turn`
 * tries different moves, to carry on `from` an earlier result.
 */
export function* composeWindow(size: WindowSize, from?: number[], work = triesFor(size), turn = 0): Generator<number, MountainLake> {
  const wrong = windowError(size)
  if (wrong) throw new RangeError(wrong)
  const { width: W, height: H, shape } = size
  const [start, ...others] = from ? [from] : startsFor(size)
  const rnd = random(Math.round(W * 31 + H * 1700) + turn * 7)
  const seen = new Map<string, Cutting>()
  const build = (d: Draft, cuts: LeadLine[]): { made: Made; poor: Pt[] } => {
    d.s.lines = [...d.lines, ...cuts]
    const usual = W === DEFAULT_WINDOW.width && H === DEFAULT_WINDOW.height && !shape
    const project = d.s.project(`Mountain Lake (${usual ? 'very large window' : `${formatFraction(W)} × ${formatFraction(H)} in`})`)
    const { pieces, faults } = check(project)
    return { made: { project, pieces: pieces.map((p) => ({ outer: p.outer, holes: p.holes, glassId: d.s.glassAt(p.label) })), smallest: Math.min(...pieces.map((p) => p.area)), problems: faults.length }, poor: faults }
  }
  /** null when it's clearly no better than `beat` */
  const measure = (seeds: number[], beat = Infinity): Try | null => {
    const d = draft(W, H, shape, seeds, beat < 1000 ? 0 : beat - 1000)
    if (!d) return null
    if (d.rough) return { draft: d, seeds, score: 1000 + d.rough, poor: d.areas.filter((a) => poorness(a.outer)).map((a) => a.label) }
    const { cuts, fault, poor } = cutAll(d, seen)
    const lines = cuts.map(([a, b]) => line(a, b))
    if (fault) return { draft: d, seeds, score: 100 + fault, poor, cuts: lines }
    const { made, poor: marked } = build(d, lines)
    return { draft: d, seeds, score: made.problems * 5, poor: marked, cuts: lines, made }
  }
  let best = measure(start)!
  const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)]
  for (let spent = 1; spent < work && best.score > 0; ) {
    yield spent / work
    let next = others.shift()
    if (!next) {
      const at = pick(best.poor)
      const { areas } = best.draft
      const area = areas.find((a) => pointInShape(at, a.outer, a.holes)) ?? pick(areas)
      next = [...best.seeds]
      next[pick(partsRound(best.draft, area))] = 1 + Math.floor(rnd() * 999)
    }
    const t = measure(next, best.score)
    spent += t ? 1 : 0.5
    if (t && t.score < best.score) best = t
  }
  const made = best.made ?? build(best.draft, best.cuts ?? cutAll(best.draft, seen).cuts.map(([a, b]) => line(a, b))).made
  return { ...made, seeds: best.seeds, score: best.score }
}

const drawn = new Map<string, MountainLake>()
const keyOf = ({ width, height, shape }: WindowSize) => `${width}x${height}${shape?.kind === 'arch' ? `^${shape.rise}` : ''}`
/** A window already composed in this visit. */
export const composed = (size: WindowSize) => drawn.get(keyOf(size))
export function keepComposed(size: WindowSize, w: MountainLake) {
  if (drawn.size > 20) drawn.clear()
  drawn.set(keyOf(size), w)
}

/** The same design as a new project. */
export function asNewProject(w: MountainLake): Project {
  const now = Date.now()
  return { ...structuredClone(w.project), id: uid('prj_'), createdAt: now, updatedAt: now }
}

/** The window at any size, all in one go. */
export function mountainLakeAt(size: WindowSize): MountainLake {
  const known = composed(size)
  if (known) return known
  const steps = composeWindow(size)
  let step = steps.next()
  while (!step.done) step = steps.next()
  keepComposed(size, step.value)
  return step.value
}

/** 6 × 4 ft: sunset behind mountains, across a lake, between two pines. */
export const mountainLake = () => asNewProject(mountainLakeAt(DEFAULT_WINDOW))
export const mountainLakeGlass = () => glassFor(mountainLakeAt(DEFAULT_WINDOW))
