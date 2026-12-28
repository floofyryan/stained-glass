import { describe, expect, it } from 'vitest'
import { defaultChecks, defaultLayout, defaultSeams, starterLibrary } from '../../model/defaults'
import { SAMPLES } from '../../model/samples'
import type { GlassSheet, LeadLine, PieceAssignment, Project } from '../../model/types'
import type { IssueKind } from '../checks'
import { suggestedLimits } from '../limits'
import { buildObject, defaultParams } from '../object3d'
import { panelOf } from '../outline'
import { ensureOrientation, rayCast } from '../polygon'
import { inspect, type Design, type FixContext, type Inspection } from '../recheck'
import { pieceAt } from '../regions'
import { needsRelief, reliefFix, relieveAll } from '../relief'
import { symmetricCopies, type Symmetry } from '../shapes'
import { finish, fixAllSlivers, isSliver, nudgeLine, sliverFixes } from '../slivers'
import { add, dist, lerp, norm, scale, segmentDistance, sub } from '../vec'
import { circle, L, rng } from './helpers'

let n = 0
const id = () => `x${n++}`
const big: GlassSheet = { id: 'red', name: 'Red', color: '#c00', type: 'cathedral', width: 40, height: 40, quantity: 5, grain: 'none' }
const library = [big, { ...big, id: 'blue', name: 'Blue' }]
const ctxOf = (width: number, height: number, over: Partial<FixContext> = {}): FixContext => ({
  width, height, checks: defaultChecks(), layout: defaultLayout(), seams: defaultSeams(), library, symmetry: null, id, ...over,
})
/** Glass for every piece, by a rule on its label point. */
function glaze(ctx: FixContext, lines: LeadLine[], glass: (x: number, y: number) => string): Design {
  const ins = inspect(ctx, { lines, assignments: [] })
  return { lines, assignments: ins.det.pieces.map((p): PieceAssignment => ({ id: id(), seed: p.label, glassId: glass(p.label.x, p.label.y) })) }
}
const kinds = (ins: Inspection) => {
  const m = new Map<IssueKind, number>()
  for (const i of [...ins.issues.values()].flat()) m.set(i.kind, (m.get(i.kind) ?? 0) + 1)
  return m
}
const total = (ins: Inspection) => [...kinds(ins).values()].reduce((a, b) => a + b, 0)

/** What every fix promises, checked afresh from its lines and glass. */
function expectBetter(ctx: FixContext, before: Inspection, design: Design) {
  const after = inspect(ctx, design)
  expect(after.det.dangling.length).toBe(before.det.dangling.length)
  expect(after.det.gaps.length).toBe(before.det.gaps.length)
  expect(after.det.looseEnds.length).toBe(before.det.looseEnds.length)
  const area = (i: Inspection) => i.det.pieces.reduce((t, p) => t + p.area, 0)
  expect(Math.abs(area(after) - area(before))).toBeLessThan(0.01)
  expect(total(after)).toBeLessThan(total(before))
  const was = kinds(before)
  for (const [k, v] of kinds(after)) expect(v).toBeLessThanOrEqual(was.get(k) ?? 0)
  expect(after.structural).toBeLessThanOrEqual(before.structural)
  if (before.det.pieces.every((p) => before.assigned.get(p.id)?.glassId)) expect(after.det.pieces.filter((p) => !after.assigned.get(p.id)?.glassId)).toHaveLength(0)
  expect(new Set(design.lines.map((l) => l.id)).size).toBe(design.lines.length)
  expect(new Set(design.assignments.map((a) => a.id)).size).toBe(design.assignments.length)
  return after
}

const sampleCtx = (p: Project, lib: GlassSheet[], over: Partial<FixContext> = {}) =>
  ctxOf(p.width, p.height, { shape: p.shape, checks: p.checks, layout: p.layout, seams: p.seams, library: lib, ...over })
const sample = (name: string) => {
  const s = SAMPLES.find((x) => x.make().name.startsWith(name))!
  return { p: s.make(), lib: [...starterLibrary(), ...(s.glass?.() ?? [])] }
}

