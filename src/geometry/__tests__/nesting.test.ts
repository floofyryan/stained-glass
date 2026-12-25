import { describe, expect, it } from 'vitest'
import { defaultLayout, defaultSeams, starterLibrary } from '../../model/defaults'
import { grainAngleOf } from '../../model/glass'
import type { GlassSheet, Pt } from '../../model/types'
import { SAMPLES } from '../../model/samples'
import { nest, orientations, planLayout, sheetInstances, type NestPiece, type NestResult, type SheetInstance } from '../nesting'
import { area, bbox, polyPolyDistance, polygonsOverlap, type Poly } from '../polygon'
import { assignmentsByPiece, detectPieces } from '../regions'
import { cuttingPieces } from '../seams'
import { rotate } from '../vec'
import { rng } from './helpers'

const opts = { ...defaultLayout() } // cutting room 1/8, edge trim 1/16
const sheet = (n: number, over: Partial<SheetInstance> = {}): SheetInstance[] =>
  Array.from({ length: n }, (_, i) => ({ key: 's' + i, glassId: 'g', family: 'g', index: i, width: 4, height: 6, grain: 'none', isScrap: false, ...over, ...(over.key ? { key: over.key + i } : {}) }))
const square = (s: number, x = 0, y = 0): Poly => [
  { x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s },
]
const piece = (i: number, outline: Poly, grainAngle?: number): NestPiece => ({ pieceId: 'p' + i, number: i, outline, grainAngle })

/** Every guarantee the layout makes, checked with exact polygon geometry. */
function validate(res: NestResult, pieces: NestPiece[], o = opts) {
  const byId = new Map(pieces.map((p) => [p.pieceId, p]))
  const seen = new Set<string>()
  for (const lay of res.sheets) {
    const s = lay.sheet
    for (const pl of lay.placements) {
      expect(seen.has(pl.pieceId)).toBe(false)
      seen.add(pl.pieceId)
      // inside the sheet, clear of the trim band plus half the cutting room
      const bb = bbox(pl.polygon)
      const m = o.edgeTrim + o.cuttingRoom / 2 - 1e-9
      expect(bb.minX).toBeGreaterThanOrEqual(m)
      expect(bb.minY).toBeGreaterThanOrEqual(m)
      expect(bb.maxX).toBeLessThanOrEqual(s.width - m)
      expect(bb.maxY).toBeLessThanOrEqual(s.height - m)
      // congruent to the original outline rotated by the stated angle (pure rotation + translation, no mirroring)
      const orig = byId.get(pl.pieceId)!.outline
      const rot = orig.map((p) => rotate(p, (pl.angle * Math.PI) / 180))
      const dx = pl.polygon[0].x - rot[0].x
      const dy = pl.polygon[0].y - rot[0].y
      pl.polygon.forEach((p, k) => {
        expect(p.x).toBeCloseTo(rot[k].x + dx, 9)
        expect(p.y).toBeCloseTo(rot[k].y + dy, 9)
      })
    }
    // pairwise clearance ≥ cutting room
    for (let i = 0; i < lay.placements.length; i++)
      for (let j = i + 1; j < lay.placements.length; j++) {
        const a = lay.placements[i].polygon
        const b = lay.placements[j].polygon
        expect(polygonsOverlap(a, b)).toBe(false)
        expect(polyPolyDistance(a, b)).toBeGreaterThanOrEqual(o.cuttingRoom - 1e-9)
      }
    // scraps are inside the sheet and clear of every piece
    for (const sc of lay.scraps) {
      expect(sc.x).toBeGreaterThanOrEqual(-1e-9)
      expect(sc.y).toBeGreaterThanOrEqual(-1e-9)
      expect(sc.x + sc.w).toBeLessThanOrEqual(s.width + 1e-9)
      expect(sc.y + sc.h).toBeLessThanOrEqual(s.height + 1e-9)
      expect(Math.min(sc.w, sc.h)).toBeGreaterThanOrEqual(o.minScrap - 1e-9)
      const rect = square(1).map((p) => ({ x: sc.x + p.x * sc.w, y: sc.y + p.y * sc.h }))
      for (const pl of lay.placements) {
        expect(polygonsOverlap(rect, pl.polygon)).toBe(false)
        expect(polyPolyDistance(rect, pl.polygon)).toBeGreaterThanOrEqual(o.cuttingRoom / 2 - 1e-9)
      }
    }
  }
  // every piece is accounted for exactly once
  for (const p of res.unplaced) expect(seen.has(p.pieceId)).toBe(false)
  expect(seen.size + res.unplaced.length + res.oversize.length).toBe(pieces.length)
}

