import { describe, expect, it } from 'vitest'
import { checkPieces, redesigns } from '../geometry/checks'
import { signedArea } from '../geometry/polygon'
import { detectPieces } from '../geometry/regions'
import { cuttingPieces } from '../geometry/seams'
import { transformLine } from '../geometry/shapes'
import { cross, sub } from '../geometry/vec'
import { boughtClip, BOUGHT_KINDS, stillFits } from './bought'
import { defaultChecks, defaultLayout, defaultSeams } from './defaults'
import { edgesOf, letterText, LETTERS, lettering } from './letters'
import { STARTERS } from './starters'

/** as many as it is drawn with: one more or fewer means lines crossing or missing */
const PIECES: Record<string, number> = { heart: 2, star: 5, gem: 6, drop: 1, leaf: 2, tulip: 4, daisy: 7, rose: 6, lotus: 3, tree: 4, mushroom: 2, butterfly: 5, dragonfly: 6, bird: 4, fish: 3, sun: 9, moon: 2, boat: 3, fleur: 5, knot: 10 }

describe('starter shapes', () => {
  it.each(STARTERS.map((s) => [s.name, s] as const))('%s is closed and can be cut', (_n, s) => {
    const lines = s.lines.map((l) => transformLine(l, [1.6, 0, 0, 1.6, 8, 8], l.id))
    const r = detectPieces(16, 16, lines)
    expect(r.gaps).toEqual([])
    expect(r.looseEnds).toEqual([])
    expect(r.dangling).toEqual([])
    const mine = r.pieces.filter((p) => !p.edgeKinds.includes('border'))
    expect(mine).toHaveLength(PIECES[s.id])
    const cutting = cuttingPieces(mine, defaultSeams())
    const issues = checkPieces({ pieces: mine, cutting, assigned: new Map(), library: [], settings: defaultChecks(), layout: defaultLayout(), grainOf: () => 0 })
    expect(redesigns(issues).filter((x) => x.must)).toEqual([])
  })
})

describe('letters', () => {
  it.each(LETTERS.map((c) => [c]))('%s fills its cell with pieces that have no inside corners', (c) => {
    const t = lettering(c, 5)
    const all = [...t.on, ...t.off]
    for (const p of all) {
      const way = Math.sign(signedArea(p))
      p.forEach((q, i) => expect(cross(sub(p[(i + 1) % p.length], q), sub(p[(i + 2) % p.length], p[(i + 1) % p.length])) * way).toBeGreaterThan(-1e-9))
    }
    expect(all.reduce((a, p) => a + Math.abs(signedArea(p)), 0)).toBeCloseTo(t.width * 5)
    let n = 0
    const r = detectPieces(20, 20, edgesOf(all, () => `l${n++}`).map((l) => transformLine(l, [1, 0, 0, 1, 4, 4], l.id)))
    expect([r.gaps, r.looseEnds, r.dangling]).toEqual([[], [], []])
    expect(r.pieces.filter((p) => !p.edgeKinds.includes('border'))).toHaveLength(all.length)
  })
  it('takes ordinary typing', () => {
    expect(letterText("Zoë & Bob’s  №7")).toEqual({ text: "ZOE + BOB'S 7", missing: ['№'] })
  })
})

describe('bought pieces', () => {
  it.each(['foil', 'came'] as const)('leave room for exactly the glass bought, in %s', (method) => {
    const seams = { ...defaultSeams(), method }
    for (const k of BOUGHT_KINDS)
      for (const [width, height] of k.sizes) {
        const c = boughtClip({ ...k, width, height }, method === 'foil' ? seams.foilGap : seams.cameHeart)
        const r = detectPieces(12, 12, c.lines.map((l) => transformLine(l, [1, 0, 0, 1, 6, 6], l.id)))
        const p = r.pieces.find((q) => !q.edgeKinds.includes('border'))!
        const cut = cuttingPieces([p], seams)[0]
        const area = Math.abs(signedArea(cut.outline))
        expect(Math.abs(area - c.glass[0].ready!.area) / area).toBeLessThan(0.02)
        expect(stillFits(c.glass[0].ready!, area)).toBe(true)
        expect(stillFits(c.glass[0].ready!, area * 1.2)).toBe(false)
      }
  })
})
