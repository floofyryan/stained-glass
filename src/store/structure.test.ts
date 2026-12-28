import { beforeEach, describe, expect, it } from 'vitest'
import { newProject } from '../model/defaults'
import { exportBackup, exportProject, parseImport } from '../model/fileFormat'
import { applyBorder } from './features'
import { useStore } from './store'
import { addBar, breakAlong, breakStraight, deleteBar, deleteBreak, moveBar, nameSection, setLimits } from './structure'

const S = () => useStore.getState()
const P = (x: number, y: number) => ({ x, y })

describe('bars and sections in a project', () => {
  beforeEach(() => {
    S().loadProject(newProject('t', 40, 40))
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false } })
  })

  it('every change is a step that undoes and redoes', () => {
    addBar(P(0, 10), P(40, 10))
    const id = S().project.bars![0].id
    S().checkpoint({ label: 'Moved a bar', kind: 'move' })
    for (const y of [11, 12, 13]) moveBar(id, P(0, y), P(40, y))
    S().commitPending()
    breakStraight('h', 20)
    deleteBar(id)
    expect(S().steps.map((s) => s.label)).toEqual(['Added a bar', 'Moved a bar', 'Section break', 'Deleted a bar'])
    expect('bars' in S().project).toBe(false)
    S().undo()
    expect(S().project.bars![0].a.y).toBe(13)
    S().undo()
    expect(S().project.breaks).toBeUndefined()
    expect(S().project.lines).toHaveLength(0)
    S().undo()
    expect(S().project.bars![0].a.y).toBe(10)
    S().rollTo(4)
    expect(S().project.breaks).toHaveLength(1)
    expect(S().project.bars).toBeUndefined()
  })

  it('a bar added earlier in the timeline survives the later steps being replayed', () => {
    addBar(P(0, 10), P(40, 10))
    addBar(P(0, 20), P(40, 20))
    S().rollTo(1)
    addBar(P(0, 30), P(40, 30))
    S().rollTo(3)
    expect(S().project.bars!.map((b) => b.a.y)).toEqual([10, 30, 20])
    S().deleteStep(S().steps[0].id)
    expect(S().project.bars!.map((b) => b.a.y)).toEqual([30, 20])
  })

  it('goes through export, import and backup, and older files still open', () => {
    addBar(P(0, 10), P(40, 10))
    breakStraight('v', 15)
    nameSection({ name: 'Section A', named: false, seed: P(5, 5) } as never, 'Left light', () => false)
    setLimits({ maxSide: 30 })
    const p = S().project
    const file = parseImport(JSON.stringify(exportProject(p, [])))
    const backup = parseImport(JSON.stringify(exportBackup([p], [])))
    for (const q of [file.kind === 'project' ? file.project : null, backup.kind === 'backup' ? backup.projects[0] : null]) {
      expect(q!.bars).toEqual(p.bars)
      expect(q!.breaks).toEqual(p.breaks)
      expect(q!.sectionNames).toEqual(p.sectionNames)
      expect(q!.structure).toEqual({ maxSide: 30, maxWeight: 25 })
    }
    const old = parseImport(JSON.stringify(exportProject(newProject('old'), [])))
    if (old.kind !== 'project') throw new Error()
    for (const k of ['bars', 'breaks', 'sectionNames', 'structure']) expect(k in old.project).toBe(false)
    // nonsense is dropped, not trusted
    const odd = parseImport(JSON.stringify({ ...exportProject(p, []), project: { ...p, bars: [{ id: 'x', a: null }, 4], breaks: [{ lines: 'no' }], sectionNames: 7, structure: { maxSide: 'big' } } }))
    if (odd.kind !== 'project') throw new Error()
    expect(odd.project.bars).toBeUndefined()
    expect(odd.project.breaks).toBeUndefined()
    expect(odd.project.structure).toEqual({ maxSide: 36, maxWeight: 25 })
  })

  it('a break along lead keeps the lead when removed; one it drew goes with it', () => {
    S().addLines([{ id: 'l', p0: P(0, 20), p1: P(40, 20) }])
    breakAlong(['l'])
    deleteBreak(S().project.breaks![0].id)
    expect(S().project.lines).toHaveLength(1)
    breakStraight('v', 10)
    deleteBreak(S().project.breaks![0].id)
    expect(S().project.lines.map((l) => l.id)).toEqual(['l'])
  })

  it('bars move with the design when a border shrinks it', () => {
    addBar(P(0, 20), P(40, 20))
    const r = applyBorder({ ...S().project, lines: [{ id: 'l', p0: P(0, 20), p1: P(40, 20) }] }, { width: 2, corners: 'square', design: 'fit', pieces: null })
    if ('error' in r) throw new Error(r.error)
    expect(r.bars![0].a.x).toBeCloseTo(2, 6)
  })
})
