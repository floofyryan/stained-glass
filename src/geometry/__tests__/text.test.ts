import { beforeEach, describe, expect, it } from 'vitest'
import { defaultChecks, newProject } from '../../model/defaults'
import type { LeadLine, Project } from '../../model/types'
import { readProject } from '../../model/fileFormat'
import { useStore } from '../../store/store'
import { applyShape, applyText, settleText, type TextSettings } from '../../store/features'
import { checkPieces } from '../checks'
import { GLASS_FONT } from '../glassFont'
import { buildObject, defaultParams } from '../object3d'
import { panelOf } from '../outline'
import { assignmentsByPiece, detectPieces } from '../regions'
import { glassText, wireText } from '../text'
import { WIRE_FONT } from '../wireFont'

const ln = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const panel = (w = 16, h = 10, lines: LeadLine[] = []): Project => ({ ...newProject(), width: w, height: h, lines })
const text = (t: Partial<TextSettings>): TextSettings => ({ on: 'lead', value: 'ROSE', height: 3, at: { x: 8, y: 5 }, turn: 0, around: 'box', style: 'plain', kind: 'wire', width: 0.04, ...t })
const write = (p: Project, t: Partial<TextSettings>): Project => {
  const r = applyText(p, text(t))
  if ('error' in r) throw new Error(r.error)
  return r
}
const pieces = (p: Project) => detectPieces(p.width, p.height, p.lines)
const problems = (p: Project) => {
  const d = pieces(p)
  return [...d.gaps, ...d.dangling, ...checkPieces({ pieces: d.pieces, assigned: new Map(), library: [], settings: defaultChecks(), layout: { edgeTrim: 0, cuttingRoom: 0 } }).filter((i) => i.kind !== 'tiny')]
}

describe('glass letters', () => {
  it.each(Object.keys(GLASS_FONT))('“%s” is made of closed pieces that can be cut, at 3" and up', (c) => {
    for (const height of [3, 5]) for (const around of ['box', 'strip'] as const) expect(problems(write(panel(16, 10), { value: c, height, around }))).toEqual([])
  })
  it('writes words in capitals, without accents, and says what it has no letter for', () => {
    expect(glassText('Zoë & 5', 3).missing).toEqual([])
    expect(glassText('Zoë & 5', 3).parts.length).toBe(glassText('ZOE + 5', 3).parts.length)
    expect(glassText('A☺B', 3).missing).toEqual(['☺'])
    expect(glassText('  ', 3).lines).toEqual([])
  })
  it('joins the letters to a design that is already there', () => {
    const p = panel(20, 12, [ln('a', 0, 2, 20, 2), ln('b', 0, 10, 20, 10), ln('c', 10, 2, 10, 10)])
    for (const around of ['box', 'strip'] as const) expect(problems(write(p, { at: { x: 10, y: 6 }, around }))).toEqual([])
    // the line behind the letters stops at them
    expect(write(p, { at: { x: 10, y: 6 } }).lines.some((l) => l.id === 'c' && Math.abs(l.p1.y - l.p0.y) > 7)).toBe(false)
  })
  it('makes long words smaller, so they stay on the panel', () => {
    const place = settleText(panel(8, 10), text({ value: 'CHRISTMAS', at: { x: 7, y: 1 } }))!
    expect(place.shrunk).toBe(true)
    const r = write(panel(8, 10), { value: 'CHRISTMAS', at: { x: 7, y: 1 } })
    for (const q of r.lines.flatMap((l) => [l.p0, l.p1])) expect(q.x > -1e-6 && q.x < 8 + 1e-6 && q.y > -1e-6 && q.y < 10 + 1e-6).toBe(true)
  })
  it('keeps the glass of the pieces it divides, and gives the letters their own', () => {
    const base = { ...panel(16, 10, [ln('a', 8, 0, 8, 10)]), assignments: [{ id: 'l', seed: { x: 3, y: 5 }, glassId: 'red' }, { id: 'r', seed: { x: 12, y: 5 }, glassId: 'blue', grainAngle: 30 }] }
    const r = write(base, { value: 'HI', glassId: 'gold' })
    const d = pieces(r).pieces
    const got = assignmentsByPiece(d, r.assignments)
    const names = d.map((q) => got.get(q.id)?.glassId)
    expect(names.filter((g) => g === 'gold')).toHaveLength(glassText('HI', 3).seeds.length)
    expect(names.every(Boolean)).toBe(true)
    expect(new Set(names)).toEqual(new Set(['red', 'blue', 'gold']))
    expect(d.filter((q) => got.get(q.id)?.glassId === 'blue').every((q) => got.get(q.id)?.grainAngle === 30)).toBe(true)
  })
  it('stays on one face of a 3D object', () => {
    const { shape, width, height } = buildObject(defaultParams('box'))
    const o = shape.object!
    const p: Project = { ...newProject(), width, height, shape }
    const net = o.faces[1].net
    const c = { x: net.reduce((a, q) => a + q.x, 0) / net.length, y: net.reduce((a, q) => a + q.y, 0) / net.length }
    const place = settleText(p, text({ value: 'BOX', at: c }))!
    expect(place.layout.height).toBeGreaterThan(0.5)
    const pn = panelOf(width, height, shape)
    const r = write(p, { value: 'BOX', at: c })
    const d = detectPieces(width, height, [...pn.folds, ...r.lines], { outline: pn.lines })
    expect(d.dangling).toEqual([])
  })
})

