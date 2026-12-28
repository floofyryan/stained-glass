import { cubicAt } from '../geometry/bezier'
import { defaultChecks, defaultLayout, defaultSeams, uid } from './defaults'
import { mountainLake, mountainLakeGlass } from './mountainLake'
import { prairieWindow, sailboat } from './patterns'
import type { GlassSheet, LeadLine, PieceAssignment, Project, Pt } from './types'

// ---- small construction helpers -------------------------------------------
let n = 0
const id = () => `s${n++}`
const P = (x: number, y: number): Pt => ({ x, y })
const line = (a: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, p1: b })
const curve = (a: Pt, c1: Pt, c2: Pt, b: Pt): LeadLine => ({ id: id(), p0: a, c1, c2, p1: b })
/** Circular arc as one cubic (spans up to 90°). Angles in degrees, y down. */
function arc(c: Pt, r: number, a0: number, a1: number): LeadLine {
  const t0 = (a0 * Math.PI) / 180
  const t1 = (a1 * Math.PI) / 180
  const k = (4 / 3) * Math.tan((t1 - t0) / 4)
  const p0 = P(c.x + r * Math.cos(t0), c.y + r * Math.sin(t0))
  const p1 = P(c.x + r * Math.cos(t1), c.y + r * Math.sin(t1))
  return curve(p0, P(p0.x - k * r * Math.sin(t0), p0.y + k * r * Math.cos(t0)), P(p1.x + k * r * Math.sin(t1), p1.y - k * r * Math.cos(t1)), p1)
}
const polar = (c: Pt, r: number, deg: number) => P(c.x + r * Math.cos((deg * Math.PI) / 180), c.y + r * Math.sin((deg * Math.PI) / 180))
/** Point on segment ab at height y. */
const atY = (a: Pt, b: Pt, y: number) => P(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y)
const on = (l: LeadLine, t: number) => cubicAt([l.p0, l.c1!, l.c2!, l.p1], t)
const seed = (x: number, y: number, glassId: string, grainAngle?: number): PieceAssignment => ({ id: uid('as_'), seed: P(x, y), glassId, grainAngle })

function project(name: string, width: number, height: number, lines: LeadLine[], assignments: PieceAssignment[]): Project {
  const now = Date.now()
  return {
    id: uid('prj_'),
    name,
    width,
    height,
    lines,
    assignments,
    seams: defaultSeams(),
    layout: defaultLayout(),
    checks: defaultChecks(),
    createdAt: now,
    updatedAt: now,
  }
}

// ---- 1. Sunrise Window (beginner) -------------------------------------------
export function sunriseWindow(): Project {
  const W = 9
  const H = 7
  const hy = 4.6
  const sunC = P(4.5, hy)
  const r = 1.7
  const hill = curve(P(0, 5.9), P(2.5, 5.2), P(6, 6.4), P(W, 5.5))
  const lines: LeadLine[] = [
    line(P(0, hy), P(sunC.x - r, hy)),
    line(P(sunC.x - r, hy), P(sunC.x, hy)),
    line(P(sunC.x, hy), P(sunC.x + r, hy)),
    line(P(sunC.x + r, hy), P(W, hy)),
    arc(sunC, r, 180, 240),
    arc(sunC, r, 240, 270),
    arc(sunC, r, 270, 300),
    arc(sunC, r, 300, 360),
    // rays
    line(polar(sunC, r, 205), P(0, 2.5)),
    line(polar(sunC, r, 240), P(1.7, 0)),
    line(polar(sunC, r, 270), P(4.5, 0)),
    line(polar(sunC, r, 300), P(7.3, 0)),
    line(polar(sunC, r, 335), P(W, 2.5)),
    // fields
    hill,
    line(P(sunC.x - r, hy), on(hill, 0.25)),
    line(P(sunC.x, hy), on(hill, 0.5)),
    line(P(sunC.x + r, hy), on(hill, 0.8)),
    line(on(hill, 0.32), P(2.6, H)),
    line(on(hill, 0.57), P(5.3, H)),
    line(on(hill, 0.87), P(8.3, H)),
  ]
  const a = [
    seed(4.5, 3.8, 'g_sun'),
    seed(1.0, 3.7, 'g_amber'),
    seed(8.0, 3.7, 'g_amber'),
    seed(0.5, 0.6, 'g_pink'),
    seed(8.5, 0.6, 'g_pink'),
    seed(3.4, 1.0, 'g_sky', 0),
    seed(5.6, 1.0, 'g_sky', 0),
    seed(1.2, 5.1, 'g_leaf', 90),
    seed(3.6, 5.1, 'g_leaf', 90),
    seed(5.4, 5.1, 'g_leaf', 90),
    seed(8.0, 5.0, 'g_leaf', 90),
    seed(0.5, 6.6, 'g_moss'),
    seed(3.2, 6.6, 'g_moss'),
    seed(5.8, 6.7, 'g_moss'),
    seed(8.6, 6.6, 'g_moss'),
  ]
  return project('Sunrise Window (beginner)', W, H, lines, a)
}