describe('nesting', () => {
  it('packs 1 in squares densely on a 4 × 6 sheet', () => {
    const pieces = Array.from({ length: 15 }, (_, i) => piece(i, square(1)))
    const res = nest(pieces, sheet(1), opts)
    validate(res, pieces)
    // usable 3 7/8 × 5 7/8 with 1/8 between → 3 × 5 = 15 squares
    expect(res.unplaced).toHaveLength(0)
    expect(res.sheets).toHaveLength(1)
  })

  it('opens a second sheet only when the first is full', () => {
    const pieces = Array.from({ length: 20 }, (_, i) => piece(i, square(1)))
    const res = nest(pieces, sheet(3), opts)
    validate(res, pieces)
    expect(res.sheets).toHaveLength(2)
    expect(res.sheets[0].placements).toHaveLength(15)
  })

  it('reports leftovers when glass runs out, and pieces that can never fit', () => {
    const pieces = [...Array.from({ length: 20 }, (_, i) => piece(i, square(1))), piece(99, square(5))]
    const res = nest(pieces, sheet(1), opts)
    validate(res, pieces)
    expect(res.unplaced).toHaveLength(5)
    expect(res.oversize.map((p) => p.number)).toEqual([99])
  })

  it('rotates long pieces to fit and keeps grain-locked pieces aligned', () => {
    const long: Poly = [
      { x: 0, y: 0 }, { x: 5.5, y: 0 }, { x: 5.5, y: 1 }, { x: 0, y: 1 },
    ]
    const free = nest([piece(1, long)], sheet(1), opts)
    expect(free.unplaced).toHaveLength(0)
    expect([90, 270]).toContain(Math.round(free.sheets[0].placements[0].angle))
    // grain runs across the sheet width: a piece whose grain runs along its length cannot turn
    const across = nest([piece(1, long, 0)], sheet(1, { grain: 'horizontal' }), opts)
    expect(across.oversize).toHaveLength(1)
    const along = nest([piece(1, long, 0)], sheet(1, { grain: 'vertical' }), opts)
    expect(along.unplaced).toHaveLength(0)
    expect([90, 270]).toContain(Math.round(along.sheets[0].placements[0].angle))
  })

  it('grain: every placement turns the piece grain onto the sheet grain', () => {
    const rand = rng(11)
    const pieces = Array.from({ length: 12 }, (_, i) => {
      const w = 0.6 + rand() * 1.4
      const h = 0.6 + rand() * 1.4
      return piece(i, [{ x: 0, y: 0 }, { x: w, y: 0.2 }, { x: w, y: h }, { x: 0.1, y: h }], Math.round(rand() * 180))
    })
    const res = nest(pieces, sheet(4, { grain: 'vertical' }), opts)
    validate(res, pieces)
    for (const lay of res.sheets)
      for (const pl of lay.placements) {
        const g = pieces.find((p) => p.pieceId === pl.pieceId)!.grainAngle!
        const turned = (((g + pl.angle) % 180) + 180) % 180
        expect(Math.min(Math.abs(turned - 90), 180 - Math.abs(turned - 90))).toBeLessThan(1e-6)
      }
  })

  it('property: random irregular pieces never overlap or crowd each other', () => {
    const rand = rng(5)
    for (let trial = 0; trial < 12; trial++) {
      const pieces: NestPiece[] = []
      const n = 6 + Math.floor(rand() * 14)
      for (let i = 0; i < n; i++) {
        const k = 5 + Math.floor(rand() * 7)
        const R = 0.4 + rand() * 1.1
        const pts: Pt[] = []
        for (let j = 0; j < k; j++) {
          const a = (j / k) * Math.PI * 2
          const rr = R * (0.45 + rand() * 0.55)
          pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr })
        }
        pieces.push(piece(i, pts, rand() < 0.5 ? undefined : rand() * 180))
      }
      const room = [1 / 16, 1 / 8, 3 / 16][trial % 3]
      const o = { ...opts, cuttingRoom: room, edgeTrim: trial % 2 ? 0 : 1 / 8 }
      const res = nest(pieces, sheet(6, { grain: trial % 2 ? 'none' : 'horizontal' }), o)
      validate(res, pieces, o)
      expect(res.unplaced.length + res.oversize.length).toBe(0)
    }
  })

  it('scraps: a mostly empty sheet yields a large reusable offcut', () => {
    const pieces = [piece(1, square(1.5))]
    const res = nest(pieces, sheet(1), { ...opts, minScrap: 1 })
    validate(res, pieces, { ...opts, minScrap: 1 })
    const big = res.sheets[0].scraps[0]
    expect(big.w * big.h).toBeGreaterThan(4 * 6 * 0.6)
  })

  it('planLayout counts how many more sheets are needed', () => {
    const lib: GlassSheet[] = [{ id: 'g', name: 'G', color: '#000', type: 'cathedral', width: 4, height: 6, quantity: 1, grain: 'none' }]
    const pieces = Array.from({ length: 40 }, (_, i) => piece(i, square(1)))
    const [plan] = planLayout(new Map([['g', pieces]]), lib, opts)
    expect(plan.result.unplaced).toHaveLength(25)
    expect(plan.extraSheets).toBe(2) // 15 per sheet → 3 sheets in total
  })

  it('scrap entries of a glass are used before full sheets', () => {
    const lib: GlassSheet[] = [
      { id: 'g', name: 'G', color: '#000', type: 'cathedral', width: 4, height: 6, quantity: 2, grain: 'none' },
      { id: 'sc', name: 'G scrap', color: '#000', type: 'cathedral', width: 2.5, height: 2.5, quantity: 1, grain: 'none', isScrap: true, parentId: 'g' },
    ]
    const sheets = sheetInstances(lib)
    expect(sheets.every((s) => s.family === 'g')).toBe(true)
    const res = nest([piece(1, square(1.5))], sheets, opts)
    expect(res.sheets[0].sheet.glassId).toBe('sc')
  })

  it('orientations: grain gives two, free rotation gives up to eight', () => {
    const p = piece(1, square(1), 30)
    expect(orientations(p, { grain: 'vertical' }, true)).toEqual([60, 240])
    expect(orientations({ ...p, grainAngle: undefined }, { grain: 'none' }, true).length).toBeGreaterThanOrEqual(4)
    expect(orientations({ ...p, grainAngle: undefined }, { grain: 'none' }, false)).toEqual([0])
  })

  it('lays out a real sample (Lantern Rose) within the guarantees', () => {
    const p = SAMPLES[2].make()
    const lib = starterLibrary().map((g) => ({ ...g, quantity: 8 }))
    const r = detectPieces(p.width, p.height, p.lines)
    const cut = cuttingPieces(r.pieces, defaultSeams())
    const assigned = assignmentsByPiece(r.pieces, p.assignments)
    const groups = new Map<string, NestPiece[]>()
    r.pieces.forEach((pc, i) => {
      const a = assigned.get(pc.id)!
      const g = lib.find((x) => x.id === a.glassId)!
      const list = groups.get(g.id) ?? []
      list.push({ pieceId: pc.id, number: pc.number, outline: cut[i].outline, grainAngle: g.grain === 'none' ? undefined : grainAngleOf(a, g) })
      groups.set(g.id, list)
    })
    const t = performance.now()
    const plans = planLayout(groups, lib, opts)
    const ms = performance.now() - t
    for (const plan of plans) validate(plan.result, groups.get(plan.family)!)
    expect(plans.reduce((s, pl) => s + pl.result.unplaced.length + pl.result.oversize.length, 0)).toBe(0)
    expect(ms).toBeLessThan(5000)
    // sanity: placed glass area equals cut area
    const placed = plans.flatMap((pl) => pl.result.sheets.flatMap((s) => s.placements)).reduce((s, pl) => s + area(pl.polygon), 0)
    expect(placed).toBeCloseTo(cut.reduce((s, c) => s + area(c.outline), 0), 6)
    console.log('rose layout ms', ms.toFixed(0))
  })
})
