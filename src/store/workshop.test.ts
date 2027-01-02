import { beforeEach, describe, expect, it } from 'vitest'
import { defaultChecks, newProject } from '../model/defaults'
import { defaultWorkshop } from '../model/workshop'
import type { GlassSheet, LeadLine } from '../model/types'
import { issuesOf } from './analysis'
import { faceLimit } from './meshReview'
import { useStore } from './store'

const S = () => useStore.getState()
const line = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const sheet = (width: number, height: number): GlassSheet => ({ id: 'g', name: 'Big', color: '#fff', type: 'cathedral', width, height, quantity: 5, grain: 'none' })
const kinds = () => issuesOf(S().project, S().library, S().workshop).map((i) => i.kind)

beforeEach(() => {
  S().set({ workshop: defaultWorkshop(), library: [sheet(40, 40)], settingsAt: null, mode: 'draw' })
  // two pieces, 12 × 6 each
  S().loadProject({ ...newProject('p', 12, 12), lines: [line('m', 0, 6, 12, 6)] })
})

describe('the workshop in the checks', () => {
  it('flags pieces over the biggest you can cut, with a line to split them, even where a sheet is big enough', () => {
    expect(kinds()).not.toContain('over-limit')
    S().setWorkshop({ maxPiece: { width: 10, height: 8 } })
    const over = issuesOf(S().project, S().library, S().workshop).filter((i) => i.kind === 'over-limit')
    expect(over).toHaveLength(2)
    expect(over[0].severity).toBe('error')
    expect(over[0].split).toBeDefined()
    expect(over[0].message).toContain('10" × 8"')
    S().setWorkshop({ maxPiece: { width: 8, height: 12 } })
    expect(kinds()).not.toContain('over-limit')
  })

  it('says a piece is too big once, and about the glass first', () => {
    S().set({ library: [sheet(4, 6)] })
    S().setWorkshop({ maxPiece: { width: 10, height: 8 } })
    expect(kinds().filter((k) => k === 'too-big')).toHaveLength(2)
    expect(kinds()).not.toContain('over-limit')
  })

  it('goes by the workshop’s limits until the project has its own', () => {
    expect(kinds()).not.toContain('narrow')
    S().setWorkshop({ checks: { ...defaultChecks(), minWidth: 7 } })
    expect(kinds()).toContain('narrow')
    S().update((p) => ({ ...p, checks: { ...defaultChecks(), own: true } }))
    expect(kinds()).not.toContain('narrow')
    S().undo()
    expect(kinds()).toContain('narrow')
  })

  it('leaves inside corners alone when you have a saw', () => {
    S().loadProject({ ...newProject('p', 12, 12), lines: [line('a', 6, 0, 6, 6), line('b', 6, 6, 12, 6)] })
    expect(kinds()).toContain('inside-corner')
    S().setWorkshop({ saw: true })
    expect(kinds()).not.toContain('inside-corner')
  })

  it('flags a panel bigger than the bench', () => {
    S().setWorkshop({ maxPanel: { width: 11, height: 30 } })
    expect(kinds()).toContain('panel-big')
    S().setWorkshop({ maxPanel: { width: 12, height: 30 } })
    expect(kinds()).not.toContain('panel-big')
  })

  it('limits modelled faces to the smaller of the sheet and the limit', () => {
    expect(faceLimit([sheet(4, 6)], null)).toEqual({ size: [6, 4], by: 'sheet' })
    expect(faceLimit([sheet(4, 6)], { width: 12, height: 12 })).toEqual({ size: [6, 4], by: 'sheet' })
    expect(faceLimit([sheet(4, 6)], { width: 5, height: 5 })).toEqual({ size: [5, 4], by: 'limit' })
  })
})

describe('the settings page', () => {
  it('isn’t a step in the timeline', () => {
    const { project, steps } = S()
    S().setWorkshop({ jigs: [90] })
    expect(S().project).toBe(project)
    expect(S().steps).toBe(steps)
  })

  it('closes when you go to a step, the one you were on included', () => {
    S().set({ settingsAt: 'jigs' })
    S().set({ projectsOpen: false })
    expect(S().settingsAt).toBe('jigs')
    S().set({ mode: 'draw' })
    expect(S().settingsAt).toBeNull()
  })

  it('moves the copper pen to a size you have', () => {
    S().set({ copperPen: { kind: 'wire', wire: 0.04, tape: 3 / 16 } })
    S().setWorkshop({ copper: { wire: [0.081, 0.032], tape: [1 / 2] } })
    expect(S().copperPen).toEqual({ kind: 'wire', wire: 0.032, tape: 1 / 2 })
  })
})
