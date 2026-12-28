import { describe, expect, it } from 'vitest'
import { glassGroups } from '../../store/analysis'
import { LayoutPlanner } from '../../store/layoutPlanner'
import { starterLibrary } from '../../model/defaults'
import { SAMPLES } from '../../model/samples'
import type { GlassSheet, Project } from '../../model/types'
import { finishPlan, makeJob, makeJobs, runJob } from '../layoutJobs'
import { planGlass, planLayout, type GlassPlan, type NestPiece } from '../nesting'
import { panelOf } from '../outline'
import { assignmentsByPiece, detectPieces } from '../regions'
import { cuttingPieces } from '../seams'

const sample = (name: string) => SAMPLES.find((s) => s.make().name.startsWith(name))!
function groupsOf(p: Project, library: GlassSheet[]) {
  const panel = panelOf(p.width, p.height, p.shape)
  const { pieces } = detectPieces(p.width, p.height, p.lines, panel.rect ? {} : { outline: panel.lines })
  return glassGroups(pieces, cuttingPieces(pieces, p.seams), assignmentsByPiece(pieces, p.assignments), library).groups
}
const wait = async (ok: () => boolean) => {
  for (let i = 0; i < 2000 && !ok(); i++) await new Promise((r) => setTimeout(r, 2))
  expect(ok()).toBe(true)
}
/** Ask the planner for a layout the way the app does. */
async function planned(planner: LayoutPlanner, owner: object, groups: Map<string, NestPiece[]>, library: GlassSheet[], layout: Project['layout']): Promise<GlassPlan[]> {
  const jobs = makeJobs(groups, library, layout)
  planner.want(owner, jobs)
  await wait(() => jobs.every((j) => planner.get(j.key)))
  return jobs.map((j) => finishPlan(planner.get(j.key)!, groups.get(j.family)!))
}

const rect = (w: number, h: number) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
]
const opts = { cuttingRoom: 1 / 8, edgeTrim: 1 / 16, minScrap: 1.5, allowRotation: true }
const glass = (patch: Partial<GlassSheet> = {}): GlassSheet => ({ id: 'g', name: 'G', color: '#000000', type: 'cathedral', width: 4, height: 6, quantity: 1, grain: 'none', ...patch })

