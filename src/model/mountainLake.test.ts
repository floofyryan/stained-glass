import { describe, expect, it } from 'vitest'
import { checkPieces, checkStructure, fitsOnSheet, inscribedWidth } from '../geometry/checks'
import { planLayout, type NestPiece } from '../geometry/nesting'
import { nearestOnEdge, panelOf } from '../geometry/outline'
import { assignmentsByPiece, detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { starterLibrary } from './defaults'
import { archTop, composeWindow, mountainLakeAt, windowError, WINDOW_RANGE, type WindowSize } from './mountainLake'
import type { GlassSheet, Project } from './types'
import { bigSheets, glassFor, stockGlass } from './windowGlass'

/** The app's own checks, run on a project as the Check step does. */
function inspect(p: Project, library: GlassSheet[]) {
  const panel = panelOf(p.width, p.height, p.shape)
  const opts = panel.rect ? {} : { outline: panel.lines }
  const r = detectPieces(p.width, p.height, p.lines, opts)
  const [blank] = detectPieces(p.width, p.height, [], opts).pieces
  const assigned = assignmentsByPiece(r.pieces, p.assignments)
  const cutting = cuttingPieces(r.pieces, p.seams)
  const issues = [
    ...checkPieces({ pieces: r.pieces, cutting, assigned, library, settings: p.checks, layout: p.layout }),
    ...checkStructure(p.width, p.height, p.lines, r.graph, p.checks, panel.rect ? undefined : (q) => nearestOnEdge(panel, q).d < 0.02),
  ]
  return { ...r, blank, assigned, cutting, issues: issues.map((i) => `${i.number}:${i.kind}`) }
}

const rect = (width: number, height: number): WindowSize => ({ width, height })
const arch = (width: number, height: number, rise?: number): WindowSize => ({ width, height, shape: archTop(width, height, rise) })
const name = (s: WindowSize) => `${s.width} × ${s.height}${s.shape ? ` arched ${s.shape.rise}` : ''}`

// wide, square, upright and arched; most are in between the sizes tuned ahead of time
const SIZES = [rect(72, 48), rect(66.5, 43), rect(100, 50), rect(55, 55), rect(41, 77), rect(90, 80), arch(48, 72), arch(70, 52, 20), arch(43, 64)]

describe('Mountain Lake at any size', () => {
  for (const size of SIZES)
    it(`${name(size)}: closed, every piece has glass that fits, and it's honest about the rest`, () => {
      const w = mountainLakeAt(size)
      const p = w.project
      const glass = glassFor(w)
      const r = inspect(p, glass)
      expect([p.width, p.height, p.shape]).toEqual([size.width, size.height, size.shape])
      expect(r.gaps).toHaveLength(0)
      expect(r.dangling).toHaveLength(0)
      expect(r.pieces.reduce((t, x) => t + x.area, 0)).toBeCloseTo(r.blank.area, 3)
      expect(r.pieces.filter((x) => !r.assigned.get(x.id)?.glassId).map((x) => x.number)).toEqual([])
      // whatever else, nothing is too big for a 12 in sheet
      const margin = p.layout.edgeTrim + p.layout.cuttingRoom / 2
      for (const c of r.cutting) expect(fitsOnSheet(c.outline, { width: 12, height: 12, grain: 'none' }, margin, undefined)).not.toBeNull()
      expect(w.problems).toBe(r.issues.length)
      expect(r.issues).toEqual([])
      if (w.score === 0) {
        expect(Math.min(...r.pieces.map((x) => x.area))).toBeGreaterThan(4.5)
        expect(Math.min(...r.pieces.map((x) => inscribedWidth(x.outer).width))).toBeGreaterThan(0.95)
      }
      // about one piece to every 15 to 40 sq in, whatever the size
      expect(r.blank.area / r.pieces.length).toBeGreaterThan(14)
      expect(r.blank.area / r.pieces.length).toBeLessThan(40)
    })

  it('72 × 48 has nothing under 5 sq in or 1 in wide', () => {
    const { pieces } = inspect(mountainLakeAt(rect(72, 48)).project, bigSheets())
    expect(Math.min(...pieces.map((x) => x.area))).toBeGreaterThan(5)
    expect(Math.min(...pieces.map((x) => inscribedWidth(x.outer).width))).toBeGreaterThan(1)
  })

  it('draws a size the same way every time', () => {
    const run = () => {
      const steps = composeWindow(rect(66.5, 43))
      let s = steps.next()
      while (!s.done) s = steps.next()
      return s.value.project.lines.map(({ p0, p1 }) => [p0, p1])
    }
    expect(run()).toEqual(run())
  })

  it('says how many places need attention when it stops too soon', () => {
    // no nudges, and no tries at mending it
    const s = composeWindow(rect(60, 36), new Array(10).fill(0), 1).next()
    if (!s.done) throw new Error('should have stopped')
    expect(s.value.score).toBeGreaterThan(0)
    expect(s.value.problems).toBe(inspect(s.value.project, bigSheets()).issues.length)
  })

  it('keeps to its range of sizes', () => {
    const { min, max } = WINDOW_RANGE
    expect(windowError(rect(min, max))).toBeNull()
    for (const s of [rect(min - 1, 48), rect(72, max + 1), rect(NaN, 48), { width: 72, height: 48, shape: { kind: 'oval' as const } }]) {
      expect(windowError(s)).toBeTruthy()
      expect(() => composeWindow(s).next()).toThrow(RangeError)
    }
    // an arch is kept to what the window has room for
    expect(archTop(100, 40).rise).toBe(20)
    expect(archTop(48, 72).rise).toBe(24)
    expect(archTop(48, 72, 1).rise).toBe(6)
  })
})

describe('glass for a window', () => {
  it('follows the size, and is enough to cut it all', () => {
    const total = (s: WindowSize) => glassFor(mountainLakeAt(s)).reduce((t, g) => t + g.quantity, 0)
    expect(total(rect(100, 50))).toBeGreaterThan(total(rect(72, 48)))
    expect(total(rect(72, 48))).toBeGreaterThan(total(arch(43, 64)))
    const w = mountainLakeAt(rect(72, 48))
    const r = inspect(w.project, bigSheets())
    const groups = new Map<string, NestPiece[]>()
    r.pieces.forEach((x, i) => {
      const id = r.assigned.get(x.id)!.glassId!
      // the snow, the brown and the lake: laying out every colour takes seconds
      if (['g12_snow', 'g12_bark', 'g12_teal'].includes(id)) groups.set(id, [...(groups.get(id) ?? []), { pieceId: x.id, number: x.number, outline: r.cutting[i].outline }])
    })
    for (const plan of planLayout(groups, glassFor(w), w.project.layout)) expect(plan.extraSheets).toBe(0)
  })

  const project = (ids: string[]) => ({ assignments: ids.map((glassId, i) => ({ id: `a${i}`, seed: { x: i, y: 0 }, glassId })) }) as unknown as Project
  const sheet = (id: string, patch: Partial<GlassSheet> = {}): GlassSheet => ({ ...bigSheets()[0], id, ...patch })

  it('adds what a new library lacks, and nothing twice', () => {
    const want = [sheet('g12_sun', { quantity: 4 }), sheet('g12_pine', { quantity: 6 })]
    const first = stockGlass(project(['g12_sun']), want, starterLibrary())
    expect(first.add).toEqual(want)
    expect(stockGlass(project(['g12_sun']), want, [...starterLibrary(), ...first.add]).add).toEqual([])
  })

  it("tops up glass that's short beside it, leaving the user's own entry alone", () => {
    const mine = sheet('g12_sun', { name: 'My yellow', quantity: 1 })
    const p = project(['g12_sun'])
    const { project: q, add } = stockGlass(p, [sheet('g12_sun', { quantity: 4 })], [mine])
    expect(q).toBe(p)
    expect(add).toMatchObject([{ id: 'g12_sun_2', parentId: 'g12_sun', quantity: 3 }])
    expect(mine.quantity).toBe(1)
    // a bigger window later adds only the difference, under a new name
    expect(stockGlass(p, [sheet('g12_sun', { quantity: 9 })], [mine, ...add]).add).toMatchObject([{ id: 'g12_sun_3', quantity: 5 }])
  })

  it('uses a new entry when the one there no longer suits', () => {
    const small = sheet('g12_sun', { width: 6, height: 6, quantity: 20 })
    const want = [sheet('g12_sun', { quantity: 4 })]
    const { project: q, add } = stockGlass(project(['g12_sun', 'g12_pine']), want, [small])
    expect(add).toMatchObject([{ id: 'g12_sun_2', width: 12, quantity: 4 }])
    expect(add[0].parentId).toBeUndefined()
    expect(q.assignments.map((a) => a.glassId)).toEqual(['g12_sun_2', 'g12_pine'])
    // and the same one next time
    const later = stockGlass(project(['g12_sun']), want, [small, ...add])
    expect(later.add).toEqual([])
    expect(later.project.assignments[0].glassId).toBe('g12_sun_2')
  })
})
