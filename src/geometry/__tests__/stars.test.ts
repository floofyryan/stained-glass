import { describe, expect, it } from 'vitest'
import { defaultChecks, defaultLayout, defaultSeams } from '../../model/defaults'
import type { LeadLine, Pt } from '../../model/types'
import { checkPieces, checkStructure, redesigns, type Issue } from '../checks'
import { inspect, type FixContext } from '../recheck'
import { detectPieces } from '../regions'
import { starFixes } from '../relief'
import type { Symmetry } from '../shapes'
import { L } from './helpers'

const W = 16
let n = 0
const ctx = (over: Partial<FixContext> = {}): FixContext => ({
  width: W, height: W, checks: defaultChecks(), layout: defaultLayout(), seams: defaultSeams(), library: [], symmetry: null, id: () => 'n' + n++, ...over,
})
const pol = (r: number, deg: number): Pt => ({ x: 8 + r * Math.cos((deg * Math.PI) / 180), y: 8 + r * Math.sin((deg * Math.PI) / 180) })
const star = (k: number, R: number, inner = 0.382) => Array.from({ length: 2 * k }, (_, i) => pol(i % 2 ? R * inner : R, (180 * i) / k - 90))
const outline = (pts: Pt[]): LeadLine[] => pts.map((p, i) => ({ id: 'o' + i, p0: p, p1: pts[(i + 1) % pts.length] }))
/** the shape, tied to the edge above and below */
const design = (pts: Pt[]) => {
  const top = pts.reduce((a, b) => (b.y < a.y ? b : a))
  const low = pts.reduce((a, b) => (b.y > a.y ? b : a))
  return [...outline(pts), L(top.x, 0, top.x, top.y), L(low.x, low.y, low.x, W)]
}
const look = (lines: LeadLine[], c = ctx()) => {
  const ins = inspect(c, { lines, assignments: [] })
  const mid = ins.det.pieces.find((p) => Math.hypot(p.label.x - 8, p.label.y - 8) < 1)!
  const all = [...ins.issues.values()].flat()
  return { ins, mid, all, mine: ins.issues.get(mid.id)! }
}
const many = (i: Issue) => i.kind === 'corners'
const issuesOf = (pts: Pt[]) => look(design(pts)).mine.map((i) => i.kind)
const plus = [[7, 4], [9, 4], [9, 7], [12, 7], [12, 9], [9, 9], [9, 12], [7, 12], [7, 9], [4, 9], [4, 7], [7, 7]].map(([x, y]) => ({ x, y }))

describe('stars', () => {
  it('a star is to be redesigned, however small', () => {
    for (const R of [4, 2, 1, 0.6]) {
      const { mine, mid, all } = look(design(star(5, R)))
      expect(mine.filter((i) => i.kind === 'inside-corner')).toHaveLength(5)
      expect(redesigns(all).map((r) => r.pieceId)).toContain(mid.id)
    }
    expect(look(design(star(5, 0.6))).mine.find(many)!.message).toContain('too close together')
  })

  it('splits a star so that no inside corner is left, in it or round it', () => {
    const { ins, mine } = look(design(star(5, 4)))
    const fixes = starFixes(ctx(), ins, mine.find(many)!)
    expect(fixes.map((f) => f.label)).toEqual(['Split into a star'])
    for (const f of fixes) {
      const left = [...f.after.issues.values()].flat().map((i) => i.kind)
      expect(left).toEqual([])
    }
    expect(fixes[0].after.det.pieces.length).toBeGreaterThanOrEqual(10)
  })

  it('works on a plus sign', () => {
    const { ins, mine } = look(design(plus))
    const f = starFixes(ctx(), ins, mine.find(many)!)
    expect(f.length).toBeGreaterThan(0)
    expect([...f[0].after.issues.values()].flat()).toEqual([])
    expect(f[0].after.structural).toBe(ins.structural)
  })

  it('is not doubled by symmetry when the star sits on the axis', () => {
    const c = ctx({ symmetry: { mode: 'mirror-x', count: 1, mirror: false } satisfies Symmetry })
    const pts = star(5, 4)
    const { ins, mine } = look([...outline(pts), L(8, 0, 8, 4), L(pts[4].x, pts[4].y, 13, W), L(pts[6].x, pts[6].y, 3, W)], c)
    const plain = starFixes(ctx(), ins, mine.find(many)!)[0]
    expect(starFixes(c, ins, mine.find(many)!)[0]?.after.det.pieces.length).toBe(plain.after.det.pieces.length)
  })

  it('offers nothing for a star too small to split', () => {
    const { ins, mine } = look(design(star(5, 1)))
    expect(starFixes(ctx(), ins, mine.find(many)!)).toEqual([])
  })
})

describe('shapes that used to pass', () => {
  it('long thin strips, small circles and narrow wedges', () => {
    const box = (w: number, h: number) => [pt(8 - w / 2, 8 - h / 2), pt(8 + w / 2, 8 - h / 2), pt(8 + w / 2, 8 + h / 2), pt(8 - w / 2, 8 + h / 2)]
    const pt = (x: number, y: number) => ({ x, y })
    const disc = (r: number) => Array.from({ length: 40 }, (_, i) => pol(r, i * 9))
    expect(issuesOf(box(12, 0.5))).toEqual(['strip'])
    expect(issuesOf(box(6, 1))).toEqual([])
    expect(issuesOf(disc(0.42))).toEqual(['round'])
    expect(issuesOf(disc(0.6))).toEqual([])
    const wedge = (deg: number) => checkPieces({ pieces: detectPieces(W, W, outline([pt(3, 8), pol5(deg / 2), pol5(-deg / 2)])).pieces, assigned: new Map(), library: [], settings: defaultChecks(), layout: defaultLayout() })
    const pol5 = (deg: number) => pt(3 + 8 * Math.cos((deg * Math.PI) / 180), 8 + 8 * Math.sin((deg * Math.PI) / 180))
    expect(wedge(24).some((i) => i.kind === 'sharp')).toBe(true)
    expect(wedge(32).some((i) => i.kind === 'sharp')).toBe(false)
  })

  it('too many lines meeting in one spot', () => {
    const wheel = (k: number, off = 0) => Array.from({ length: k }, (_, i) => ({ id: 'w' + i, p0: pol(off, (360 * i) / k), p1: pol(6, (360 * i) / k) }))
    const crowded = (lines: LeadLine[]) => checkStructure(W, W, lines, detectPieces(W, W, lines).graph, defaultChecks()).filter((i) => i.kind === 'crowded')
    const rim = (k: number) => outline(Array.from({ length: k }, (_, i) => pol(6, (360 * i) / k)))
    expect(crowded([...wheel(9), ...rim(9)])).toHaveLength(1)
    expect(crowded([...wheel(6), ...rim(6)])).toHaveLength(0)
  })
})
