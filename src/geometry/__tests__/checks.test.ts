import { describe, expect, it } from 'vitest'
import { defaultChecks, defaultLayout, defaultSeams } from '../../model/defaults'
import type { GlassSheet, LeadLine, PieceAssignment } from '../../model/types'
import { checkPieces, findBends, findNecks, redesigns, REDESIGN, findPockets, fitsOnSheet, type Issue } from '../checks'
import { SAMPLES } from '../../model/samples'
import { panelOf } from '../outline'
import { detectPieces } from '../regions'
import { cuttingPieces } from '../seams'
import { circle, L } from './helpers'

const sheet = (over: Partial<GlassSheet> = {}): GlassSheet => ({
  id: 'g1', name: 'Test', color: '#888', type: 'cathedral', width: 4, height: 6, quantity: 2, grain: 'none', ...over,
})

function run(W: number, H: number, lines: LeadLine[], library = [sheet({ width: 24, height: 24 })], assignments: PieceAssignment[] = [], grain?: number) {
  const r = detectPieces(W, H, lines)
  const cutting = cuttingPieces(r.pieces, defaultSeams())
  const assigned = new Map<string, PieceAssignment>()
  for (const a of assignments) for (const p of r.pieces) if (Math.abs(p.label.x - a.seed.x) < 50) assigned.set(p.id, a)
  const issues = checkPieces({ pieces: r.pieces, cutting, assigned, library, settings: defaultChecks(), layout: defaultLayout(), grainOf: () => grain })
  return { r, issues }
}

const kinds = (issues: Issue[]) => issues.map((i) => i.kind).sort()

/** Apply every suggested split of one kind and re-run. */
function applySplits(_W: number, _H: number, lines: LeadLine[], issues: Issue[], kind: Issue["kind"]) {
  const extra = issues.filter((i) => i.kind === kind && i.split).map((i, k) => ({ id: 'sp' + k, p0: i.split![0], p1: i.split![1] }))
  return [...lines, ...extra]
}

