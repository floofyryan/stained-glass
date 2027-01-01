import { beforeEach, describe, expect, it } from 'vitest'
import { newProject } from '../../model/defaults'
import { readProject } from '../../model/fileFormat'
import { fmtFeet } from '../../model/units'
import type { CopperLine, LeadLine, Project } from '../../model/types'
import { applyBorder, applyObject, applyShape } from '../../store/features'
import { deleteAccessories } from '../../store/joints'
import { useStore } from '../../store/store'
import { patternDrawing } from '../../print/layout'
import { lineLength, toggleCurve } from '../bezier'
import { copperSize, copperTotals, eachCopper, onGlass } from '../copper'
import { buildObject, matchingFaceMaps } from '../object3d'
import { panelOf } from '../outline'
import { detectPieces } from '../regions'

let n = 0
const id = () => `t${n++}`
const L = (x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id: id(), p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const wire = (...a: [number, number, number, number]): CopperLine => ({ ...L(...a), kind: 'wire', width: 0.04 })
const tape = (...a: [number, number, number, number]): CopperLine => ({ ...L(...a), kind: 'tape', width: 0.25 })
const project = (over: Partial<Project> = {}): Project => ({ ...newProject(), width: 10, height: 10, ...over })
const store = () => useStore.getState()
const load = (p: Project) => {
  store().loadProject(p)
  store().set({ mode: 'accessories', symmetry: { mode: 'off', count: 8, mirror: false }, copperPen: { kind: 'wire', wire: 0.04, tape: 0.25 } })
}

describe('copper on the glass', () => {
  it('keeps its material through a change made for lead', () => {
    const out = eachCopper([wire(0, 0, 4, 0), tape(0, 1, 4, 1)], (ls) => ls.flatMap((l) => [{ id: id(), p0: l.p0, p1: l.p1 }, { id: id(), p0: l.p1, p1: l.p0 }]))
    expect(out.map((c) => [c.kind, c.width])).toEqual([['wire', 0.04], ['wire', 0.04], ['tape', 0.25], ['tape', 0.25]])
  })

  it('may run along the edge, but not off the glass', () => {
    const sq = panelOf(10, 10, undefined)
    const edge = L(0, 0, 10, 0)
    expect(onGlass([edge], sq, id)).toEqual([edge])
    expect(onGlass([L(5, 5, 15, 5)], sq, id).map((l) => l.p1.x)).toEqual([10])
    expect(onGlass([L(12, 1, 15, 5)], sq, id)).toEqual([])
    const oval = panelOf(10, 10, { kind: 'oval' })
    const across = onGlass([L(0, 0, 10, 10)], oval, id)
    expect(across).toHaveLength(1)
    expect(lineLength(across[0])).toBeCloseTo(10, 1)
    // both ends on the glass, the middle out over a hollow edge
    const u = panelOf(10, 10, { kind: 'custom', path: ([[0, 0], [3, 0], [3, 6], [7, 6], [7, 0], [10, 0], [10, 10], [0, 10]] as const).map(([x, y], i, a) => ({ p0: { x, y }, p1: { x: a[(i + 1) % 8][0], y: a[(i + 1) % 8][1] } })) })
    expect(onGlass([L(1, 3, 9, 3)], u, id).reduce((t, l) => t + lineLength(l), 0)).toBeCloseTo(4, 2)
  })

  it('adds up what to buy, by size, leaving out what hangs off the panel', () => {
    const t = copperTotals([tape(0, 1, 4, 1), wire(0, 2, 10, 2), wire(5, 3, 15, 3)], panelOf(10, 10, undefined))
    expect(t.map((x) => [x.kind, x.width, Math.round(x.length * 1e6) / 1e6])).toEqual([['wire', 0.04, 15], ['tape', 0.25, 4]])
    expect(copperSize('wire', 0.04)).toBe('18 gauge')
    expect(copperSize('tape', 3 / 16)).toBe('3/16"')
    expect(copperSize('tape', 0.3)).toBe('0.3"')
    expect([fmtFeet(14.25), fmtFeet(40.5), fmtFeet(36), fmtFeet(23.99)]).toEqual(['14 1/4"', '3 ft 4 1/2"', '3 ft', '2 ft'])
  })

  it('bends a straight line and straightens it again', () => {
    const w = wire(0, 0, 4, 0)
    const bent = toggleCurve(w)
    expect(bent).toMatchObject({ kind: 'wire', width: 0.04 })
    expect(lineLength(bent)).toBeGreaterThan(4.1)
    expect(toggleCurve(bent)).toEqual(w)
  })
})

describe('copper in the project', () => {
  beforeEach(() => load(project({ lines: [L(0, 5, 10, 5)] })))

  it('never divides a piece or touches the lead', () => {
    store().addCopper([L(0, 2, 10, 2)])
    const p = store().project
    expect(p.copper).toHaveLength(1)
    expect(p.lines).toHaveLength(1)
    expect(detectPieces(10, 10, p.lines).pieces).toHaveLength(2)
  })

  it('uses the chosen material; the same again adds nothing, wire over tape does', () => {
    store().set({ copperPen: { kind: 'tape', wire: 0.04, tape: 0.25 } })
    store().addCopper([L(1, 1, 5, 1)])
    store().addCopper([L(1, 1, 5, 1)])
    expect(store().steps).toHaveLength(1)
    store().set({ copperPen: { kind: 'wire', wire: 0.064, tape: 0.25 } })
    store().addCopper([L(1, 1, 5, 1)])
    expect(store().project.copper!.map((c) => [c.kind, c.width])).toEqual([['tape', 0.25], ['wire', 0.064]])
  })

  it('repeats with symmetry, now or later', () => {
    store().addCopper([L(1, 1, 3, 2)])
    store().set({ symmetry: { mode: 'mirror-xy', count: 8, mirror: false } })
    expect(store().repeatAccessories([store().project.copper![0].id])).toHaveLength(3)
    store().addCopper([L(1, 4, 3, 4)])
    expect(store().project.copper).toHaveLength(8)
    expect(new Set(store().project.copper!.map((c) => c.id)).size).toBe(8)
  })

  it('has its own steps: undo, redo, and glass changed underneath keeps it', () => {
    store().addCopper([L(1, 1, 3, 2)])
    store().addCopper([L(4, 1, 6, 2)])
    expect(store().steps.map((s) => [s.label, s.kind])).toEqual([['Added 1 copper line', 'copper'], ['Added 1 copper line', 'copper']])
    store().undo()
    expect(store().project.copper).toHaveLength(1)
    store().redo()
    expect(store().project.copper).toHaveLength(2)
    // a change made at an earlier step chosen on the timeline: the later copper is laid again on top
    store().rollTo(1)
    store().addLines([L(5, 0, 5, 5)])
    store().redo()
    expect(store().project.lines).toHaveLength(2)
    expect(store().project.copper).toHaveLength(2)
    store().deleteAccessories(store().project.copper!.map((c) => c.id))
    expect(store().steps.at(-1)!.label).toBe('Removed 2 copper lines')
    store().undo()
    expect(store().project.copper).toHaveLength(2)
  })

  it('goes with its matching copper and hardware when symmetry is on', () => {
    load(project({ copper: [wire(1, 2, 4, 3), wire(9, 2, 6, 3), tape(9, 2, 6, 3), wire(1, 8, 4, 8)], fittings: [{ id: 'l', kind: 'ring', size: 0.5, at: { x: 2, y: 0 }, angle: 0 }, { id: 'r', kind: 'ring', size: 0.5, at: { x: 8, y: 0 }, angle: 0 }] }))
    store().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    const [a, , band, low] = store().project.copper!.map((c) => c.id)
    deleteAccessories([a])
    expect(store().project.copper!.map((c) => c.id)).toEqual([band, low])
    deleteAccessories(['r'])
    expect(store().project.fittings).toEqual([])
    // with it off, only what was picked goes
    store().undo()
    store().set({ symmetry: { mode: 'off', count: 8, mirror: false } })
    deleteAccessories(['r'])
    expect(store().project.fittings!.map((f) => f.id)).toEqual(['l'])
  })

  it('picked lead is let go on the way in and out of the Copper step, and only then', () => {
    store().set({ mode: 'draw' })
    store().set({ selection: ['a'] })
    store().set({ mode: 'check' })
    expect(store().selection).toEqual(['a'])
    store().set({ mode: 'accessories' })
    expect(store().selection).toEqual([])
    store().set({ selection: ['c'], accessoryTool: 'select' })
    expect(store().selection).toEqual(['c'])
    store().set({ mode: 'draw' })
    expect(store().selection).toEqual([])
  })

  it('is saved and read back, with odd values put right', () => {
    const p = project({ copper: [wire(0, 0, 1, 1), { ...tape(1, 1, 2, 2), c1: { x: 1, y: 2 }, c2: { x: 2, y: 1 } }] })
    expect(readProject(JSON.parse(JSON.stringify(p))).copper).toEqual(p.copper)
    const odd = readProject({ ...p, copper: [{ ...L(0, 0, 1, 1), kind: 'gold', width: 'x' }, { p0: 1 }, { ...L(0, 0, 1, 1), kind: 'tape', width: 99 }] }).copper!
    expect(odd.map((c) => [c.kind, c.width])).toEqual([['wire', 0.04], ['tape', 3]])
    expect('copper' in readProject(JSON.parse(JSON.stringify(project())))).toBe(false)
  })

  it('is on the printed pattern at full size, over the lead and under the numbers', () => {
    const src = { width: 10, height: 10, lines: [L(0, 5, 10, 5)], copper: [wire(1, 1, 2, 2), tape(1, 1, 5, 1)], pieces: detectPieces(10, 10, [L(0, 5, 10, 5)]).pieces, cutting: [], assigned: new Map(), library: [], leadWidth: 0.11 }
    const o = { tint: false, glassNames: false, grain: false }
    const prims = patternDrawing(src, o).prims
    const at = prims.flatMap((p, i) => (p.kind === 'poly' && p.stroke !== '#000000' ? [[i, p.width]] : []))
    expect(at.map((a) => a[1])).toEqual([0.25, 0.04])
    expect(at.at(-1)![0]).toBeLessThan(prims.findIndex((p) => p.kind === 'text'))
    expect(patternDrawing({ ...src, copper: undefined }, o).prims).toHaveLength(prims.length - 2)
  })
})

describe('copper follows the panel', () => {
  it('is cut at a new shape and shrinks with a border', () => {
    const p = project({ copper: [tape(0, 0, 10, 10)] })
    const oval = applyShape(p, { kind: 'oval' })
    expect(oval.copper!.map((c) => c.kind)).toEqual(['tape'])
    expect(lineLength(oval.copper![0])).toBeCloseTo(10, 1)
    const b = applyBorder(p, { width: 1, corners: 'square', design: 'fit', pieces: null })
    if ('error' in b) throw new Error(b.error)
    expect(b.copper![0]).toMatchObject({ p0: { x: 1, y: 1 }, p1: { x: 9, y: 9 }, kind: 'tape', width: 0.25 })
    const keep = applyBorder(p, { width: 1, corners: 'square', design: 'clip', pieces: null })
    expect('copper' in keep && keep.copper).toEqual(p.copper)
    expect('copper' in applyShape(project(), { kind: 'oval' })).toBe(false)
  })

  it('stays on its face when a 3D object changes size, in earlier and later steps', () => {
    const params = { kind: 'box' as const, width: 4, depth: 4, height: 6, sides: 4, topWidth: 3, roofHeight: 2, top: false, bottom: false }
    const b = buildObject(params)
    const face = b.shape.object!.faces[0].net
    const c = { x: face.reduce((s, q) => s + q.x / face.length, 0), y: face.reduce((s, q) => s + q.y / face.length, 0) }
    const base = project({ width: b.width, height: b.height, shape: b.shape, copper: [tape(c.x - 1, c.y, c.x + 1, c.y)] })
    const r = applyObject(base, { ...params, width: 8 })
    if ('error' in r) throw new Error(r.error)
    expect(r.copper).toHaveLength(1)
    expect(r.copper![0]).toMatchObject({ kind: 'tape', width: 0.25 })
    const grown = lineLength(r.copper![0])
    expect([2, 4].some((v) => Math.abs(grown - v) < 1e-6)).toBe(true)

    // a step that laid copper before the object's first sizes were changed
    load({ ...base, copper: undefined })
    store().set({ symmetry: { mode: 'faces', count: 8, mirror: false } })
    store().addCopper([L(c.x - 1, c.y, c.x + 1, c.y)])
    expect(store().project.copper).toHaveLength(1 + matchingFaceMaps(b.shape.object!, 0).length)
    const before = store().project.copper!.length
    expect(store().editStart({ kind: 'object', params: { ...params, height: 12 } })).toBeNull()
    expect(store().project.copper).toHaveLength(before)
    expect(store().project.copper!.every((x) => x.kind === 'wire' && x.width === 0.04)).toBe(true)
  })
})