describe('suggested limits', () => {
  it('small panels keep the usual limits', () => {
    for (const [w, h] of [[9, 7], [12, 16], [24, 24], [16, 36]]) expect(suggestedLimits(panelOf(w, h))).toEqual({ minArea: 0.5, minWidth: 0.375 })
  })
  it('grow with the panel', () => {
    const big = suggestedLimits(panelOf(72, 48))
    expect(big).toEqual({ minArea: 1.25, minWidth: 0.5625 })
    const huge = suggestedLimits(panelOf(120, 96))
    expect(huge.minArea).toBeGreaterThan(big.minArea)
    expect(huge.minWidth).toBeGreaterThan(big.minWidth)
  })
  it('a 3D object goes by its largest face, not its layout', () => {
    const b = buildObject({ ...defaultParams('box'), width: 12, depth: 12, height: 20 })
    expect(b.width * b.height).toBeGreaterThan(24 * 24)
    expect(suggestedLimits(panelOf(b.width, b.height, b.shape))).toEqual({ minArea: 0.5, minWidth: 0.375 })
  })
  it('Mountain Lake still has nothing to fix at the limits suggested for it', () => {
    const { p, lib } = sample('Mountain Lake')
    const limits = suggestedLimits(panelOf(p.width, p.height, p.shape))
    expect(total(inspect(sampleCtx(p, lib, { checks: { ...p.checks, ...limits } }), p))).toBe(0)
  })
})

