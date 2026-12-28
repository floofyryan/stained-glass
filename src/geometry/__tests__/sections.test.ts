import { describe, expect, it } from 'vitest'
import { newProject, starterLibrary } from '../../model/defaults'
import type { LeadLine, PanelShape, Project, SectionBreak } from '../../model/types'
import { applyDiff, diffProjects } from '../../store/timeline'
import { splitLine } from '../bezier'
import { panelOf } from '../outline'
import { assignmentsByPiece, detectPieces } from '../regions'
import { cuttingPieces } from '../seams'
import { addLeadBreak, addStraightBreak, betterCut, cutCost, findSections, followLead, followLines, leadInside, markBreakEdges, removeBreak, sectionGlass, straightCut, tryBreak } from '../sections'
import { bbox } from '../polygon'
import { L } from './helpers'

const brk = (id: string, ...ls: LeadLine[]): SectionBreak => ({ id, lines: ls.map((l) => l.id) })
const find = (W: number, H: number, lines: LeadLine[], breaks: SectionBreak[], names: Parameters<typeof findSections>[4] = [], shape?: PanelShape) => {
  const panel = panelOf(W, H, shape)
  const r = detectPieces(W, H, lines, panel.rect ? {} : { outline: panel.lines })
  return { ...findSections(panel, lines, r.pieces, breaks, names), panel, graph: r.graph, all: r.pieces }
}

describe('sections', () => {
  const across = L(0, 10, 20, 10)
  const up = L(8, 0, 8, 10)
  const down = L(12, 10, 12, 30)

  it('is one whole panel without breaks', () => {
    const r = find(20, 30, [across, up, down], [])
    expect(r.sections.map((s) => [s.name, s.pieces.length])).toEqual([['Whole panel', 4]])
    expect(r.cuts).toEqual([])
  })
  it('divides the pieces along a break, every piece in exactly one section', () => {
    const r = find(20, 30, [across, up, down], [brk('k', across)])
    expect(r.problems).toEqual([])
    expect(r.sections.map((s) => [s.name, s.pieces.length, s.bbox.maxY - s.bbox.minY])).toEqual([['Section A', 2, 10], ['Section B', 2, 20]])
    expect(new Set(r.sections.flatMap((s) => s.pieces.map((p) => p.id))).size).toBe(4)
  })
  it('follows a jogged break and ignores where a line runs on past it', () => {
    // left along y = 10, then down x = 12; the first line carries on to x = 16
    const half = L(0, 10, 16, 10)
    const r = find(20, 30, [half, down, L(16, 0, 16, 30)], [brk('k', half, down)])
    expect(r.sections.length).toBe(2)
    expect(r.sections.map((s) => s.pieces.length).reduce((a, b) => a + b)).toBe(r.all.length)
    // the overrun from 12 to 16 is not part of the break
    expect(Math.max(...r.cuts.flat().map((p) => p.x))).toBeCloseTo(12, 6)
  })
  it('explains a break that stops short, one that lost its lead, and one that divides nothing', () => {
    const short = L(0, 10, 15, 10)
    const a = find(20, 30, [short], [brk('k', short)])
    expect(a.sections.length).toBe(1)
    expect(a.problems[0].message).toMatch(/stops short at 15" across, 10" down/)
    expect(find(20, 30, [], [brk('k', short)]).problems[0].message).toMatch(/has been deleted/)
    const twice = find(20, 30, [across], [brk('k', across), brk('m', across)])
    expect(twice.sections.length).toBe(2)
    expect(twice.problems).toHaveLength(2)
  })
  it('a break can end on another break', () => {
    const r = find(20, 30, [across, down], [brk('k', across), brk('m', down)])
    expect(r.problems).toEqual([])
    expect(r.sections.length).toBe(3)
  })
  it('a name stays with its part of the panel when another break is added above it', () => {
    const names = [{ id: 'n', seed: { x: 4, y: 25 }, name: 'Lake' }]
    const top = L(0, 5, 20, 5)
    expect(find(20, 30, [across, top], [brk('k', across)], names).sections.map((s) => s.name)).toEqual(['Section A', 'Lake'])
    expect(find(20, 30, [across, top], [brk('k', across), brk('t', top)], names).sections.map((s) => s.name)).toEqual(['Section A', 'Section B', 'Lake'])
  })
  it('works on a shaped panel', () => {
    const l = L(0, 10, 20, 10)
    const r = find(20, 20, [l], [brk('k', l)], [], { kind: 'oval' })
    expect(r.sections.length).toBe(2)
    expect(r.sections[0].bbox.maxY).toBeCloseTo(10, 2)
  })
})

