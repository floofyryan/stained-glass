import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newProject } from '../model/defaults'
import type { LeadLine } from '../model/types'
import { lookFor } from './look'
import { useStore } from './store'
import { applyPatch, beMain, beSecond, patchOf, secondFromHash, secondHash, useWindows, type Msg } from './windows'

const line = (id: string): LeadLine => ({ id, p0: { x: 1, y: 1 }, p1: { x: 5, y: 5 } }) as unknown as LeadLine
const st = () => useStore.getState()

/** A channel end with the other window played by the test: what was said, and a way to answer. */
const port = () => {
  const said: Msg[] = []
  const p = { postMessage: (m: Msg) => void said.push(structuredClone(m)), onmessage: null as ((e: MessageEvent<Msg>) => void) | null, close: () => {} }
  return { p, said, hear: (m: Msg) => p.onmessage!({ data: structuredClone(m) } as MessageEvent<Msg>), of: <T extends Msg['t']>(t: T) => said.filter((m): m is Extract<Msg, { t: T }> => m.t === t) }
}
let stop = () => {}
beforeEach(() => {
  vi.useFakeTimers()
  st().loadProject({ ...newProject(), name: 'Fan' })
  st().set({ mode: 'draw' })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('the main window', () => {
  it('gives a follower everything, then only what changes', () => {
    const c = port()
    stop = beMain(c.p)
    c.hear({ t: 'who', from: 'b' })
    const me = c.of('here')[0].from
    c.hear({ t: 'join', from: 'b', to: me })
    expect(c.of('all')[0].state.project.name).toBe('Fan')
    expect(useWindows.getState().followers).toBe(1)
    st().update((p) => ({ ...p, lines: [...p.lines, line('a')] }))
    vi.advanceTimersByTime(200)
    const [p] = c.of('patch')
    expect(Object.keys(p.patch.project!)).toEqual(['lines'])
    expect(p.rev).toBe(1)
    c.hear({ t: 'bye', from: 'b' })
    expect(useWindows.getState().followers).toBe(0)
  })
  it('makes a follower’s change as one step that can be undone', () => {
    const c = port()
    stop = beMain(c.p)
    const me = c.of('here')[0].from
    c.hear({ t: 'join', from: 'b', to: me })
    c.hear({ t: 'edit', from: 'b', to: me, project: st().project.id, patch: { project: { layout: { ...st().project.layout, edgeTrim: 0.75 } } } })
    expect(st().project.layout.edgeTrim).toBe(0.75)
    expect(st().steps).toHaveLength(1)
    c.hear({ t: 'do', from: 'b', to: me, what: 'undo' })
    expect(st().project.layout.edgeTrim).not.toBe(0.75)
    // meant for a design that has since been closed
    c.hear({ t: 'edit', from: 'b', to: me, project: 'other', patch: { project: { name: 'x' } } })
    expect(st().project.name).toBe('Fan')
  })
  it('offers to follow only a window that was there first', () => {
    const c = port()
    stop = beMain(c.p)
    c.hear({ t: 'here', from: 'b', name: 'Tulip', id: 'p', at: Date.now() + 5 })
    expect(useWindows.getState()).toMatchObject({ other: 'Tulip', late: false })
    c.hear({ t: 'here', from: 'b', name: 'Tulip', id: 'p', at: Date.now() - 5000 })
    expect(useWindows.getState().late).toBe(true)
    c.hear({ t: 'bye', from: 'b' })
    expect(useWindows.getState().other).toBeNull()
  })
})

describe('the second window', () => {
  const link = (extra = {}) => {
    const c = port()
    stop = beSecond('layout', c.p)
    c.hear({ t: 'here', from: 'old', name: '', id: '', at: 1 })
    c.hear({ t: 'here', from: 'm', name: '', id: '', at: 2 })
    vi.advanceTimersByTime(200)
    const me = c.of('join')[0].from
    const project = { ...newProject(), name: 'Rose', ...extra }
    c.hear({ t: 'all', from: 'm', to: me, rev: 4, state: { project, library: [], motifs: [], selectedPiece: null } })
    return { c, me, project }
  }
  it('follows the window used last, and keeps up', () => {
    const { c } = link()
    expect(c.of('join')[0].to).toBe('m')
    expect(st().project.name).toBe('Rose')
    expect(useWindows.getState().linked).toBe(true)
    c.hear({ t: 'patch', from: 'm', rev: 5, patch: { project: { name: 'Red rose' }, selectedPiece: 'p3' } })
    expect([st().project.name, st().selectedPiece]).toEqual(['Red rose', 'p3'])
    vi.advanceTimersByTime(500)
    // what it was told is not sent back
    expect(c.of('edit')).toHaveLength(0)
  })
  it('asks for everything again if something was missed', () => {
    const { c } = link()
    c.hear({ t: 'patch', from: 'm', rev: 9, patch: { project: { name: 'x' } } })
    expect(st().project.name).toBe('Rose')
    expect(c.of('join')).toHaveLength(2)
  })
  it('sends its changes over rather than keeping them', () => {
    const { c, project } = link()
    st().update((p) => ({ ...p, layout: { ...p.layout, edgeTrim: 0.5 } }))
    vi.advanceTimersByTime(200)
    expect(c.of('edit')).toMatchObject([{ to: 'm', project: project.id, patch: { project: { layout: { edgeTrim: 0.5 } } } }])
    st().undo()
    expect(c.of('do').at(-1)!.what).toBe('undo')
    expect(st().project.layout.edgeTrim).toBe(0.5)
  })
  it('sends steps it doesn’t show to the main window', () => {
    const { c } = link()
    st().set({ mode: 'print' })
    st().set({ mode: 'check' })
    expect(st().mode).toBe('print')
    expect(c.of('do').map((m) => m.what)).toEqual(['check'])
  })
  it('looks again if the window it chose never answers', () => {
    const c = port()
    stop = beSecond('layout', c.p)
    c.hear({ t: 'here', from: 'gone', name: '', id: '', at: 1 })
    vi.advanceTimersByTime(2500)
    expect(c.of('who')).toHaveLength(2)
    c.hear({ t: 'here', from: 'm', name: '', id: '', at: 2 })
    vi.advanceTimersByTime(200)
    expect(c.of('join').at(-1)!.to).toBe('m')
  })
  it('looks for another when the main window closes', () => {
    const { c } = link()
    c.hear({ t: 'bye', from: 'm' })
    expect(useWindows.getState().linked).toBe(false)
    expect(c.of('who')).toHaveLength(2)
  })
})

it('a patch puts in what is new, takes out what is gone and keeps the rest as it was', () => {
  const a = { project: { ...newProject(), solder: 'x' as never }, library: [], motifs: [], selectedPiece: null }
  const { solder: _s, ...rest } = a.project
  const b = { ...a, project: { ...rest, name: 'New' } }
  const p = patchOf(a, b)!
  const out = applyPatch(a.project, p)
  expect(out).toEqual(b.project)
  expect(out.lines).toBe(a.project.lines)
  expect(patchOf(a, a)).toBeNull()
})
it('reads the view from the address, and the look from the computer', () => {
  expect(secondFromHash(secondHash('print'))).toBe('print')
  expect(secondFromHash('#second-draw')).toBeNull()
  expect(secondFromHash('')).toBeNull()
  expect([lookFor('auto', true), lookFor('auto', false), lookFor('rose', true)]).toEqual(['night', 'paper', 'rose'])
})