describe('cuttability checks', () => {
  it('a plain grid of comfortable pieces has no issues', () => {
    const { issues } = run(6, 6, [L(3, 0, 3, 6), L(0, 3, 6, 3)])
    expect(issues).toEqual([])
  })

  it('flags tiny pieces', () => {
    const { issues, r } = run(6, 6, [L(0.5, 0, 0.5, 0.5), L(0, 0.5, 0.5, 0.5)])
    expect(r.pieces).toHaveLength(2)
    expect(kinds(issues)).toContain('tiny')
  })

  it('flags narrow strips', () => {
    const { issues } = run(6, 6, [L(0, 3, 6, 3), L(0, 3.25, 6, 3.25)])
    const strip = issues.filter((i) => i.kind === 'narrow')
    expect(strip).toHaveLength(1)
  })

  it('finds the neck of an hourglass and suggests a split across it', () => {
    // hourglass piece: two triangles meeting with a 0.2 in waist
    const outer = [
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2.1, y: 3 }, { x: 4, y: 6 }, { x: 0, y: 6 }, { x: 1.9, y: 3 },
    ]
    const necks = findNecks(outer, [], 0.375)
    expect(necks.length).toBeGreaterThanOrEqual(1)
    expect(necks[0].width).toBeCloseTo(0.2, 1)
    expect((necks[0].a.y + necks[0].b.y) / 2).toBeCloseTo(3, 1)
  })

  it('a dumbbell drawn in a panel gets a thin-point issue, and the split fixes it', () => {
    const W = 8
    const H = 6
    // a dumbbell-shaped piece in the middle of the panel
    const lines = [L(1, 1, 3.5, 1), L(3.5, 1, 3.5, 2.9), L(3.5, 2.9, 4.5, 2.9), L(4.5, 2.9, 4.5, 1), L(4.5, 1, 7, 1),
      L(7, 1, 7, 5), L(7, 5, 4.5, 5), L(4.5, 5, 4.5, 3.15), L(4.5, 3.15, 3.5, 3.15), L(3.5, 3.15, 3.5, 5), L(3.5, 5, 1, 5), L(1, 5, 1, 1),
      L(0, 3, 1, 3), L(7, 3, 8, 3), L(4, 0, 4, 1)]
    const { issues } = run(W, H, lines)
    const thin = issues.filter((i) => i.kind === 'thin')
    expect(thin.length).toBeGreaterThanOrEqual(1)
    const fixed = applySplits(W, H, lines, issues, 'thin')
    const again = run(W, H, fixed)
    expect(again.issues.filter((i) => i.kind === 'thin')).toHaveLength(0)
    expect(again.r.pieces.length).toBeGreaterThan(run(W, H, lines).r.pieces.length)
  })

  it('finds deep pockets (U shapes) but not shallow ones', () => {
    const U = [
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 },
    ]
    const p = findPockets(U)
    expect(p).toHaveLength(1)
    expect(p[0].depth).toBeCloseTo(3, 9)
    expect(p[0].mouth).toBeCloseTo(1, 9)
    const shallow = [
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1.5, y: 0.2 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 },
    ]
    expect(findPockets(shallow)[0].depth).toBeCloseTo(0.2, 9)
  })

  it('a deep inside curve gets flagged, and the split removes it', () => {
    const W = 10
    const H = 10
    // a deep arch-shaped notch rising from the bottom edge
    const lines: LeadLine[] = [{ id: 'arch', p0: { x: 4, y: 10 }, c1: { x: 4, y: 3 }, c2: { x: 6, y: 3 }, p1: { x: 6, y: 10 } }, L(0, 4, 10, 4)]
    const { issues } = run(W, H, lines)
    const deep = issues.filter((i) => i.kind === 'inside-curve')
    expect(deep.length).toBeGreaterThanOrEqual(1)
    expect(deep[0].split).toBeDefined()
    const again = run(W, H, applySplits(W, H, lines, issues, 'inside-curve'))
    expect(again.issues.filter((i) => i.kind === 'inside-curve')).toHaveLength(0)
  })

  it('flags an L-shaped piece for its inside corner', () => {
    const { issues } = run(6, 6, [L(3, 0, 3, 3), L(3, 3, 6, 3)], [sheet({ width: 24, height: 24 })])
    expect(kinds(issues)).toContain('inside-corner')
    const corner = issues.find((i) => i.kind === 'inside-corner')!
    expect(corner.at.x).toBeCloseTo(3, 6)
    expect(corner.at.y).toBeCloseTo(3, 6)
    expect(corner.split).toBeDefined()
  })

  it('flags sharp points', () => {
    const { issues } = run(10, 4, [L(0, 0, 10, 1)])
    expect(kinds(issues)).toContain('sharp')
  })

  it('flags islands and offers a bridge to the outside', () => {
    const lines = circle(5, 5, 1.5)
    const { issues } = run(10, 10, lines)
    const island = issues.find((i) => i.kind === 'island')!
    expect(island).toBeDefined()
    const fixed = [...lines, { id: 'b', p0: island.split![0], p1: island.split![1] }]
    const again = detectPieces(10, 10, fixed)
    expect(again.pieces.every((p) => p.holes.length === 0)).toBe(true)
  })

  it('too-big: splits repeatedly until every piece fits a 4 × 6 sheet', () => {
    let lines: LeadLine[] = []
    const lib = [sheet()]
    for (let round = 0; round < 8; round++) {
      const { issues } = run(10, 12, lines, lib)
      const big = issues.filter((i) => i.kind === 'too-big')
      if (!big.length) break
      expect(big.every((b) => b.split)).toBe(true)
      lines = applySplits(10, 12, lines, issues, 'too-big')
    }
    const { issues, r } = run(10, 12, lines, lib)
    expect(issues.filter((i) => i.kind === 'too-big')).toHaveLength(0)
    expect(r.pieces.length).toBeGreaterThanOrEqual(5)
  })

  it('respects grain when deciding whether a piece fits', () => {
    // 5.5 wide × 3.5 tall rectangle; sheet 4 × 6 with grain running along the 6 in height
    const rect = [{ x: 0, y: 0 }, { x: 5.5, y: 0 }, { x: 5.5, y: 3.5 }, { x: 0, y: 3.5 }]
    const g = sheet({ grain: 'vertical' })
    expect(fitsOnSheet(rect, g, 0.1, 0)).not.toBeNull() // horizontal grain in panel → turn 90°
    expect(fitsOnSheet(rect, g, 0.1, 90)).toBeNull() // vertical grain in panel → can't turn
    expect(fitsOnSheet(rect, sheet(), 0.1, undefined)).not.toBeNull()
    // a 5 × 5 square never fits on 4 × 6
    const sq = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }]
    expect(fitsOnSheet(sq, sheet(), 0, undefined)).toBeNull()
    // a long diagonal sliver fits once rotated
    const diag = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 4.5, y: 4 }, { x: 4, y: 4 }]
    expect(fitsOnSheet(diag, sheet(), 0.05, undefined)).not.toBeNull()
  })
})