describe('choosing lead', () => {
  it('says whether the chosen lines divide the panel', () => {
    const [a, b] = [L(0, 10, 9, 10), L(9, 10, 20, 12)]
    const panel = panelOf(20, 30)
    expect(tryBreak(panel, [a, b], [], [a.id])).toMatchObject({ before: 1, after: 1 })
    expect(tryBreak(panel, [a, b], [], [a.id, b.id])).toMatchObject({ before: 1, after: 2 })
  })
  it('follows the lead both ways to the edges, going straight on where it can', () => {
    const ls = [L(0, 10, 5, 10), L(5, 10, 10, 11), L(10, 11, 15, 10), L(15, 10, 20, 10), L(5, 10, 5, 0), L(10, 11, 10, 30), L(15, 10, 15, 0)]
    const r = find(20, 30, ls, [])
    expect(followLead(r.panel, ls, r.graph, [], [ls[1].id])!.lines.sort()).toEqual(ls.slice(0, 4).map((l) => l.id).sort())
  })
  it('stops at another break, and gives up when there is no way on', () => {
    const wall = L(10, 0, 10, 30)
    const ls = [wall, L(0, 10, 5, 10), L(5, 10, 10, 10), L(10, 10, 20, 10)]
    const r = find(20, 30, ls, [brk('k', wall)])
    expect(followLead(r.panel, ls, r.graph, r.cuts, [ls[1].id])!.lines.sort()).toEqual([ls[1].id, ls[2].id].sort())
    const island = [L(5, 5, 9, 5), L(9, 5, 7, 9), L(7, 9, 5, 5)]
    const i = find(20, 30, island, [])
    expect(followLead(i.panel, island, i.graph, [], [island[0].id])).toBeNull()
  })
})

describe('a break that leaves a line part way', () => {
  it('divides the line there, so only the stretch in the break counts', () => {
    // up from the bottom, then left; the cross line carries on to the right edge
    const across = L(0, 10, 20, 10)
    const up = L(12, 10, 12, 30)
    const p: Project = { ...newProject('t', 20, 30), lines: [across, up] }
    const r = find(20, 30, p.lines, [])
    const way = followLead(r.panel, p.lines, r.graph, [], [up.id])!
    expect(tryBreak(r.panel, p.lines, [], way.lines).after).toBe(3)
    expect(tryBreak(r.panel, p.lines, [], way.lines, way.edges).after).toBe(2)
    const q = addLeadBreak(p, way.lines, way.edges)
    expect(q.lines).toHaveLength(3)
    // replaying the step gives the same project, so a saved timeline still matches
    expect(JSON.stringify(applyDiff(p, diffProjects(p, q)))).toBe(JSON.stringify(q))
    const after = find(20, 30, q.lines, q.breaks!)
    expect(after.problems).toEqual([])
    expect(after.sections.length).toBe(2)
    expect(after.all.map((x) => x.area)).toEqual(r.all.map((x) => x.area))
  })
})

