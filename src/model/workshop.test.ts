import { describe, expect, it } from 'vitest'
import { COPPER_SIZES } from '../geometry/copper'
import { angleGroups } from '../geometry/assembly'
import { buildObject, defaultParams } from '../geometry/object3d'
import { defaultChecks, newProject } from './defaults'
import { parseImport, readProject, readWorkshop } from './fileFormat'
import { checksOf, copperChoices, defaultWorkshop, jigFor, jigText, within } from './workshop'

const shop = (over: Partial<ReturnType<typeof defaultWorkshop>> = {}) => ({ ...defaultWorkshop(), ...over })
const file = (x: unknown) => JSON.parse(JSON.stringify(x))

describe('finding a jig for a joint', () => {
  it('takes a fixed jig within its play, and no further', () => {
    const w = shop({ jigs: [90, 120], play: 2 })
    expect(jigFor(90, w)).toEqual({ kind: 'fixed', jig: 90, outside: false })
    expect(jigFor(91.9, w)).toMatchObject({ kind: 'fixed', jig: 90 })
    expect(jigFor(93.4, w)).toEqual({ kind: 'none', nearest: 90 })
    expect(jigFor(118, w)).toMatchObject({ jig: 120 })
  })

  it('sets an adjustable jig sooner than make do with a near one, but not sooner than use an exact one', () => {
    const w = shop({ jigs: [90], adjustable: { from: 45, to: 100 } })
    expect(jigText(jigFor(90, w))).toBe('90° jig')
    expect(jigText(jigFor(91, w))).toBe('adjustable at 91°')
    expect(jigFor(100, w)).toMatchObject({ kind: 'adjustable' })
    expect(jigFor(101, w)).toEqual({ kind: 'none', nearest: 90 })
  })

  it('holds an inward corner from the outside, and needs nothing for a flat joint', () => {
    const w = shop({ jigs: [90] })
    expect(jigText(jigFor(270, w))).toBe('90° jig, outside')
    expect(jigFor(180, shop())).toEqual({ kind: 'flat' })
  })

  it('matches the joints of a real object', () => {
    const angles = angleGroups(buildObject(defaultParams('box')).shape.object!)
    expect(angles.length).toBeGreaterThan(0)
    expect(angles.every((g) => jigFor(g.angle, shop({ jigs: [90] })).kind === 'fixed')).toBe(true)
    expect(angles.every((g) => jigFor(g.angle, shop({ jigs: [60] })).kind === 'none')).toBe(true)
  })
})

describe('limits', () => {
  it('fits a size either way round', () => {
    expect(within(36, 24, { width: 24, height: 36 })).toBe(true)
    expect(within(36, 25, { width: 24, height: 36 })).toBe(false)
    expect(within(500, 500, null)).toBe(true)
  })

  it('come from the workshop unless the project has its own', () => {
    const w = shop({ checks: { ...defaultChecks(), minWidth: 1 } })
    expect(checksOf(newProject(), w).minWidth).toBe(1)
    expect(checksOf({ checks: { ...defaultChecks(), own: true } }, w).minWidth).toBe(defaultChecks().minWidth)
  })

  it('of an older project count as its own only if somebody changed them', () => {
    expect(readProject(file({ ...newProject(), checks: defaultChecks() })).checks).toBeUndefined()
    expect(readProject(file({ ...newProject(), checks: { ...defaultChecks(), minArea: 2 } })).checks).toEqual({ ...defaultChecks(), minArea: 2, own: true })
    // chosen on purpose, even though they are the usual ones
    const own = { ...defaultChecks(), own: true as const }
    expect(readProject(file({ ...newProject(), checks: own })).checks).toEqual(own)
  })
})

describe('copper you have', () => {
  it('offers only those sizes, and all of them when there are none', () => {
    const w = shop({ copper: { wire: [0.04], tape: [] } })
    expect(copperChoices(w, 'wire').map((s) => s.label)).toEqual(['18 gauge'])
    expect(copperChoices(w, 'tape')).toEqual(COPPER_SIZES.tape)
  })
})

describe('reading saved settings', () => {
  it('gives back what was saved', () => {
    const w = shop({ jigs: [45, 90, 104.5], adjustable: { from: 60, to: 150 }, play: 1, maxPiece: { width: 10, height: 8 }, saw: true, minJoint: 45, maxPanel: { width: 24, height: 36 }, copper: { wire: [0.04], tape: [5 / 32] }, print: { paper: 'a4', overlap: 0.75, glassNames: false, grain: false, tint: true }, seams: { method: 'came', foilGap: 0.03, cameHeart: 0.05, borderInset: 0.1 } })
    expect(readWorkshop(file(w))).toEqual(w)
  })

  it('puts anything broken or missing back to the usual', () => {
    expect(readWorkshop('nonsense')).toEqual(defaultWorkshop())
    expect(readWorkshop({})).toEqual(defaultWorkshop())
    const w = readWorkshop({ jigs: [120, 'x', 90, 90, 400, null], adjustable: { from: 150, to: 60 }, maxPiece: { width: 5 }, minJoint: 900, copper: { wire: [0.04, 7] } })
    expect(w.jigs).toEqual([90, 120])
    expect(w.adjustable).toEqual({ from: 60, to: 150 })
    expect(w.maxPiece).toBeNull()
    expect(w.minJoint).toBe(90)
    expect(w.copper.wire).toEqual([0.04])
  })

  it('opens a backup from before there were settings', () => {
    expect(parseImport(JSON.stringify({ app: 'glass-studio', version: 1, kind: 'backup', projects: [], library: [] }))).toEqual({ kind: 'backup', projects: [], library: [] })
  })
})

it('starts a new project with the workshop’s seams and sheet settings, as a copy', () => {
  const w = shop({ seams: { ...defaultWorkshop().seams, method: 'came' } })
  const p = newProject('x', 5, 5, w)
  expect(p.seams).toEqual(w.seams)
  expect(p.seams).not.toBe(w.seams)
  expect(p).not.toHaveProperty('workshop')
  expect(p).not.toHaveProperty('jigs')
})