// ---- 2. Tulip Garden (intermediate) ---------------------------------------
export function tulipGarden(): Project {
  const W = 12
  const H = 16
  const BL = P(5.75, 8.6)
  const BR = P(6.25, 8.6)
  const BM = P(6, 8.6)
  const L = P(3.7, 4.3)
  const R = P(8.3, 4.3)
  const M = P(6, 3.3)
  const C = P(6, 7.3)
  const stemL0 = BL
  const stemL1 = P(5.8, H)
  const stemR0 = BR
  const stemR1 = P(6.35, H)
  const outerL = curve(BL, P(4.3, 8.4), P(3.5, 6.2), L)
  const outerR = curve(BR, P(7.7, 8.4), P(8.5, 6.2), R)
  // leaves attach exactly on the stem lines
  const sL1 = atY(stemL0, stemL1, 13.6)
  const sL2 = atY(stemL0, stemL1, 11.6)
  const sR1 = atY(stemR0, stemR1, 12.9)
  const sR2 = atY(stemR0, stemR1, 10.9)
  const leafL1 = curve(sL1, P(4.2, 13.6), P(2.6, 11.8), P(1.9, 9.7))
  const leafL2 = curve(P(1.9, 9.7), P(3.4, 10.0), P(5.0, 10.5), sL2)
  const leafR1 = curve(sR1, P(8.0, 12.9), P(9.4, 11.4), P(10.1, 9.2))
  const leafR2 = curve(P(10.1, 9.2), P(8.7, 9.5), P(7.1, 9.9), sR2)
  const scallopL = curve(L, P(4.6, 3.4), P(5.4, 3.2), M)
  const scallopR = curve(M, P(6.6, 3.2), P(7.4, 3.4), R)
  const midL = curve(P(0, 8.6), P(1.6, 8.0), P(2.8, 7.4), on(outerL, 0.62))
  const midR = curve(on(outerR, 0.62), P(9.4, 7.8), P(10.6, 8.0), P(W, 7.4))
  const gL = atY(stemL0, stemL1, 13.75)
  const gR = atY(stemR0, stemR1, 14.2)
  const groundL = curve(P(0, 14.2), P(2, 13.4), P(4.4, 13.7), gL)
  const groundR = curve(gR, P(8, 14.3), P(10, 14.4), P(W, 13.6))
  const skyL = curve(L, P(2.6, 4.0), P(1.2, 3.4), P(0, 3.6))
  const skyR = curve(R, P(9.4, 4.0), P(10.8, 4.6), P(W, 4.2))
  const lines: LeadLine[] = [
    outerL,
    outerR,
    scallopL,
    scallopR,
    curve(L, P(4.7, 5.7), P(5.6, 6.6), C),
    curve(R, P(7.3, 5.7), P(6.4, 6.6), C),
    line(C, BM),
    line(BL, BR),
    line(stemL0, stemL1),
    line(stemR0, stemR1),
    leafL1,
    leafL2,
    leafR1,
    leafR2,
    groundL,
    groundR,
    line(gL, gR),
    // sky
    skyL,
    skyR,
    curve(M, P(5.6, 2.2), P(6.6, 1.0), P(6.2, 0)),
    midL,
    midR,
    curve(P(4.4, 0), P(4.6, 1.2), P(4.4, 2.4), on(scallopL, 0.45)),
    curve(P(8.0, 0), P(7.8, 1.3), P(7.9, 2.6), on(scallopR, 0.6)),
    curve(P(0, 6.2), P(1.3, 5.9), P(2.6, 5.4), on(outerL, 0.86)),
    curve(on(outerR, 0.86), P(9.4, 5.6), P(10.7, 5.9), P(W, 6.0)),
    curve(on(midL, 0.5), P(2.6, 8.6), P(3.1, 9.4), on(leafL2, 0.45)),
    curve(on(midR, 0.45), P(8.9, 8.7), P(9.1, 9.1), on(leafR2, 0.3)),
    line(on(groundL, 0.45), P(2.6, H)),
    line(on(leafL1, 0.4), on(groundL, 0.6)),
    line(on(groundR, 0.6), P(9.4, H)),
    curve(P(2.6, 0), P(3.0, 1.2), P(2.4, 2.6), on(skyL, 0.55)),
    curve(P(9.6, 0), P(9.2, 1.6), P(9.8, 3.0), on(skyR, 0.55)),
    line(P(1.9, 9.7), P(0, 8.95)),
    line(P(10.1, 9.2), P(W, 8.2)),
    curve(on(leafL1, 0.5), P(2.6, 12.6), P(1.4, 12.6), P(0, 12.9)),
    curve(on(leafR1, 0.5), P(10.0, 11.6), P(11.0, 12.0), P(W, 12.1)),
  ]
  const a = [
    seed(6, 5, 'g_ruby'),
    seed(4.6, 6.6, 'g_ruby'),
    seed(7.4, 6.6, 'g_ruby'),
    seed(6, 12, 'g_leaf', 90),
    seed(6.05, 15.5, 'g_leaf', 90),
    seed(6.05, 9.5, 'g_leaf', 90),
    seed(3.6, 11.4, 'g_moss'),
    seed(8.6, 10.7, 'g_moss'),
    seed(1, 15.4, 'g_brown', 0),
    seed(10, 15.4, 'g_brown', 0),
    seed(3, 14.4, 'g_brown', 0),
    seed(1.5, 13.3, 'g_leaf', 0),
    seed(9, 14.6, 'g_brown', 0),
    seed(1, 1.5, 'g_sky', 0),
    seed(4.3, 1.5, 'g_sky', 0),
    seed(8, 1.5, 'g_sky', 0),
    seed(11, 1.5, 'g_sky', 0),
    seed(1.5, 6, 'g_clear'),
    seed(10.5, 6, 'g_clear'),
    seed(1.5, 10, 'g_white'),
    seed(10.5, 10, 'g_white'),
    seed(0.8, 12.4, 'g_white'),
    seed(11.3, 11.6, 'g_white'),
    seed(4, 12.6, 'g_white'),
    seed(8.7, 12.4, 'g_white'),
    seed(4.4, 9.4, 'g_white'),
    seed(7.6, 9.2, 'g_white'),
    seed(5.37, 0.88, 'g_sky', 0),
    seed(6.87, 2.14, 'g_sky', 0),
    seed(1.13, 4.74, 'g_clear'),
    seed(11.2, 5.12, 'g_clear'),
    seed(1.75, 8.76, 'g_white'),
    seed(10.11, 8.4, 'g_white'),
    seed(3.85, 13.27, 'g_white'),
  ]
  return project('Tulip Garden (intermediate)', W, H, lines, a)
}

