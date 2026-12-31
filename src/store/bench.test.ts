import { beforeEach, describe, expect, it } from 'vitest'
import { paintOn, strokePoints, thinOut } from '../geometry/paint'
import { assignmentsByPiece } from '../geometry/regions'
import { keepGlass } from '../geometry/joints'
import { rectLines } from '../geometry/shapes'
import { boughtClip, countBought } from '../model/bought'
import { apart, colourIdeas, toneOf } from '../model/colourIdeas'
import { newProject, starterLibrary } from '../model/defaults'
import { exportProject, parseImport } from '../model/fileFormat'
import { SAMPLES } from '../model/samples'
import { STARTERS } from '../model/starters'
import { copySelection, pasteLines, placeClip, turnSelection } from './arrange'
import { assignEach, assignMany, assignPiece, setReady } from './assign'
import { detect } from './analysis'
import { benchOf, markPieces, toggleStage } from './build'
import { deleteMatching } from './joints'
import { addStroke, eraseStroke } from './paint'
import { placeStarter } from './place'
import { useStore } from './store'

const S = () => useStore.getState()
const found = () => {
  const p = S().project
  const r = detect(p.width, p.height, p.lines, p.shape)
  return { ...r, assigned: assignmentsByPiece(r.pieces, p.assignments) }
}
let n = 0
const box = (x: number, y: number, s: number) => rectLines({ x, y }, { x: x + s, y: y + s }, () => `l${n++}`)
const start = (lines = box(3, 3, 4)) => {
  S().loadProject({ ...newProject('t', 20, 20), lines })
  S().set({ symmetry: { mode: 'off', count: 8, mirror: false }, clip: null, library: starterLibrary() })
}
beforeEach(() => start())
const paint = () => S().project.paint ?? []
const roundTrip = () => {
  const r = parseImport(JSON.stringify(exportProject(S().project, S().library)))
  if (r.kind !== 'project') throw new Error('not a project')
  return r.project
}

describe('painted details', () => {
  const line = [{ x: 4, y: 4 }, { x: 5, y: 5 }, { x: 6, y: 4 }]
  it('go round a turned shape, into a copy, and away with it', () => {
    addStroke(line, 1 / 16, 0.01)
    S().set({ selection: S().project.lines.map((l) => l.id) })
    turnSelection(180)
    expect(paint()[0].pts[0].x).toBeCloseTo(6)
    expect(paint()[0].pts[0].y).toBeCloseTo(6)
    copySelection()
    pasteLines({ x: 14, y: 14 })
    expect(paint()).toHaveLength(2)
    expect(paint()[1].pts[0].x).toBeCloseTo(15)
    deleteMatching(S().selection)
    expect(paint()).toHaveLength(1)
    S().undo()
    expect(paint()).toHaveLength(2)
  })
  it('repeat by symmetry, rub out together, and undo', () => {
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    addStroke(line, 1 / 16, 0.01)
    const count = paint().length
    expect(count).toBe(2)
    S().checkpoint()
    eraseStroke({ x: 5, y: 5 }, 0.1)
    S().commitPending()
    expect(paint()).toHaveLength(0)
    S().undo()
    expect(paint()).toHaveLength(count)
  })
  it('are saved, and leave the pieces alone', () => {
    const before = found().pieces.length
    addStroke(line, 1 / 16, 0.01)
    expect(found().pieces).toHaveLength(before)
    expect(roundTrip().paint).toEqual(paint())
  })
  it('are clipped to each piece for its template', () => {
    const square = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }]
    const [run, ...rest] = paintOn([{ id: 'a', width: 0.1, pts: [{ x: -1, y: 1 }, { x: 3, y: 1 }] }], square, [])
    expect(rest).toEqual([])
    expect(run.pts[0].x).toBeCloseTo(0, 1)
    expect(run.pts[run.pts.length - 1].x).toBeCloseTo(2, 1)
  })
  it('keep the shape of what was drawn with far fewer points', () => {
    const pts = Array.from({ length: 200 }, (_, i) => ({ x: i / 50, y: Math.sin(i / 20) }))
    const few = thinOut(pts, 0.01)
    expect(few.length).toBeLessThan(50)
    for (const q of strokePoints({ pts: few })) expect(Math.abs(q.y - Math.sin(q.x * 2.5))).toBeLessThan(0.04)
  })
})

describe('bought pieces', () => {
  const spec = { kind: 'bevel', shape: 'rect', width: 2, height: 3, color: '#eef5f7' } as const
  it('keep their glass when everything is painted, until told otherwise', () => {
    placeClip(boughtClip(spec, 1 / 32), { x: 14, y: 14 }, 'bevel')
    const ready = () => [...found().assigned.values()].filter((a) => a.ready)
    const bevel = found().pieces.find((p) => found().assigned.get(p.id)?.ready)!
    assignMany(found().pieces, 'ruby')
    assignPiece(bevel, { glassId: 'ruby' })
    expect(ready()).toHaveLength(1)
    expect(ready()[0].glassId).toBeUndefined()
    expect(countBought(found().assigned.values())).toEqual([{ name: 'bevel 2 × 3 in', color: '#eef5f7', count: 1 }])
    expect(roundTrip().assignments.filter((a) => a.ready)).toHaveLength(1)
    setReady(bevel, null)
    expect(ready()).toHaveLength(0)
  })
})