describe('fixing slivers', () => {
  // a strip 1/4 in wide between two lines
  const strip = [L(0, 3, 8, 3), L(0, 3.25, 8, 3.25)]

  it('leaves the lead of a section break alone', () => {
    const lines = strip.map((l) => ({ ...l }))
    const d = glaze(ctxOf(8, 8), lines, () => 'red')
    const removed = (breaks?: { id: string; lines: string[] }[]) => {
      const ctx = ctxOf(8, 8, { breaks })
      const ins = inspect(ctx, d)
      const sliver = ins.det.pieces.find((p) => p.area < 3)!
      return new Set(sliverFixes(ctx, ins, sliver.id).flatMap((f) => lines.filter((l) => !f.after.design.lines.some((x) => x.id === l.id)).map((l) => l.id)))
    }
    const free = [...removed()]
    expect(free.length).toBeGreaterThan(0)
    for (const id of free) expect(removed([{ id: 'b', lines: [id] }]).has(id)).toBe(false)
  })

  it('merges into the neighbour of the same glass first, and keeps the rest', () => {
    const ctx = ctxOf(8, 8)
    const d = glaze(ctx, strip, (_x, y) => (y < 3 ? 'blue' : 'red'))
    const ins = inspect(ctx, d)
    const sliver = ins.det.pieces.find((p) => p.area < 3)!
    const fixes = sliverFixes(ctx, ins, sliver.id)
    expect(fixes[0]).toMatchObject({ kind: 'merge', safe: true, copies: 1 })
    expect(fixes[0].removed).toHaveLength(1)
    const after = expectBetter(ctx, ins, fixes[0].after.design)
    expect(after.det.pieces).toHaveLength(2)
    expect(after.assigned.get(pieceAt(after.det.pieces, { x: 4, y: 3.1 })!.id)!.glassId).toBe('red')
    expect(after.assigned.get(pieceAt(after.det.pieces, { x: 4, y: 1 })!.id)!.glassId).toBe('blue')
    // merging with the other glass is offered, but not as a safe fix
    expect(fixes.some((f) => f.kind === 'merge' && !f.safe)).toBe(true)
    // and moving a line keeps all three pieces
    const move = fixes.find((f) => f.kind === 'nudge')!
    expect(expectBetter(ctx, ins, move.after.design).det.pieces).toHaveLength(3)
    expect([...move.after.assigned.values()].map((a) => a.glassId).sort()).toEqual(['blue', 'red', 'red'])
  })

  it('takes out only the shared stretch of a line that goes on', () => {
    // the line at x = 4 runs the whole height; only the bit beside the sliver goes
    const ctx = ctxOf(8, 8)
    const lines = [...strip, L(4, 0, 4, 8), L(3.6, 3, 3.6, 3.25)]
    const d = glaze(ctx, lines, () => 'red')
    const ins = inspect(ctx, d)
    const tiny = pieceAt(ins.det.pieces, { x: 3.8, y: 3.1 })!
    for (const f of sliverFixes(ctx, ins, tiny.id)) expectBetter(ctx, ins, f.after.design)
    const r = finish(fixAllSlivers(ctx, ins))
    expect(r.left).toBe(0)
    expectBetter(ctx, ins, r.after.design)
  })

  it('never offers a fix that would leave another problem', () => {
    // a small notch in the corner of an L: merging it one way would leave an inside corner
    const ctx = ctxOf(6, 6)
    const lines = [L(3, 0, 3, 6), L(3, 0.5, 6, 0.5), L(3.6, 0, 3.6, 0.5)]
    const ins = inspect(ctx, glaze(ctx, lines, () => 'red'))
    for (const p of ins.det.pieces) for (const f of sliverFixes(ctx, ins, p.id)) expectBetter(ctx, ins, f.after.design)
  })

  it('makes the same fix at every symmetric position', () => {
    const s: Symmetry = { mode: 'mirror-xy', count: 2, mirror: false }
    const ctx = ctxOf(12, 12, { symmetry: s })
    const half = [L(0, 3, 12, 3), L(5, 0, 5, 3), L(5.6, 0, 5.6, 0.7), L(5, 0.7, 5.6, 0.7)]
    const lines = [...half, ...symmetricCopies(half, s, 12, 12, [], id, panelOf(12, 12))]
    const ins = inspect(ctx, glaze(ctx, lines, () => 'red'))
    const slivers = ins.det.pieces.filter((p) => ins.issues.get(p.id)!.some(isSliver))
    expect(slivers.length).toBeGreaterThanOrEqual(4)
    const [fix] = sliverFixes(ctx, ins, slivers[0].id)
    expect(fix.copies).toBeGreaterThan(1)
    const after = expectBetter(ctx, ins, fix.after.design)
    // still symmetric: every line has its copies
    expect(symmetricCopies(fix.after.design.lines, s, 12, 12, fix.after.design.lines, id, panelOf(12, 12))).toHaveLength(0)
    expect(after.det.pieces.length).toBeLessThan(ins.det.pieces.length)
    // off: only the one clicked
    const one = sliverFixes({ ...ctx, symmetry: null }, ins, slivers[0].id)[0]
    expect(one.copies).toBe(1)
  })

  it('nudging carries joined, resting and T-jointed lines along', () => {
    const lines = [L(0, 3, 8, 3), L(4, 0, 4, 3), L(2, 3, 2, 8)]
    const moved = nudgeLine(lines, lines[0].id, { x: 0, y: 0.5 }, 'both', panelOf(8, 8))!
    expect(moved[0].p0).toEqual({ x: 0, y: 3.5 })
    expect(moved[1].p1.y).toBeCloseTo(3.5, 9)
    expect(moved[2].p0.y).toBeCloseTo(3.5, 9)
  })

  it('works along curves and in shaped panels', () => {
    const ctx = ctxOf(10, 10, { shape: { kind: 'oval' } })
    // two rings close together make a narrow band, cut into four
    const lines = [...circle(5, 5, 2), ...circle(5, 5, 2.25), L(0, 5, 3, 5), L(7, 5, 10, 5), L(5, 0, 5, 3), L(5, 7, 5, 10)]
    const ins = inspect(ctx, glaze(ctx, lines, (x, y) => (Math.hypot(x - 5, y - 5) < 2.3 ? 'blue' : 'red')))
    expect([...ins.issues.values()].flat().filter(isSliver).length).toBeGreaterThanOrEqual(4)
    const r = finish(fixAllSlivers(ctx, ins))
    expect(r.left).toBe(0)
    const after = expectBetter(ctx, ins, r.after.design)
    expect(after.assigned.get(pieceAt(after.det.pieces, { x: 5, y: 5 })!.id)!.glassId).toBe('blue')
  })

  it('on a 3D object: works inside a face, never across a fold or by moving a joint on a seam', () => {
    const b = buildObject({ ...defaultParams('box'), width: 6, depth: 6, height: 6 })
    const ctx = ctxOf(b.width, b.height, { shape: b.shape, symmetry: { mode: 'faces', count: 1, mirror: false } })
    const f = b.shape.object!.faces[0].net
    const x = Math.min(...f.map((q) => q.x))
    const y = Math.min(...f.map((q) => q.y))
    const cut = [L(x, y + 3, x + 6, y + 3), L(x, y + 3.2, x + 6, y + 3.2)]
    const ins = inspect(ctx, glaze(ctx, cut, () => 'red'))
    const sliver = pieceAt(ins.det.pieces, { x: x + 3, y: y + 3.1 })!
    const fixes = sliverFixes(ctx, ins, sliver.id)
    expect(fixes.length).toBeGreaterThan(0)
    for (const x of fixes) expectBetter(ctx, ins, x.after.design)
    // a strip along the whole edge of a face can only go into its own face
    const edge = inspect(ctx, glaze(ctx, [L(x, y + 0.2, x + 6, y + 0.2)], () => 'red'))
    const along = pieceAt(edge.det.pieces, { x: x + 3, y: y + 0.1 })!
    for (const x of sliverFixes(ctx, edge, along.id)) expect(expectBetter(ctx, edge, x.after.design).det.pieces.length).toBeGreaterThanOrEqual(b.shape.object!.faces.length)
  })

  it('fixes slivers drawn into Mountain Lake, leaving the rest of the window alone', () => {
    const { p, lib } = sample('Mountain Lake')
    const ctx = sampleCtx(p, lib)
    const whole = inspect(ctx, p)
    // lines 1/4 in from a long straight edge of a piece, right across it
    const extra: LeadLine[] = []
    for (const piece of whole.det.pieces.filter((_, i) => i % 9 === 0)) {
      const o = ensureOrientation(piece.outer, true)
      const k = o.findIndex((q, i) => dist(q, o[(i + 1) % o.length]) > 3)
      if (k < 0) continue
      const d = norm(sub(o[(k + 1) % o.length], o[k]))
      const m = add(lerp(o[k], o[(k + 1) % o.length], 0.5), scale({ x: -d.y, y: d.x }, 0.25))
      const [x, y] = [rayCast(m, d, [o]), rayCast(m, scale(d, -1), [o])]
      if (x && y) extra.push({ id: id(), p0: x.point, p1: y.point })
    }
    expect(extra.length).toBeGreaterThan(5)
    const lines = [...p.lines, ...extra]
    const ins = inspect(ctx, { lines, assignments: whole.det.pieces.map((q) => whole.assigned.get(q.id)!) })
    const slivers = [...ins.issues.values()].flat().filter(isSliver)
    expect(slivers.length).toBeGreaterThan(5)
    const res = finish(fixAllSlivers(ctx, ins))
    expect(res.fixed).toBeGreaterThan(slivers.length * 0.6)
    expect(res.fixed + res.left).toBe(slivers.length)
    const after = inspect(ctx, res.after.design)
    expect(after.det.dangling).toHaveLength(0)
    // pieces nothing was drawn on are exactly as they were, in the same glass
    const touched = (q: { x: number; y: number }) => extra.some((l) => segmentDistance(q, l.p0, l.p1) < 12)
    for (const q of whole.det.pieces.filter((x) => !touched(x.label))) {
      const now = pieceAt(after.det.pieces, q.label)!
      expect(now.area).toBeCloseTo(q.area, 6)
      expect(after.assigned.get(now.id)).toEqual(whole.assigned.get(q.id))
    }
  }, 30000)

  for (const name of ['Sunrise', 'Tulip', 'Harbour', 'Prairie', 'Mountain Lake'])
    it(`${name}: every fix offered at much stricter limits keeps its promises`, () => {
      const { p, lib } = sample(name)
      // Mountain Lake's pieces are all over 5 sq in, so it takes a stricter limit to find any small
      const strict = name === 'Mountain Lake' ? { minArea: 8, minWidth: 1.75 } : { minArea: 3, minWidth: 0.875 }
      const ctx = sampleCtx(p, lib, { checks: { ...p.checks, ...strict } })
      const ins = inspect(ctx, p)
      const slivers = [...ins.issues.values()].flat().filter(isSliver)
      expect(slivers.length).toBeGreaterThan(0)
      let offered = 0
      for (const i of slivers.slice(0, 6)) for (const f of sliverFixes(ctx, ins, i.pieceId)) {
        offered++
        const after = expectBetter(ctx, ins, f.after.design)
        if (f.kind === 'nudge') expect(after.det.pieces.map((q) => after.assigned.get(q.id)!.glassId).sort()).toEqual(ins.det.pieces.map((q) => ins.assigned.get(q.id)!.glassId).sort())
      }
      expect(offered).toBeGreaterThan(0)
      const all = finish(fixAllSlivers(ctx, ins))
      if (all.fixed) expectBetter(ctx, ins, all.after.design)
    }, 30000)
})

