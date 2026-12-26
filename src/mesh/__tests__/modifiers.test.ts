import { describe, expect, it } from 'vitest'
import { buildObject, defaultParams } from '../../geometry/object3d'
import type { Mesh } from '../../model/types'
import { edges } from '../mesh'
import { evalModifiers, newModifier } from '../modifiers'
import { cube, primitive } from '../shapes'
import { moveVerts } from '../ops'
import { vmean } from '../v3'

const closed = (m: Mesh) => [...edges(m).values()].every((e) => e.faces.length === 2)
const rightHalf = (m: Mesh): Mesh => ({ ...m, faces: m.faces.filter((f) => vmean(f.loop.map((v) => m.verts[v]))[0] > 1e-4) })

describe('live modifiers', () => {
  it('a mirrored half box is a whole closed box', () => {
    // a box cut down the middle: split it by moving its left corners to x = 0 and keeping the right half
    const c = cube(4, 4, 4)
    const left = c.verts.map((p, i) => (p[0] < 0 ? i : -1)).filter((i) => i >= 0)
    const half = moveVerts(c, left, (p) => [0, p[1], p[2]])
    const kept = rightHalf({ ...half, faces: half.faces.filter((f) => f.loop.some((v) => half.verts[v][0] > 0)) })
    const out = evalModifiers(kept, [newModifier('mirror')])
    expect(closed(out)).toBe(true)
    expect(out.faces.length).toBe(c.faces.length + 4) // the four sides that crossed the middle are now in two
  })

  it('mirroring a whole symmetric shape changes nothing', () => {
    const c = cube(4, 4, 4)
    expect(evalModifiers(c, [newModifier('mirror')]).faces.length).toBe(c.faces.length)
  })

  it('a turned-off modifier does nothing', () => {
    const c = cube(4, 4, 4)
    const mod = { ...newModifier('radial'), on: false }
    expect(evalModifiers(c, [mod])).toBe(c)
  })

  it('one slice of a lampshade repeated round is the whole shade, and edits follow', () => {
    const shade = primitive('frustum')
    const n = new Set(shade.faces.map((f) => { const c = vmean(f.loop.map((v) => shade.verts[v])); return Math.hypot(c[0], c[2]) < 1e-3 ? null : Math.round(Math.atan2(c[2], c[0]) * 57.3) }).filter((x) => x !== null)).size
    const half = Math.PI / n
    const slice: Mesh = { ...shade, faces: shade.faces.filter((f) => { const c = vmean(f.loop.map((v) => shade.verts[v])); const a = Math.atan2(c[2], c[0]); return Math.hypot(c[0], c[2]) > 1e-3 && a >= -half - 1e-6 && a < half - 1e-6 }) }
    const mod = { ...newModifier('radial'), count: n } as ReturnType<typeof newModifier>
    const out = evalModifiers(slice, [mod])
    const sides = shade.faces.filter((f) => { const c = vmean(f.loop.map((v) => shade.verts[v])); return Math.hypot(c[0], c[2]) > 1e-3 }).length
    expect(out.faces.length).toBe(sides)
    // the copies are joined along their edges
    const open = [...edges(out).values()].filter((e) => e.faces.length === 1).length
    const openSlice = [...edges(slice).values()].filter((e) => e.faces.length === 1).length
    expect(open).toBeLessThan(openSlice * n)
    // the object built from it carries the copies
    const params = { ...defaultParams('mesh'), kind: 'mesh' as const, mesh: slice, modifiers: [mod] }
    expect(buildObject(params).shape.object?.faces.length).toBe(sides)
  })

  it('a row of copies', () => {
    const c = cube(2, 2, 2)
    const out = evalModifiers(c, [{ ...newModifier('linear'), count: 3, gap: 0.5 } as ReturnType<typeof newModifier>])
    expect(out.faces.length).toBe(18)
  })
})