describe('dragging a shape that stands alone', () => {
  it('takes its glass along and leaves the background its own', () => {
    const { pieces } = found()
    const inner = pieces.find((p) => !p.holes.length)!
    const outer = pieces.find((p) => p.holes.length)!
    const before = { pieces, lines: S().project.lines }
    // held where the shape was, which is background after the move
    const given = [{ id: 'a', seed: { x: 5, y: 5 }, glassId: 'in' }, { id: 'b', seed: { x: 1, y: 18 }, glassId: 'out' }]
    expect(inner.area).toBeLessThan(outer.area)
    for (const y of [1, 6, 11]) {
      const lines = before.lines.map((l) => ({ ...l, p0: { x: l.p0.x, y: l.p0.y + y }, p1: { x: l.p1.x, y: l.p1.y + y } }))
      const after = { pieces: detect(20, 20, lines).pieces, lines }
      const by = assignmentsByPiece(after.pieces, keepGlass(given, before, after))
      for (const p of after.pieces) expect(by.get(p.id)?.glassId).toBe(p.holes.length ? 'out' : 'in')
    }
  })
})

describe('placing', () => {
  it('puts a shape in the middle', () => {
    start([])
    placeStarter(STARTERS.find((s) => s.id === 'star')!)
    expect(found().looseEnds).toEqual([])
    expect(found().pieces.length).toBeGreaterThan(4)
  })
  it('text carried out to the edges leaves nothing loose or holed, with glass for the letters and behind them', () => {
    start([])
    S().set({ mode: 'draw', text: { ...S().text, value: 'Ab 9', lead: { height: 3, around: 'strip', glassId: 'g_ruby', behindId: 'g_clear' } } })
    expect(S().addText({ x: S().project.width / 2, y: S().project.height / 2 })).toBeNull()
    const r = found()
    expect([r.looseEnds, r.gaps, r.dangling]).toEqual([[], [], []])
    expect(r.pieces.every((p) => !p.holes.length)).toBe(true)
    const by = [...r.assigned.values()]
    expect(by.some((a) => a.glassId === 'g_ruby') && by.some((a) => a.glassId === 'g_clear')).toBe(true)
    // only what is in the strip is behind the letters
    expect(r.pieces.some((p) => !r.assigned.get(p.id))).toBe(true)
  })
  it('text is not mirrored by symmetry', () => {
    const write = () => {
      start([])
      S().set({ mode: 'draw', text: { ...S().text, value: 'R' } })
    }
    write()
    S().addText({ x: 6, y: 6 })
    const alone = S().project.lines.length
    write()
    S().set({ symmetry: { mode: 'radial', count: 6, mirror: true } })
    S().addText({ x: 6, y: 6 })
    expect(S().project.lines).toHaveLength(alone)
  })
})

describe('the workbench', () => {
  const bench = () => benchOf(found().pieces, found().assigned, S().project.progress)
  const small = () => found().pieces.reduce((a, b) => (a.area < b.area ? a : b))
  it('ticks and unticks, survives undo and saving, and is no step of its own', () => {
    const steps = S().steps.length
    toggleStage(small(), 0, 2)
    expect(bench().stage.get(small().id)).toBe(2)
    expect(S().steps).toHaveLength(steps)
    addStroke([{ x: 1, y: 1 }], 0.1, 0.01)
    S().undo()
    S().redo()
    expect(bench().stage.get(small().id)).toBe(2)
    expect(roundTrip().progress).toEqual(S().project.progress)
    toggleStage(small(), 2, 2)
    expect(bench().stage.get(small().id)).toBe(1)
    toggleStage(small(), 1, 1)
    expect(S().project.progress).toBeUndefined()
  })
  it('ticks from before stencils were a step still mean what they did', () => {
    const p = small()
    const old = { seed: p.label, area: p.area }
    const stages = [1, 2, 3, 4].map((stage) => benchOf(found().pieces, found().assigned, [{ ...old, stage } as never]).stage.get(p.id))
    expect(stages).toEqual([2, 3, 4, 5])
  })
  it('a piece redrawn since it was ticked has to be made again', () => {
    markPieces([small()], 3)
    S().addLines([{ id: 'cut', p0: { x: 3, y: 4 }, p1: { x: 7, y: 4 } }])
    expect(Math.max(...bench().stage.values())).toBe(0)
    expect(bench().changed).toHaveLength(1)
  })
})

describe('colour ideas', () => {
  it.each(SAMPLES.map((s) => [s.blurb, s] as const))('%s: several different schemes from owned glass', (_n, sample) => {
    const p = sample.make()
    const r = detect(p.width, p.height, p.lines, p.shape)
    const lib = starterLibrary().map((g) => ({ ...g, quantity: 1 }))
    const none = lib[0].id
    lib[0].quantity = 0
    const by = assignmentsByPiece(r.pieces, p.assignments)
    for (const turn of [0, 1, 2]) {
      const ideas = colourIdeas(r.pieces, by, lib, turn)
      expect(ideas.length).toBeGreaterThan(2)
      for (const i of ideas) {
        expect(i.glass.size).toBe(r.pieces.length)
        expect([...i.glass.values()]).not.toContain(none)
      }
    }
    expect([...colourIdeas(r.pieces, by, lib, 0)[0].glass]).toEqual([...colourIdeas(r.pieces, by, lib, 0)[0].glass])
  })
  it('an idea is one step', () => {
    const steps = S().steps.length
    assignEach(found().pieces.map((p, i) => [p, i ? 'a' : 'b']), 'Colour idea')
    expect(S().steps).toHaveLength(steps + 1)
  })
  it('tells colours apart', () => {
    expect(apart(toneOf('#000000'), toneOf('#ffffff'))).toBeGreaterThan(0.9)
    expect(toneOf('#0000ff').h).toBeCloseTo(240)
  })
})