describe('relief lines', () => {
  it('splits an L from its inside corner by carrying a line on', () => {
    const ctx = ctxOf(6, 6)
    const ins = inspect(ctx, glaze(ctx, [L(3, 0, 3, 3), L(3, 3, 6, 3)], () => 'red'))
    const corner = [...ins.issues.values()].flat().find(needsRelief)!
    const f = reliefFix(ctx, ins, corner)!
    const [l] = f.added
    expect(l.p0).toEqual(corner.at)
    // straight on, not the diagonal to the far corner
    expect(Math.min(Math.abs(l.p1.x - 3), Math.abs(l.p1.y - 3))).toBeLessThan(1e-6)
    const after = expectBetter(ctx, ins, f.after.design)
    expect(after.det.pieces).toHaveLength(3)
    expect(total(after)).toBe(0)
  })

  it('leaves no slivers or sharp points, whatever the corner', () => {
    const r = rng(11)
    for (let k = 0; k < 25; k++) {
      const ctx = ctxOf(8, 8)
      const x = 1 + r() * 5
      const y = 1 + r() * 5
      const ins = inspect(ctx, glaze(ctx, [L(x + r() - 0.5, 0, x, y), L(x, y, 8, y + r() - 0.5)], () => 'red'))
      const corner = [...ins.issues.values()].flat().find(needsRelief)!
      const f = reliefFix(ctx, ins, corner)!
      expect(f).toBeTruthy()
      expect(total(expectBetter(ctx, ins, f.after.design))).toBe(0)
    }
  })

  it('offers nothing when every line from the corner would leave a sliver', () => {
    // a corner 1/4 in from the edge both ways
    const ctx = ctxOf(8, 8)
    const ins = inspect(ctx, glaze(ctx, [L(0.25, 0, 0.25, 7.75), L(0.25, 7.75, 8, 7.75)], () => 'red'))
    const corner = [...ins.issues.values()].flat().find(needsRelief)!
    expect(reliefFix(ctx, ins, corner)).toBeNull()
  })

  it('relieves every point of a star at once', () => {
    const ctx = ctxOf(14, 14)
    const pts = Array.from({ length: 10 }, (_, k) => {
      const r = k % 2 ? 2.6 : 5.5
      const a = (k * Math.PI) / 5 - Math.PI / 2
      return { x: 7 + r * Math.cos(a), y: 7 + r * Math.sin(a) }
    })
    const lines = pts.map((q, k) => L(q.x, q.y, pts[(k + 1) % 10].x, pts[(k + 1) % 10].y))
    // tips tied to the edge so the background isn't one ring
    lines.push(L(pts[0].x, pts[0].y, 7, 0), L(pts[4].x, pts[4].y, pts[4].x, 14), L(pts[6].x, pts[6].y, pts[6].x, 14), L(pts[2].x, pts[2].y, 14, pts[2].y), L(pts[8].x, pts[8].y, 0, pts[8].y))
    const ins = inspect(ctx, glaze(ctx, lines, (x, y) => (Math.hypot(x - 7, y - 7) < 2 ? 'blue' : 'red')))
    const before = [...ins.issues.values()].flat().filter(needsRelief).length
    expect(before).toBeGreaterThanOrEqual(5)
    const r = finish(relieveAll(ctx, ins))
    expect(r.left).toBe(0)
    expectBetter(ctx, ins, r.after.design)
  })

  it('with symmetry on, every matching corner gets its line', () => {
    const s: Symmetry = { mode: 'mirror-x', count: 2, mirror: false }
    const ctx = ctxOf(12, 8, { symmetry: s })
    const ins = inspect(ctx, glaze(ctx, [L(6, 0, 6, 8), L(3, 0, 3, 4), L(0, 4, 3, 4), L(9, 0, 9, 4), L(9, 4, 12, 4)], () => 'red'))
    const corner = [...ins.issues.values()].flat().find(needsRelief)!
    const f = reliefFix(ctx, ins, corner)!
    expect(f.copies).toBe(2)
    expect([...expectBetter(ctx, ins, f.after.design).issues.values()].flat().filter(needsRelief)).toHaveLength(0)
  })

  it('works in Mountain Lake where leads have been rubbed out', () => {
    const { p, lib } = sample('Mountain Lake')
    // big sheets, so only the corners are at issue
    const ctx = sampleCtx(p, lib.map((g) => ({ ...g, width: 60, height: 60 })))
    let relieved = 0
    let corners = 0
    for (let k = 3; k < p.lines.length && corners < 8; k += 11) {
      const ins = inspect(ctx, { ...p, lines: p.lines.filter((_, i) => i !== k) })
      if (ins.det.dangling.length) continue
      for (const i of [...ins.issues.values()].flat().filter(needsRelief)) {
        corners++
        const f = reliefFix(ctx, ins, i)
        if (!f) continue
        relieved++
        expectBetter(ctx, ins, f.after.design)
      }
    }
    expect(corners).toBeGreaterThan(0)
    expect(relieved).toBeGreaterThan(corners / 2)
  }, 30000)
})