describe('shapes to redesign', () => {
  type P = { x: number; y: number }
  const at = (r: number, deg: number): P => ({ x: 6 + r * Math.cos((deg * Math.PI) / 180), y: 6 + r * Math.sin((deg * Math.PI) / 180) })
  const arc = (r: number, from: number, to: number) => Array.from({ length: 61 }, (_, i) => at(r, from + ((to - from) * i) / 60))
  /** a band 1.2 in wide bent round a circle */
  const hook = (deg: number) => [...arc(3.2, 0, deg), ...arc(2, deg, 0)]
  const outline = (pts: P[]): LeadLine[] => pts.map((p, i) => ({ id: 'o' + i, p0: p, p1: pts[(i + 1) % pts.length] }))
  // tied to the edge, so the background isn't one piece with a hole
  const ties = [L(9.2, 6, 12, 6), L(6, 0, 6, 2.8)]

  it('measures how far an outline curls', () => {
    expect(findBends(hook(300), 150).bends[0].turn).toBeGreaterThan(280)
    expect(findBends(hook(120), 150).bends).toEqual([])
    // either way round
    expect(findBends(hook(300).reverse(), 150).bends[0].turn).toBeGreaterThan(280)
  })

  it('a hook is flagged as a curl, and must be redesigned once it nearly closes', () => {
    const { issues } = run(12, 12, [...outline(hook(300)), ...ties])
    const curl = issues.filter((i) => i.kind === 'curl')
    expect(curl.some((i) => i.severity === 'error')).toBe(true)
    const list = redesigns(issues)
    expect(list[0].must).toBe(true)
    expect(list.map((r) => r.number)).toContain(curl[0].number)
  })

  it('the suggested splits get rid of a curl', () => {
    let lines = [...outline(hook(300)), ...ties]
    for (let k = 0; k < 4; k++) lines = applySplits(12, 12, lines, run(12, 12, lines).issues, 'curl').map((l, i) => ({ ...l, id: 'l' + i }))
    expect(run(12, 12, lines).issues.filter((i) => i.kind === 'curl')).toEqual([])
  })

  it('a gentle arc is left alone', () => {
    expect(issuesOf(hook(70)).filter((i) => i.kind === 'curl' || i.kind === 'complex')).toEqual([])
  })
  const issuesOf = (pts: P[]) => run(12, 12, [...outline(pts), L(9.2, 6, 12, 6), L(0, 12, at(3.2, 70).x, at(3.2, 70).y)]).issues

  it('a waist between wide parts is flagged though it is wider than the minimum', () => {
    const pts: P[] = Array.from({ length: 120 }, (_, i) => {
      const t = (i / 120) * 2 * Math.PI
      const y = 6 - 5 * Math.cos(t)
      const w = 0.45 + 2.2 * Math.sin((Math.abs(y - 6) / 5) * Math.PI) ** 2
      return { x: 6 + Math.sign(Math.sin(t) || 1) * (Math.abs(y - 6) > 4.99 ? 0.05 : w), y }
    })
    const waist = issuesFor(pts).filter((i) => i.kind === 'waist')
    const middle = waist.find((i) => Math.hypot(i.at.x - 6, i.at.y - 6) < 0.6)
    expect(middle?.split).toBeDefined()
  })
  const issuesFor = (pts: P[]) => run(12, 12, [...outline(pts), L(0, 6, 5.55, 6), L(6.45, 6, 12, 6)]).issues

  it('holes are to be redesigned; a plain design has nothing to redesign', () => {
    const r = redesigns(run(10, 10, circle(5, 5, 1.5)).issues)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ must: true, kinds: ['island'] })
    expect(REDESIGN.island).toBeTruthy()
    expect(redesigns(run(6, 6, [L(3, 0, 3, 6)]).issues)).toEqual([])
  })

  it('none of the samples needs a redesign', () => {
    for (const s of SAMPLES) {
      const p = s.make()
      const panel = panelOf(p.width, p.height, p.shape)
      const { pieces } = detectPieces(p.width, p.height, p.lines, panel.rect ? {} : { outline: panel.lines })
      expect(redesigns(checkPieces({ pieces, assigned: new Map(), library: [], settings: p.checks, layout: p.layout })), p.name).toEqual([])
    }
  })
})