// ---- 3. Lantern Rose (complex) ---------------------------------------------
export function lanternRose(): Project {
  const S = 16
  const c = P(8, 8)
  const r0 = 0.9
  const r1 = 2.4
  const r2 = 4.6
  const r3 = 7
  const lines: LeadLine[] = []
  // circles split at the spoke angles so every joint is exact
  const ring = (r: number, angles: number[]) => {
    for (let i = 0; i < angles.length; i++) {
      const a0 = angles[i]
      const a1 = i + 1 < angles.length ? angles[i + 1] : angles[0] + 360
      lines.push(arc(c, r, a0, a1))
    }
  }
  const six = [0, 60, 120, 180, 240, 300].map((a) => a - 75)
  const twelve = Array.from({ length: 12 }, (_, i) => i * 30 - 90)
  const twelveOff = Array.from({ length: 12 }, (_, i) => i * 30 - 75)
  const ring1Angles = [...new Set([...six, ...twelve])].sort((a, b) => a - b)
  const ring2Angles = [...twelve, ...twelveOff].sort((a, b) => a - b)
  const cornerTies = [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5]
  const diagonals = [-130, -40, 50, 140]
  const ring3Angles = [...twelveOff, ...diagonals, 0, 90, 180, 270, ...cornerTies].map((a) => ((((a + 90) % 360) + 360) % 360) - 90)
  ring3Angles.sort((a, b) => a - b)
  ring(r0, six)
  ring(r1, ring1Angles)
  ring(r2, ring2Angles)
  ring(r3, [...new Set(ring3Angles)])
  // spokes
  for (const a of six) lines.push(line(polar(c, r0, a), polar(c, r1, a)))
  for (const a of twelve) lines.push(line(polar(c, r1, a), polar(c, r2, a)))
  for (const a of twelveOff) lines.push(line(polar(c, r2, a), polar(c, r3, a)))
  // pointed arches in the middle ring: from each spoke foot up to the offset spoke
  for (const a of twelve) {
    const apex = polar(c, r2, a + 15)
    lines.push(curve(polar(c, r1, a), polar(c, r1 + 0.8, a + 8), polar(c, r2 - 0.75, a + 9), apex))
    lines.push(curve(polar(c, r1, a + 30), polar(c, r1 + 0.8, a + 22), polar(c, r2 - 0.75, a + 21), apex))
  }
  // outer ring scallops: a curved line across each outer cell
  for (const a of twelveOff) {
    const p = polar(c, r3, a)
    const q = polar(c, r3, a + 30)
    lines.push(curve(p, polar(c, r3 - 1.1, a + 9), polar(c, r3 - 1.1, a + 21), q))
  }
  // corners and edge ties
  const corners = [P(0, 0), P(S, 0), P(S, S), P(0, S)]
  ;diagonals.forEach((a, i) => lines.push(line(polar(c, r3, a), corners[i])))
  lines.push(line(polar(c, r3, -90), P(8, 0)))
  lines.push(line(polar(c, r3, 0), P(S, 8)))
  lines.push(line(polar(c, r3, 90), P(8, S)))
  lines.push(line(polar(c, r3, 180), P(0, 8)))
  // split each corner into four so every piece fits a 4 × 6 sheet
  const toBorder = (deg: number) => {
    const d = { x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) }
    const t = Math.min(d.x > 0 ? (S - c.x) / d.x : d.x < 0 ? -c.x / d.x : Infinity, d.y > 0 ? (S - c.y) / d.y : d.y < 0 ? -c.y / d.y : Infinity)
    return P(c.x + d.x * t, c.y + d.y * t)
  }
  for (const deg of cornerTies) lines.push(line(polar(c, r3, deg), toBorder(deg)))

  const a: PieceAssignment[] = []
  const pAt = (r: number, deg: number) => polar(c, r, deg)
  a.push({ id: uid('as_'), seed: c, glassId: 'g_amber' })
  six.forEach((d, i) => a.push({ id: uid('as_'), seed: pAt((r0 + r1) / 2, d + 30), glassId: i % 2 ? 'g_ruby' : 'g_sun' }))
  twelve.forEach((d) => {
    a.push({ id: uid('as_'), seed: pAt(r1 + 1.0, d + 15), glassId: 'g_ruby' })
    a.push({ id: uid('as_'), seed: pAt(r2 - 0.3, d + 4), glassId: 'g_cobalt' })
    a.push({ id: uid('as_'), seed: pAt(r2 - 0.3, d + 26), glassId: 'g_cobalt' })
  })
  twelveOff.forEach((d, i) => {
    a.push({ id: uid('as_'), seed: pAt(r3 - 0.25, d + 15), glassId: i % 2 ? 'g_violet' : 'g_sky' })
    a.push({ id: uid('as_'), seed: pAt(r2 + 0.5, d + 15), glassId: 'g_amber' })
  })
  ;[-101, -124, -146, -169, -79, -56, -34, -11, 11, 34, 56, 79, 101, 124, 146, 169].forEach((deg, i) =>
    a.push({ id: uid('as_'), seed: polar(c, r3 + 0.6, deg), glassId: i % 2 ? 'g_cobalt' : 'g_violet' }),
  )
  return project('Lantern Rose (complex)', S, S, lines, a)
}