describe('straight breaks', () => {
  const base = (): Project => ({
    ...newProject('t', 20, 20),
    lines: [L(10, 0, 10, 20)],
    assignments: [
      { id: 'a', seed: { x: 5, y: 3 }, glassId: 'g_ruby', grainAngle: 30 },
      { id: 'b', seed: { x: 15, y: 17 }, glassId: 'g_sky' },
    ],
  })
  const glassAt = (p: Project) => {
    const { pieces } = detectPieces(p.width, p.height, p.lines)
    const m = assignmentsByPiece(pieces, p.assignments)
    return pieces.map((x) => m.get(x.id)?.glassId)
  }
  it('splits pieces cleanly, keeps their glass on both sides, and joins them up when removed', () => {
    const p = addStraightBreak(base(), 'h', 8)
    expect(glassAt(p)).toEqual(['g_ruby', 'g_sky', 'g_ruby', 'g_sky'])
    expect(p.assignments.filter((a) => a.glassId === 'g_ruby').every((a) => a.grainAngle === 30)).toBe(true)
    expect(find(20, 20, p.lines, p.breaks!).sections.map((s) => s.pieces.length)).toEqual([2, 2])
    const back = removeBreak(p, p.breaks![0].id)
    expect(back.lines).toHaveLength(1)
    expect(back.breaks).toBeUndefined()
    expect(glassAt(back)).toEqual(['g_ruby', 'g_sky'])
    expect(back.assignments).toHaveLength(2)
  })
  it('leaves lead alone when a break along existing lead is removed', () => {
    const p = { ...base(), breaks: [brk('k', base().lines[0])] }
    const q = { ...p, breaks: [{ id: 'k', lines: [p.lines[0].id] }] }
    expect(removeBreak(q, 'k').lines).toHaveLength(1)
  })
  it('stops at a shaped edge', () => {
    const [[a, b]] = straightCut(panelOf(20, 20, { kind: 'oval' }), 'h', 10)
    expect(a.x).toBeCloseTo(0, 1)
    expect(b.x).toBeCloseTo(20, 1)
    const cut = straightCut(panelOf(20, 20, { kind: 'polygon', sides: 4 }), 'v', 5)
    expect(cut[0].map((p) => p.y)).toEqual([expect.closeTo(5, 6), expect.closeTo(15, 6)])
  })
  it('counts the pieces cut and the small bits left, and finds a better spot nearby', () => {
    const { pieces } = detectPieces(20, 20, [L(0, 10, 20, 10), L(10, 0, 10, 10)])
    const small = { minWidth: 0.375, minArea: 0.5 }
    expect(cutCost(pieces, 'h', 10, small)).toEqual({ cut: 0, small: 0 })
    expect(cutCost(pieces, 'h', 9.8, small)).toEqual({ cut: 2, small: 2 })
    expect(betterCut(pieces, 'h', 9.8, 20, small)).toBe(10)
  })
})

describe('building a section', () => {
  it('gives the glass along a break the same room as the outside edge', () => {
    const l = L(0, 10, 20, 10)
    const r = find(20, 20, [l], [brk('k', l)])
    const seams = { method: 'foil' as const, foilGap: 1 / 32, cameHeart: 1 / 16, borderInset: 1 / 16 }
    expect(bbox(cuttingPieces(r.all, seams)[0].outline).maxY).toBeCloseTo(10 - 1 / 64, 6)
    expect(bbox(cuttingPieces(markBreakEdges(r.all, r.cuts), seams)[0].outline).maxY).toBeCloseTo(10 - 1 / 16, 6)
  })
  it('cuts lead off at its edge and leaves the edge itself out', () => {
    const l = L(0, 10, 20, 10)
    const up = L(5, 0, 5, 20)
    const r = find(20, 20, [l, up, L(0, 15, 20, 15)], [brk('k', l)])
    const top = leadInside(r.sections[0], [l, up, L(0, 15, 20, 15)])
    expect(top).toHaveLength(1)
    expect([top[0].p0.y, top[0].p1.y]).toEqual([0, 10])
  })
  it('lays out only its own glass', () => {
    const l = L(0, 2, 4, 2)
    const r = find(4, 4, [l, L(2, 0, 2, 2)], [brk('k', l)])
    const assigned = new Map(r.all.map((p, i) => [p.id, { id: `a${i}`, seed: p.label, glassId: i < 2 ? 'g_ruby' : 'g_sky' }]))
    const { layout, seams } = newProject()
    const g = sectionGlass(r.sections[0], cuttingPieces(r.all, seams), assigned, starterLibrary(), layout)
    expect(g.plans.map((p) => p.family)).toEqual(['g_ruby'])
    expect(g.noGlass).toBe(0)
  })
  it('a break follows its line when the line is split in two', () => {
    const l = L(0, 10, 20, 10)
    const before = { ...newProject('t', 20, 20), lines: [l], breaks: [brk('k', l)] }
    const after = followLines(before, { ...before, lines: splitLine(l, 0.3, 'x', 'y') })
    expect(after.breaks![0].lines).toEqual(['x', 'y'])
    // deleting it is not hidden
    expect(followLines(before, { ...before, lines: [] }).breaks![0].lines).toEqual([l.id])
  })
})
