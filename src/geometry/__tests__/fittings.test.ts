import { beforeEach, describe, expect, it } from 'vitest'
import { newProject } from '../../model/defaults'
import type { Fitting, Project } from '../../model/types'
import { exportProject, parseImport, readProject } from '../../model/fileFormat'
import { applyObject, applyShape } from '../../store/features'
import { useStore } from '../../store/store'
import { patternDrawing, withOverhang } from '../../print/layout'
import { FITTING_KINDS, FITTINGS, fittingShapes, fittingTotals, onFitting, placedShapes, refitFittings, repeatFittings, seat } from '../fittings'
import { buildObject, defaultParams } from '../object3d'
import { objectJoints } from '../assembly'
import { panelOf } from '../outline'
import { pointInPolygon } from '../polygon'

const rect = panelOf(10, 8, undefined)
let n = 0
const id = () => `f${++n}`
const f = (o: Partial<Fitting>): Fitting => ({ id: id(), kind: 'ring', at: { x: 5, y: 0 }, angle: 0, size: 0.375, ...o })
const sym = (mode: string) => ({ ...useStore.getState().symmetry, mode }) as never
const panel = (): Project => ({ ...newProject(), width: 10, height: 8 })
const box = () => {
  const { shape, width, height } = buildObject(defaultParams('box'))
  return { o: shape.object!, p: { ...newProject(), width, height, shape } as Project, panel: panelOf(width, height, shape) }
}

describe('where hardware goes', () => {
  it('turns edge pieces to face out of each side', () => {
    expect(seat('ring', 0.375, { x: 5, y: 0.1 }, rect, 0.3)).toEqual({ at: { x: 5, y: 0 }, angle: 0 })
    expect(seat('ring', 0.375, { x: 9.9, y: 4 }, rect, 0.3)).toEqual({ at: { x: 10, y: 4 }, angle: 90 })
    expect(seat('foot', 0.375, { x: 3, y: 7.9 }, rect, 0.3)).toEqual({ at: { x: 3, y: 8 }, angle: 180 })
    expect(seat('hook', 0.75, { x: 0.1, y: 4 }, rect, 0.3)).toEqual({ at: { x: 0, y: 4 }, angle: -90 })
  })
  it('keeps a hinge on its edge from end to end', () => {
    expect(seat('hinge', 2, { x: 0.1, y: 0.05 }, rect, 0.3).at).toEqual({ x: 1, y: 0 })
    expect(seat('hinge', 3, { x: 0.05, y: 7.9 }, rect, 0.3).at).toEqual({ x: 0, y: 6.5 })
  })
  it('leaves other pieces where they are put, but always on the panel', () => {
    expect(seat('gem', 0.75, { x: 5, y: 0.1 }, rect, 0.3).at).toEqual({ x: 5, y: 0.1 })
    expect(seat('gem', 0.75, { x: 5, y: -3 }, rect, 0.3).at).toEqual({ x: 5, y: 0 })
    expect(seat('ring', 0.375, { x: 12, y: 4 }, rect, 0.3)).toEqual({ at: { x: 10, y: 4 }, angle: 90 })
    expect(seat('ring', 0.375, { x: 5, y: 4 }, rect, 0.3).at).toEqual({ x: 5, y: 4 })
  })
  it('follows a curved edge', () => {
    const oval = panelOf(10, 10, { kind: 'oval' })
    const s = seat('ring', 0.375, { x: 8.7, y: 1.3 }, oval, 0.3)
    expect(Math.hypot(s.at.x - 5, s.at.y - 5)).toBeCloseTo(5, 1)
    expect(s.angle).toBeGreaterThan(35)
    expect(s.angle).toBeLessThan(55)
  })
  it('can be clicked on what is drawn', () => {
    expect(onFitting(f({}), { x: 5, y: -0.2 }, 0.02)).toBe(true)
    expect(onFitting(f({}), { x: 5, y: 1 }, 0.02)).toBe(false)
    expect(onFitting(f({ at: { x: 10, y: 4 }, angle: 90 }), { x: 10.3, y: 4 }, 0.02)).toBe(true)
  })
  it.each(FITTING_KINDS)('draws a %s at every size it is sold in', (kind) => {
    for (const { size } of FITTINGS[kind].sizes) for (const s of fittingShapes(kind, size)) expect(s.pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.hypot(p.x, p.y) < size + 0.6)).toBe(true)
  })
})