export type Sample = {
  make: () => Project
  level: string
  blurb: string
  /** glass the design is cut from, when it needs more than the starter library */
  glass?: () => GlassSheet[]
  /** the size and shape can be chosen first */
  resizable?: boolean
}

export const SAMPLES: Sample[] = [
  { make: sunriseWindow, level: 'Beginner', blurb: 'A rising sun over hills. Straight lines and one arc, 15 pieces.' },
  { make: tulipGarden, level: 'Intermediate', blurb: 'A tulip with leaves and a curved sky. Gentle curves, 30 pieces.' },
  { make: lanternRose, level: 'Complex', blurb: 'A rose window of rings, petals and scallops. Many curves, over 80 pieces.' },
  { make: sailboat, level: 'Beginner', blurb: 'A 9 in round suncatcher: a boat under sail. Gentle curves, 18 pieces.' },
  { make: prairieWindow, level: 'Intermediate', blurb: 'Mirrored chevrons and blocks, 12 × 18 in. All straight cuts, 43 pieces.' },
  { make: mountainLake, glass: mountainLakeGlass, resizable: true, level: 'Very large window', blurb: 'Sunset over a mountain lake, made to fit your opening: 3 to 9 ft each way, square or arched. About 155 pieces at 6 × 4 ft.' },
]
