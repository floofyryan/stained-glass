import { beforeEach, describe, expect, it } from 'vitest'
import { dragJoint, dragLines } from '../geometry/joints'
import { newProject } from '../model/defaults'
import { exportBackup, parseImport, readProject } from '../model/fileFormat'
import type { LeadLine } from '../model/types'
import { nudgeSelection, placeShape, saveShape, selectAll, turnSelection } from './arrange'
import { roundSelection } from './fill'
import { deleteMatching, disconnectSelection, networkIn, setLocked, splitMatching, toggleCurveMatching, toggleLock } from './joints'
import { setLine } from './precise'
import { useStore } from './store'

const S = () => useStore.getState()
const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const get = (id: string) => S().project.lines.find((l) => l.id === id)!
const lines = [L('a', 0, 5, 5, 5), L('b', 5, 5, 5, 0), L('c', 5, 5, 10, 8), L('d', 2, 5, 2, 10)]

describe('locked lines', () => {
  beforeEach(() => {
    S().loadProject({ ...newProject('t', 10, 10), lines })
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false }, selection: [], motifs: [] })
    setLocked(['a'], true)
  })

  it('stay put whatever is done to them', () => {
    const was = get('a')
    S().set({ selection: ['a'] })
    nudgeSelection({ x: 1, y: 1 })
    turnSelection(90)
    deleteMatching(['a'])
    splitMatching('a')
    toggleCurveMatching('a')
    setLine(was, 2, 45)
    disconnectSelection()
    S().set({ selection: ['a', 'b'] })
    roundSelection(1)
    expect(get('a')).toEqual(was)
  })

  it('hold the joints they are part of, and others bend round them', () => {
    const net = networkIn(S().project)
    const out = dragLines(net, ['c'], { x: 0, y: 1 })
    expect(out.find((l) => l.id === 'c')!.p0).toEqual({ x: 5, y: 5 })
    expect(out.find((l) => l.id === 'c')!.p1.y).toBeCloseTo(9)
    expect(dragJoint(net, net.at.get('b p0')!, { x: 6, y: 6 })).toEqual(net.lines)
  })

  it('others can be pulled off them without cutting them', () => {
    S().set({ selection: ['b'] })
    disconnectSelection()
    expect(get('b').p0.y).toBeLessThan(5)
    expect(get('a').p1).toEqual({ x: 5, y: 5 })
  })

  it('are left out of select all, saved with the project, undone and unlocked', () => {
    selectAll()
    expect(S().selection).toEqual(['b', 'c', 'd'])
    expect(readProject(JSON.parse(JSON.stringify(S().project))).locked).toEqual(['a'])
    expect(readProject({ ...S().project, locked: ['a', 'gone', 3] }).locked).toEqual(['a'])
    S().set({ selection: ['a'] })
    toggleLock()
    expect('locked' in S().project).toBe(false)
    S().undo()
    expect(S().project.locked).toEqual(['a'])
  })

  it('lock their match with symmetry on, and changes leave a locked match alone', () => {
    S().loadProject({ ...newProject('t', 10, 10), lines: [L('p', 1, 1, 3, 1), L('q', 9, 1, 7, 1)] })
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    setLocked(['p'], true)
    expect(S().project.locked).toEqual(['p', 'q'])
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false } })
    setLocked(['p'], false)
    S().set({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    deleteMatching(['p'])
    expect(S().project.lines.map((l) => l.id)).toEqual(['q'])
  })
})

describe('my shapes', () => {
  it('are kept, placed anywhere, and go through a backup', () => {
    S().loadProject({ ...newProject('t', 10, 10), lines: [L('a', 1, 1, 3, 1), L('b', 3, 1, 2, 3), L('c', 2, 3, 1, 1)], assignments: [{ id: 'g', seed: { x: 2, y: 1.5 }, glassId: 'red' }] })
    S().set({ symmetry: { mode: 'off', count: 8, mirror: false }, selection: ['a', 'b', 'c'], motifs: [] })
    saveShape('  Leaf ')
    expect(S().motifs[0].name).toBe('Leaf')
    S().loadProject(newProject('u', 20, 20))
    placeShape(S().motifs[0].id)
    expect(S().project.lines).toHaveLength(3)
    expect(S().project.assignments[0].glassId).toBe('red')
    expect(S().steps[0].label).toBe('Placed Leaf')
    const back = parseImport(JSON.stringify(exportBackup([], [], S().motifs)))
    expect(back.kind === 'backup' && back.shapes).toEqual(S().motifs)
    const old = parseImport(JSON.stringify(exportBackup([], [])))
    expect(old.kind === 'backup' && old.shapes).toBeUndefined()
  })
})