describe('remembered layouts', () => {
  it('through a series of edits, remembered results are identical to working everything out again', async () => {
    const planner = new LayoutPlanner(null)
    const owner = {}
    let p = sample('Tulip').make()
    let library = starterLibrary()
    const check = async () => {
      const groups = groupsOf(p, library)
      const before = planner.computed
      const plans = await planned(planner, owner, groups, library, p.layout)
      expect(plans).toEqual(planLayout(groups, library, p.layout))
      return { redone: planner.computed - before, colours: groups.size }
    }
    const first = await check()
    expect(first.redone).toBe(first.colours)
    expect((await check()).redone).toBe(0)

    // one more sheet of ruby: only ruby
    library = library.map((g) => (g.id === 'g_ruby' ? { ...g, quantity: g.quantity + 1 } : g))
    expect((await check()).redone).toBe(1)
    // renaming, recolouring and pricing change nothing
    library = library.map((g) => ({ ...g, name: g.name + '!', color: '#123456', price: 5 }))
    expect((await check()).redone).toBe(0)
    // a scrap of leaf green: only leaf green
    library = [...library, { ...library.find((g) => g.id === 'g_leaf')!, id: 'sc', isScrap: true, parentId: 'g_leaf', width: 3, height: 3, quantity: 1 }]
    expect((await check()).redone).toBe(1)
    // a piece moves from one colour to another: those two
    const from = p.assignments.findIndex((a) => a.glassId === 'g_ruby')
    p = { ...p, assignments: p.assignments.map((a, i) => (i === from ? { ...a, glassId: 'g_leaf' } : a)) }
    expect((await check()).redone).toBe(2)
    // the grain of one piece: its colour only
    p = { ...p, assignments: p.assignments.map((a, i) => (i === from ? { ...a, grainAngle: 30 } : a)) }
    expect((await check()).redone).toBe(1)
    // the cutting room affects everything
    p = { ...p, layout: { ...p.layout, cuttingRoom: 3 / 16 } }
    const all = await check()
    expect(all.redone).toBe(all.colours)
  })

  it('dividing a piece renumbers the panel but only redoes the colours it touches', async () => {
    const planner = new LayoutPlanner(null)
    const owner = {}
    const p = sample('Prairie').make()
    const library = starterLibrary()
    const before = groupsOf(p, library)
    await planned(planner, owner, before, library, p.layout)
    const start = planner.computed
    // cut the first piece in two, right across its middle
    const { pieces } = detectPieces(p.width, p.height, p.lines)
    const big = pieces[0]
    const xs = big.outer.map((q) => q.x)
    const ys = big.outer.map((q) => q.y)
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    const cut: Project = { ...p, lines: [...p.lines, { id: 'new', p0: { x: Math.min(...xs), y }, p1: { x: Math.max(...xs), y } }] }
    const after = groupsOf(cut, library)
    const last = (g: Map<string, NestPiece[]>) => Math.max(...[...g.values()].flat().map((q) => q.number))
    expect(last(after)).toBe(last(before) + 1)
    const plans = await planned(planner, owner, after, library, p.layout)
    expect(plans).toEqual(planLayout(after, library, p.layout))
    expect(planner.computed - start).toBeGreaterThan(0)
    expect(planner.computed - start).toBeLessThan(after.size)
  })

  it('the key covers everything the result depends on', () => {
    const pieces: NestPiece[] = [
      { pieceId: 'a', number: 1, outline: rect(1, 2), grainAngle: 0 },
      { pieceId: 'b', number: 2, outline: rect(2, 2) },
    ]
    const lib = [glass(), glass({ id: 'other' })]
    const key = (ps = pieces, l = lib, o: typeof opts = opts) => makeJob('g', ps, l, o).key
    const base = key()
    const differ = [
      key([{ ...pieces[0], outline: rect(1, 2.0000001) }, pieces[1]]),
      key([{ ...pieces[0], grainAngle: 1 }, pieces[1]]),
      key([{ ...pieces[0], grainAngle: undefined }, pieces[1]]),
      key([pieces[1], pieces[0]]),
      key([pieces[0]]),
      ...[{ width: 5 }, { height: 7 }, { quantity: 2 }, { grain: 'vertical' as const }, { isScrap: true }].map((c) => key(pieces, [glass(c), lib[1]])),
      key(pieces, [...lib, glass({ id: 's', parentId: 'g', isScrap: true })]),
      ...[{ cuttingRoom: 0.1 }, { edgeTrim: 0 }, { minScrap: 2 }, { allowRotation: false }].map((c) => key(pieces, lib, { ...opts, ...c })),
    ]
    expect(new Set([base, ...differ]).size).toBe(differ.length + 1)
    // and nothing that doesn't matter
    expect(key(pieces.map((p, i) => ({ ...p, pieceId: 'x' + i, number: 50 + i })))).toBe(base)
    expect(key(pieces, [glass({ name: 'New name', photo: 'data:image/png;base64,AAAA', price: 3 }), glass({ id: 'other', width: 20 })])).toBe(base)
  })

  it('puts piece names back everywhere, including pieces left over', () => {
    const pieces: NestPiece[] = [3, 1, 3, 9, 3].map((s, i) => ({ pieceId: `p${i + 20}`, number: i + 20, outline: rect(s, s) }))
    const plan = finishPlan(runJob(makeJob('g', pieces, [glass()], opts)), pieces)
    expect(plan).toEqual(planGlass('g', pieces, [glass()], opts))
    expect(plan.result.oversize.map((p) => p.number)).toEqual([23])
  })
})

describe('new sheets', () => {
  it('counts more than 30 new sheets for a very large window', () => {
    const pieces = Array.from({ length: 40 }, (_, i): NestPiece => ({ pieceId: `p${i}`, number: i, outline: rect(3, 5) }))
    const plan = planGlass('g', pieces, [glass()], opts)
    expect(plan.extraSheets).toBe(39)
    expect(plan.withExtra!.sheets).toHaveLength(40)
  })

  it('a bigger size listed but not owned yet takes the pieces that were too big', () => {
    const pieces: NestPiece[] = [
      { pieceId: 'a', number: 1, outline: rect(2, 2) },
      { pieceId: 'b', number: 2, outline: rect(9, 9) },
      { pieceId: 'c', number: 3, outline: rect(30, 9) },
    ]
    const small = planGlass('g', pieces, [glass()], opts)
    expect(small.result.oversize.map((p) => p.number).sort()).toEqual([2, 3])
    expect(small.withExtra).toBeUndefined()
    const plan = planGlass('g', pieces, [glass(), glass({ id: 'big', parentId: 'g', width: 12, height: 12, quantity: 0 })], opts)
    expect(plan.result.unplaced.map((p) => p.number)).toEqual([2])
    expect(plan.result.oversize.map((p) => p.number)).toEqual([3])
    expect(plan.extraSheets).toBe(1)
    expect(plan.standard).toMatchObject({ width: 12, height: 12, glassId: 'big' })
    // the small piece goes beside the big one, so the 4 × 6 isn't even needed
    expect(plan.withExtra!.sheets.map((s) => [s.sheet.width, s.placements.length])).toEqual([[12, 2]])
  })
})