describe('hardware and the design', () => {
  it('repeats with symmetry, facing the right way', () => {
    const r = repeatFittings([f({ at: { x: 2, y: 0 } })], sym('mirror-xy'), rect, undefined, [], id)
    expect(r.map((x) => [x.at.x, x.at.y, Math.abs(x.angle)])).toEqual(expect.arrayContaining([[8, 0, 0], [2, 8, 180], [8, 8, 180]]))
    expect(r).toHaveLength(3)
    // in the middle its own copy would be on top of it
    expect(repeatFittings([f({})], sym('mirror-x'), rect, undefined, [], id)).toEqual([])
  })
  it('stays on its edge when the panel changes', () => {
    const r = refitFittings([f({ at: { x: 10, y: 4 }, angle: 90 }), f({ at: { x: 3, y: 8 }, angle: 180, kind: 'foot' }), f({ kind: 'gem', at: { x: 9, y: 4 } })], rect, panelOf(6, 12, undefined))
    expect(r.map((x) => [x.kind, x.at.x, x.at.y])).toEqual([['ring', 6, 4], ['foot', 3, 12]])
    const p = { ...panel(), fittings: [f({})] }
    const q = applyShape(p, { kind: 'oval' }) as Project
    expect(q.fittings![0].at.x).toBeCloseTo(5)
    expect(q.fittings![0].at.y).toBeCloseTo(0)
  })
  it('counts what to buy', () => {
    expect(fittingTotals([f({}), f({}), f({ size: 0.5 }), f({ kind: 'hinge', size: 1.5 })])).toEqual([{ kind: 'hinge', size: 1.5, count: 1 }, { kind: 'ring', size: 0.375, count: 2 }, { kind: 'ring', size: 0.5, count: 1 }])
  })
  it('is drawn on the pattern, with room for what sticks out', () => {
    const shapes = placedShapes([f({})])
    const d = patternDrawing({ width: 10, height: 8, lines: [], fittings: shapes, pieces: [], cutting: [], assigned: new Map(), library: [], leadWidth: 0.1 }, { tint: false, glassNames: false, grain: false })
    const w = withOverhang(d, shapes)
    expect(d.height).toBe(8)
    expect(w.width).toBe(10)
    expect(w.height).toBeGreaterThan(8.3)
    expect(w.prims).toHaveLength(d.prims.length)
  })
})

describe('hardware on a 3D object', () => {
  it('puts the other half of a hinge on the face across the edge', () => {
    const { o, panel } = box()
    for (const j of objectJoints(o)) {
      if (j.b === null) continue
      for (const [face, i, other] of [[j.a, j.ai, j.b], [j.b, j.bi!, j.a]] as const) {
        const net = o.faces[face].net
        const [a, b] = [net[i], net[(i + 1) % net.length]]
        const c = net.reduce((s, q) => ({ x: s.x + q.x / net.length, y: s.y + q.y / net.length }), { x: 0, y: 0 })
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        // put down just inside the face
        const s = seat('hinge', 1.5, { x: m.x + (c.x - m.x) * 0.02, y: m.y + (c.y - m.y) * 0.02 }, panel, 0.3)
        const shapes = placedShapes([{ id: 'h', kind: 'hinge', size: 1.5, ...s }], o)
        const leaves = shapes.filter((x) => x.fill === 'metal')
        expect(leaves.map((x) => x.face).sort()).toEqual([face, other].sort())
        for (const l of leaves) {
          const mid = l.pts.reduce((q, r) => ({ x: q.x + r.x / 4, y: q.y + r.y / 4 }), { x: 0, y: 0 })
          expect(pointInPolygon(mid, o.faces[l.face].net)).toBe(true)
        }
      }
    }
  })
  it('stays on the same edge when the box changes size', () => {
    const { p, panel, o } = box()
    const net = o.faces[1].net
    const i = panel.lines.findIndex((l) => net.some((q) => Math.hypot(q.x - l.p0.x, q.y - l.p0.y) < 1e-6))
    const l = panel.lines[i]
    const s = seat('foot', 0.375, { x: (l.p0.x + l.p1.x) / 2, y: (l.p0.y + l.p1.y) / 2 }, panel, 0.3)
    const r = applyObject({ ...p, fittings: [{ id: 'x', kind: 'foot', size: 0.375, ...s }] }, { ...o.params, width: 9 } as never) as Project
    expect(r.fittings).toHaveLength(1)
    const to = panelOf(r.width, r.height, r.shape)
    expect(seat('foot', 0.375, r.fittings![0].at, to, 0.3).at.x).toBeCloseTo(r.fittings![0].at.x, 2)
    expect(seat('foot', 0.375, r.fittings![0].at, to, 0.3).at.y).toBeCloseTo(r.fittings![0].at.y, 2)
  })
})

describe('hardware in a project', () => {
  beforeEach(() => {
    useStore.getState().loadProject(panel())
    useStore.getState().set({ mode: 'accessories', symmetry: sym('off') })
  })
  it('adds, repeats and removes as steps in the timeline', () => {
    const st = useStore.getState
    st().set({ symmetry: sym('mirror-x') })
    const one = st().addFitting({ kind: 'hinge', size: 1.5, at: { x: 2, y: 0 }, angle: 0 })
    expect(st().project.fittings).toHaveLength(2)
    expect(st().steps[st().steps.length - 1]).toMatchObject({ label: 'Added 2 hinges', kind: 'fitting' })
    st().deleteAccessories([one])
    expect(st().project.fittings).toHaveLength(1)
    expect(st().steps[st().steps.length - 1].label).toBe('Removed hinge')
    st().undo()
    st().undo()
    expect(st().project.fittings ?? []).toEqual([])
    st().redo()
    expect(st().project.fittings).toHaveLength(2)
  })
  it('is kept in saved files, and repaired when it is broken', () => {
    const p = { ...panel(), fittings: [f({ kind: 'gem', color: '#ff0000', at: { x: 5, y: 4 } })] }
    const back = parseImport(JSON.stringify(exportProject(p, [])))
    expect(back.kind === 'project' && back.project.fittings).toEqual(p.fittings)
    const bad = readProject({ ...p, fittings: [{ kind: 'anchor', at: { x: 1, y: 1 } }, { kind: 'ring' }, { kind: 'ring', at: { x: 1, y: 0 }, size: -4, angle: 'up' }] })
    expect(bad.fittings).toMatchObject([{ kind: 'ring', at: { x: 1, y: 0 }, size: 0.1, angle: 0 }])
  })
})
