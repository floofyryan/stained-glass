import { describe, expect, it } from 'vitest'
import { hangingLines } from '../geometry/hanging'
import { buildObject, defaultParams, faceAt } from '../geometry/object3d'
import { panelOf } from '../geometry/outline'
import { pointInShape } from '../geometry/polygon'
import { detectPieces } from '../geometry/regions'
import { defaultChecks, defaultLayout } from '../model/defaults'
import type { GlassSheet } from '../model/types'
import { deltaE, hexOfLab, labOfHex } from './color'
import { designFrom, facesLike, gridSize, readPicture, type DesignOptions, type PanelSize, type PictureDesign } from './design'
import { closestGlass } from './glass'
import { work } from './worker'

const checks = defaultChecks()
const sheet = (id: string, color: string, width = 24, height = 24, quantity = 1): GlassSheet => ({ id, name: id, color, type: 'cathedral', width, height, quantity, grain: 'none' })
const library = [sheet('white', '#f4f4f0'), sheet('red', '#c0202a'), sheet('green', '#3f7f3a'), sheet('blue', '#2f5fb0')]
const opts = (o: Partial<DesignOptions> = {}): DesignOptions => ({ pieces: 20, library, useGlass: true, splitBig: true, checks, layout: defaultLayout(), ...o })

/** A picture made from a colour for every place, x and y from 0 to 1. */
function paint(panel: PanelSize, at: (x: number, y: number) => string): Uint8ClampedArray {
  const { w, h } = gridSize(panel, checks.minWidth)
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = parseInt(at((x + 0.5) / w, (y + 0.5) / h).slice(1), 16)
      out.set([c >> 16, (c >> 8) & 255, c & 255, 255], (y * w + x) * 4)
    }
  return out
}
/** A red disc on white, over a green ground. */
const scene = (x: number, y: number) => (Math.hypot(x - 0.5, y - 0.35) < 0.2 ? '#c0202a' : y > 0.75 ? '#3f7f3a' : '#f4f4f0')
/** The same, only drawn in black outline. */
const drawn = (x: number, y: number) => (Math.abs(Math.hypot(x - 0.5, y - 0.35) - 0.2) < 0.008 || Math.abs(y - 0.75) < 0.008 || Math.abs(x - 0.5) + Math.abs(y - 0.87) < 0.008 ? '#101010' : '#ffffff')
const design = (panel: PanelSize, at: (x: number, y: number) => string, o: Partial<DesignOptions> = {}, read: { lines?: boolean; face?: number } = {}) => designFrom(readPicture(paint(panel, at), panel, checks.minWidth, read), opts(o))

/** Every line joined at both ends, and every piece closed. */
function expectSound(panel: PanelSize, d: PictureDesign) {
  const { lines: outline, folds } = panelOf(panel.width, panel.height, panel.shape)
  const r = detectPieces(panel.width, panel.height, [...folds, ...d.lines], { outline })
  expect(hangingLines(d.lines, r.looseEnds)).toEqual([])
  expect(r.gaps).toEqual([])
  expect(d.whole).toBe(true)
  expect(new Set(d.lines.map((l) => l.id)).size).toBe(d.lines.length)
}

