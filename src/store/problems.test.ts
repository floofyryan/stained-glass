import { beforeEach, describe, expect, it } from 'vitest'
import { newProject } from '../model/defaults'
import { readProject } from '../model/fileFormat'
import type { LeadLine } from '../model/types'
import { acceptFix, declineFix, problemsOf, reviewIn, showProblem } from './problems'
import { useStore } from './store'

const line = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const st = () => useStore.getState()
const now = () => problemsOf(st(), 'draw')

beforeEach(() => {
  st().loadProject({ ...newProject('p', 12, 12), lines: [line('m', 0, 6, 12, 6), line('a', 2, 0, 2, 3), line('b', 5, 0, 5, 3), line('c', 8, 0, 8, 3)] })
  st().set({ mode: 'draw', symmetry: { ...st().symmetry, mode: 'off' } })
})

describe('accepting and declining', () => {
  it('fixes one problem and moves to the next', () => {
    const { left } = now()
    expect(left).toHaveLength(3)
    showProblem(left[0], left)
    acceptFix(left[0], left[0].fixes()[0], left)
    expect(now().left).toHaveLength(2)
    expect(st().review).toMatchObject({ key: left[1].key, yes: 1, no: 0 })
    expect(st().steps.at(-1)?.label).toMatch(/hanging line/)
  })

  it('leaves a declined one alone, without a step, and keeps it so through undo and a save', () => {
    const { left } = now()
    const steps = st().steps.length
    showProblem(left[0], left)
    declineFix(left[0], left)
    expect(st().steps).toHaveLength(steps)
    expect(st().project.lines).toHaveLength(4)
    expect(now().left.map((p) => p.key)).toEqual([left[1].key, left[2].key])
    const next = now().left
    acceptFix(next[0], next[0].fixes()[0], next)
    st().undo()
    expect(now().declined.map((p) => p.key)).toEqual([left[0].key])
    expect(readProject(JSON.parse(JSON.stringify(st().project))).declined).toEqual([left[0].key])
    st().decline([left[0].key], false)
    expect(now().left).toHaveLength(3)
  })

  it('says when there is nothing left', () => {
    for (let i = 0; i < 3; i++) {
      const { left } = now()
      if (i === 0) showProblem(left[0], left)
      if (i === 1) declineFix(left[0], left)
      else acceptFix(left[0], left[0].fixes()[0], left)
    }
    expect(st().review).toMatchObject({ key: '', yes: 2, no: 1 })
  })

  it('opens again on one you left, when a later step sends you to it', () => {
    st().decline(now().all.map((p) => p.key))
    st().set({ mode: 'print' })
    reviewIn('draw')
    expect(st().mode).toBe('draw')
    expect(st().review?.key).toBe(now().left[0].key)
  })
})
