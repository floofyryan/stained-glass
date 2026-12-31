import { describe, expect, it } from 'vitest'
import { newProject } from '../model/defaults'
import type { LeadLine, Project } from '../model/types'
import { readProject } from '../model/fileFormat'
import { tulipGarden } from '../model/samples'
import { piecesOf } from './analysis'
import { applyBorder } from './features'
import { useStore } from './store'
import { applyDiff, describe as describeDiff, diffProjects, readDiff, rebase, sameDesign, type Step } from './timeline'

const L = (id: string, x: number): LeadLine => ({ id, p0: { x, y: 0 }, p1: { x, y: 10 } })
const base = (): Project => ({ ...newProject('t', 12, 12), lines: [L('a', 1)] })
const step = (before: Project, after: Project): Step => ({ id: Math.random().toString(), label: '', kind: 'other', at: 0, diff: diffProjects(before, after), after })

describe('timeline diffs', () => {
  it('replaying a diff on its own start gives the same project', () => {
    const a = base()
    const b: Project = { ...a, lines: [L('a', 2), L('b', 5)], assignments: [{ id: 's', seed: { x: 3, y: 3 }, glassId: 'g' }], shape: { kind: 'oval' } }
    const r = applyDiff(a, diffProjects(a, b))
    expect(r.lines).toEqual(b.lines)
    expect(r.assignments).toEqual(b.assignments)
    expect(r.shape).toEqual({ kind: 'oval' })
  })

  it('removing a field is replayed', () => {
    const a: Project = { ...base(), shape: { kind: 'oval' } }
    const b: Project = { ...a }
    delete b.shape
    expect(applyDiff(a, diffProjects(a, b)).shape).toBeUndefined()
  })

  it('later steps replay on top of an edited earlier step', () => {
    const p0 = base()
    const p1: Project = { ...p0, shape: { kind: 'arch' } } // step 1: shape
    const p2: Project = { ...p1, lines: [...p1.lines, L('b', 6)] } // step 2: a line
    const p3: Project = { ...p2, lines: p2.lines.map((l) => (l.id === 'b' ? L('b', 7) : l)) } // step 3: move it
    const steps = [step(p0, p1), step(p1, p2), step(p2, p3)]
    // edit step 1 to a different shape, replay 2 and 3
    const p1b: Project = { ...p0, shape: { kind: 'gothic' } }
    const later = rebase(steps.slice(1), p1b)
    const end = later[later.length - 1].after
    expect(end.shape).toEqual({ kind: 'gothic' })
    expect(end.lines.find((l) => l.id === 'b')!.p0.x).toBe(7)
  })

  it('a change to a line that no longer exists is skipped', () => {
    const p0 = base()
    const p1: Project = { ...p0, lines: [L('a', 3)] }
    const s = step(p0, p1)
    const elsewhere: Project = { ...p0, lines: [] }
    expect(rebase([s], elsewhere)[0].after.lines.length).toBe(0)
  })

  it('describes steps in plain words', () => {
    const a = base()
    expect(describeDiff(diffProjects(a, { ...a, lines: [...a.lines, L('b', 2), L('c', 3)] })).label).toBe('Drew 2 lines')
    expect(describeDiff(diffProjects(a, { ...a, lines: [] })).label).toBe('Deleted 1 line')
    expect(describeDiff(diffProjects(a, { ...a, lines: [L('a', 4)] })).label).toBe('Moved 1 line')
    expect(describeDiff(diffProjects(a, { ...a, assignments: [{ id: 'x', seed: { x: 1, y: 1 }, glassId: 'g' }] })).label).toBe('Glass on 1 piece')
  })
})

describe('reading a saved history back', () => {
  const st = () => useStore.getState()
  /** as it comes back after a reload */
  const back = () => {
    const saved = JSON.parse(JSON.stringify({ start: st().start, steps: st().steps.map(({ after: _a, ...s }) => s), project: st().project }))
    const start = readProject(saved.start)
    const steps = rebase(saved.steps.map((s: Step) => ({ ...s, diff: readDiff(s.diff), after: start })), start)
    return { was: readProject(steps[steps.length - 1].after), now: readProject(saved.project) }
  }
  it('knows it is the same design after lettering, which puts its lines first', () => {
    st().loadProject(tulipGarden())
    const text = st().text
    st().set({ symmetry: { mode: 'off', count: 8, mirror: false }, mode: 'draw', text: { ...text, value: 'HI', lead: { ...text.lead, glassId: 'g_ruby' } } })
    expect(st().addText({ x: 6, y: 8 })).toBeNull()
    const { was, now } = back()
    expect(sameDesign(was, now)).toBe(true)
    expect(sameDesign(was, { ...now, lines: now.lines.slice(1) })).toBe(false)
    expect(sameDesign(was, { ...now, copper: [{ id: 'c', kind: 'wire', width: 0.04, p0: { x: 1, y: 1 }, p1: { x: 2, y: 2 } }] })).toBe(false)
  })
  it('works a later border out again when an earlier one is changed', () => {
    st().loadProject(tulipGarden())
    const add = (width: number) => {
      const b = { width, corners: 'mitre' as const, design: 'fit' as const, pieces: null }
      const r = applyBorder(st().project, b)
      if ('error' in r) throw new Error(r.error)
      st().update(() => r, { label: 'Border', kind: 'border', edit: { kind: 'border', ...b } })
    }
    add(1)
    add(0.75)
    const look = () => piecesOf(st().project).result
    const had = look().pieces.length
    expect(st().editStep(st().steps[0].id, { kind: 'border', width: 1.5, corners: 'mitre', design: 'fit', pieces: null })).toBeNull()
    expect([look().pieces.length, look().gaps.length]).toEqual([had, 0])
  })
})