describe('colours', () => {
  it('goes to Lab and back', () => {
    for (const c of ['#000000', '#ffffff', '#c0202a', '#2f5fb0', '#808080']) expect(hexOfLab(labOfHex(c))).toBe(c)
  })
  it('agrees with the published CIEDE2000 values', () => {
    expect(deltaE([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3)
    expect(deltaE([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 3)
    expect(deltaE([2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514])).toBeCloseTo(0.9082, 3)
  })
  it('picks the closest glass there is any of', () => {
    expect(closestGlass(labOfHex('#d03030'), library)?.glass.id).toBe('red')
    expect(closestGlass(labOfHex('#d03030'), library.map((g) => (g.id === 'red' ? { ...g, quantity: 0 } : g)))?.glass.id).not.toBe('red')
    expect(closestGlass(labOfHex('#d03030'), [])).toBeNull()
  })
})

describe('designs from pictures', () => {
  const panel = { width: 12, height: 16 }
  const at = (d: PictureDesign, x: number, y: number) => d.pieces.findIndex((p) => pointInShape({ x: x * panel.width, y: y * panel.height }, p.outer, p.holes))

  it('finds the shapes, joins them up and gives each its glass', () => {
    const d = design(panel, scene)
    expectSound(panel, d)
    expect(d.glass[at(d, 0.5, 0.35)]).toBe('red')
    expect(d.glass[at(d, 0.1, 0.9)]).toBe('green')
    expect(d.glass[at(d, 0.05, 0.05)]).toBe('white')
    expect(d.poor).toBe(0)
    // the disc sits inside the white, which no one could cut in one piece
    expect(d.pieces.every((p) => !p.holes.length)).toBe(true)
    expect(d.assignments).toHaveLength(d.pieces.length)
  })

  it('splits pieces only when they are too big for the glass', () => {
    const small = library.map((g) => ({ ...g, width: 6, height: 6 }))
    const split = design(panel, scene, { library: small })
    expectSound(panel, split)
    expect(split.issues.filter((i) => i.kind === 'too-big')).toEqual([])
    const left = design(panel, scene, { library: small, splitBig: false })
    expect(left.pieces.length).toBeLessThan(split.pieces.length)
    expect(left.issues.some((i) => i.kind === 'too-big')).toBe(true)
  })

  it('gives more pieces for more detail, and says when there are no more', () => {
    const many = (x: number, y: number) => library[(Math.floor(x * 6) + 2 * Math.floor(y * 8)) % 4].color
    const few = design(panel, many, { pieces: 6 })
    const lots = design(panel, many, { pieces: 48 })
    expectSound(panel, few)
    expectSound(panel, lots)
    expect(lots.pieces.length).toBeGreaterThan(few.pieces.length)
    expect(few.spent).toBe(false)
    expect(design(panel, scene, { pieces: 60 }).spent).toBe(true)
  })

  it('puts the lead on the lines of a line drawing, not on both sides of them', () => {
    const d = design(panel, drawn)
    expect(d.drawing).toBe(true)
    expectSound(panel, d)
    expect(design(panel, scene).drawing).toBe(false)
    // you can say it isn't one, and that still works
    expectSound(panel, design(panel, drawn, {}, { lines: false }))
    // the ink itself is no piece: nothing comes out black
    for (const c of d.colors) expect(labOfHex(c)[0]).toBeGreaterThan(80)
  })

  it('leaves out glass when asked, and counts poor matches when it chooses', () => {
    const plain = design(panel, scene, { useGlass: false })
    expect(plain.assignments).toEqual([])
    expect(plain.colors.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true)
    expect(design(panel, scene, { library: [library[3]] }).poor).toBeGreaterThan(0)
  })

  it('makes one piece of a blank picture', () => {
    const d = design(panel, () => '#ffffff', { splitBig: false })
    expect(d.pieces).toHaveLength(1)
    expect(d.lines).toEqual([])
  })

  it.each(['circle', 'oval', 'arch', 'gothic', 'hexagon'] as const)('fits a %s panel', (kind) => {
    const p: PanelSize = { width: 12, height: 12, shape: { kind } as PanelSize['shape'] }
    const d = design(p, scene)
    expect(d.pieces.length).toBeGreaterThan(3)
    expectSound(p, d)
  })

  it('repeats a picture on every matching face of a 3D object, and leaves the rest alone', () => {
    const { shape, width, height } = buildObject(defaultParams('lantern'))
    const object = shape.object!
    const face = object.faces.findIndex((_, i) => facesLike(object, i).length > 1)
    const like = facesLike(object, face)
    const p = { width, height, shape }
    const net = object.faces[face].net
    const [x0, x1, y0, y1] = [Math.min(...net.map((q) => q.x)), Math.max(...net.map((q) => q.x)), Math.min(...net.map((q) => q.y)), Math.max(...net.map((q) => q.y))]
    const d = design(p, (x, y) => scene((x * width - x0) / (x1 - x0), (y * height - y0) / (y1 - y0)), { splitBig: false }, { face })
    const count = like.map((f) => d.pieces.filter((pc) => faceAt(object, pc.label) === f).length)
    expect(count[0]).toBeGreaterThan(1)
    expect(new Set(count).size).toBe(1)
    expect(d.pieces.filter((pc) => !like.includes(faceAt(object, pc.label)))).toEqual([])
    expectSound(p, d)
  })
})

describe('the worker', () => {
  const panel = { width: 8, height: 8 }
  it('reads a picture once, then only needs its key', () => {
    const job = { key: 'a', panel, minWidth: checks.minWidth, opts: opts() }
    const first = work({ ...job, id: 1, rgba: paint(panel, scene) })
    expect(first.design?.pieces.length).toBeGreaterThan(2)
    expect(work({ ...job, id: 2 })).toEqual({ ...first, id: 2 })
  })
  it('says so when it has no picture', () => {
    expect(work({ id: 3, key: 'b', panel, minWidth: checks.minWidth, opts: opts() })).toEqual({ id: 3, error: 'No picture' })
  })
})