describe('wire letters', () => {
  it('has every letter and number in both styles', () => {
    for (const style of ['plain', 'script'] as const) {
      for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&.,!?-\'') expect(WIRE_FONT[style][c], `${style} ${c}`).toBeTruthy()
      const t = wireText('Rose', style, 1)
      expect(t.lines.length).toBeGreaterThan(3)
      expect(t.missing).toEqual([])
    }
  })
  it('goes on as copper and leaves the pieces alone', () => {
    const p = panel(16, 10, [ln('a', 8, 0, 8, 10)])
    const r = write(p, { on: 'copper', value: 'Rose 1987', height: 1, style: 'script', kind: 'tape', width: 0.25 })
    expect(r.lines).toBe(p.lines)
    expect(r.copper!.length).toBeGreaterThan(8)
    expect(r.copper!.every((c) => c.kind === 'tape' && c.width === 0.25)).toBe(true)
  })
})

describe('the text tool', () => {
  beforeEach(() => {
    useStore.getState().loadProject(panel(16, 10))
    useStore.getState().set({ mode: 'draw', tool: 'text', text: { value: 'ROSE', turn: 0, lead: { height: 3, around: 'box', glassId: '', behindId: '' }, copper: { height: 1, style: 'script' } } })
  })
  it('is one step, whose words can be changed later', () => {
    const st = useStore.getState
    expect(st().addText({ x: 8, y: 5 })).toBeNull()
    const steps = st().steps
    expect(steps[steps.length - 1]).toMatchObject({ label: 'Text “ROSE”', kind: 'text' })
    const before = pieces(st().project).pieces.length
    expect(st().editStep(steps[steps.length - 1].id, { kind: 'text', text: { ...st().textAt({ x: 8, y: 5 }), value: 'I' } })).toBeNull()
    expect(pieces(st().project).pieces.length).toBeLessThan(before)
    expect(st().steps[st().steps.length - 1].label).toBe('Text “I”')
    st().undo()
    st().undo()
    expect(st().project.lines).toEqual([])
  })
  it('needs something to write', () => {
    useStore.getState().set({ text: { ...useStore.getState().text, value: '  ' } })
    expect(useStore.getState().addText({ x: 8, y: 5 })).toMatch(/Type some/)
    expect(useStore.getState().project.lines).toEqual([])
  })
  it('leaves wire text picked, ready to move', () => {
    const st = useStore.getState
    st().set({ mode: 'accessories', accessoryTool: 'text' })
    expect(st().addText({ x: 8, y: 3 })).toBeNull()
    expect(st().accessoryTool).toBe('select')
    expect(st().selection.length).toBe(st().project.copper!.length)
    // the strokes stay one word through a change of size and a saved file; a copy is a word of its own
    const groups = () => new Set(st().project.copper!.map((c) => c.group))
    expect(groups().size).toBe(1)
    st().update((p) => applyShape(p, { kind: 'oval' }) as Project)
    expect(groups().size).toBe(1)
    expect(new Set(readProject(st().project).copper!.map((c) => c.group))).toEqual(groups())
    st().set({ symmetry: { ...st().symmetry, mode: 'mirror-y' } })
    st().repeatAccessories(st().project.copper!.map((c) => c.id))
    expect(groups().size).toBe(2)
  })
})
