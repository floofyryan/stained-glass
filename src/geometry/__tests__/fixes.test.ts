import { describe, expect, it } from 'vitest'
import type { LeadLine } from '../../model/types'
import { closeGaps, fixLooseEnd, symmetricPoints } from '../fixes'
import { panelOf } from '../outline'
import { detectPieces } from '../regions'
import { symmetricCopies, type Symmetry } from '../shapes'

let n = 0
const id = () => `f${n++}`
const radial4: Symmetry = { mode: 'radial', count: 4, mirror: false }
const panel = panelOf(12, 12)
const withCopies = (ls: LeadLine[], s: Symmetry) => [...ls, ...symmetricCopies(ls, s, 12, 12, [], id, panel)]
const detect = (ls: LeadLine[], p = panel) => detectPieces(p.width, p.height, ls, p.rect ? {} : { outline: p.lines })

describe('symmetric fixes', () => {
  it('finds each symmetric copy of a point once', () => {
    expect(symmetricPoints({ x: 6, y: 2 }, radial4, panel).length).toBe(4)
    expect(symmetricPoints({ x: 6, y: 6 }, radial4, panel).length).toBe(1)
    expect(symmetricPoints({ x: 3, y: 3 }, { mode: 'radial', count: 4, mirror: true }, panel).length).toBe(4)
  })

  it('extends every copy of a short spoke when one is fixed', () => {
    // a ring, and spokes from it that stop short of the edge (loose ends)
    const ring = withCopies([{ id: 'r', p0: { x: 4, y: 4 }, p1: { x: 8, y: 4 } }], radial4)
    const spokes = withCopies([{ id: 's', p0: { x: 6, y: 4 }, p1: { x: 6, y: 2 } }], radial4)
    const lines = [...ring, ...spokes]
    const before = detect(lines)
    expect(before.looseEnds.length).toBe(4)
    const fixed = fixLooseEnd(lines, before.looseEnds, { x: 6, y: 2 }, 'extend', radial4, panel, id)
    const after = detect(fixed)
    expect(after.looseEnds.length + after.gaps.length).toBe(0)
    expect(after.pieces.length).toBe(1 + 4)
  })

  it('with symmetry off only the clicked end is fixed', () => {
    const ring = withCopies([{ id: 'r', p0: { x: 4, y: 4 }, p1: { x: 8, y: 4 } }], radial4)
    const spokes = withCopies([{ id: 's', p0: { x: 6, y: 4 }, p1: { x: 6, y: 2 } }], radial4)
    const lines = [...ring, ...spokes]
    const fixed = fixLooseEnd(lines, detect(lines).looseEnds, { x: 6, y: 2 }, 'extend', null, panel, id)
    expect(detect(fixed).looseEnds.length).toBe(3)
  })

  it('trims every copy of an overshooting line back to the crossing', () => {
    const ring = withCopies([{ id: 'r', p0: { x: 4, y: 4 }, p1: { x: 8, y: 4 } }], radial4)
    // a line from the edge that crosses the ring and pokes 1 in into the middle
    const pokes = withCopies([{ id: 'p', p0: { x: 5, y: 0 }, p1: { x: 5, y: 5 } }], radial4)
    const lines = [...ring, ...pokes]
    const before = detect(lines)
    expect(before.looseEnds.length + before.gaps.length).toBe(4)
    const ends = [...before.looseEnds, ...before.gaps.map((g) => g.at)]
    const fixed = fixLooseEnd(lines, ends, { x: 5, y: 5 }, 'trim', radial4, panel, id)
    const after = detect(fixed)
    expect(after.looseEnds.length + after.gaps.length).toBe(0)
    // the trimmed line now stops on the ring
    expect(fixed.find((l) => l.id === 'p')!.p1.y).toBeCloseTo(4, 6)
  })

  it('removes a stray line that meets nothing', () => {
    const lines: LeadLine[] = [{ id: 'x', p0: { x: 3, y: 3 }, p1: { x: 5, y: 5 } }]
    const fixed = fixLooseEnd(lines, detect(lines).looseEnds, { x: 5, y: 5 }, 'trim', null, panel, id)
    expect(fixed.length).toBe(0)
  })

  it('closes the same gap at every mirrored position', () => {
    const s: Symmetry = { mode: 'mirror-xy', count: 2, mirror: false }
    const frame = withCopies([{ id: 'h', p0: { x: 0, y: 3 }, p1: { x: 6, y: 3 } }], s)
    // lines that stop 1/8 in short of the frame
    const near = withCopies([{ id: 'v', p0: { x: 3, y: 0 }, p1: { x: 3, y: 2.875 } }], s)
    const lines = [...frame, ...near]
    const before = detect(lines)
    expect(before.gaps.length).toBe(4)
    const fixed = closeGaps(lines, before.gaps, before.gaps[0].at, s, panel)
    expect(detect(fixed).gaps.length).toBe(0)
  })

  it('extends a loose end to a circular panel edge', () => {
    const circle = panelOf(12, 12, { kind: 'oval' })
    const lines: LeadLine[] = [
      { id: 'a', p0: { x: 0, y: 6 }, p1: { x: 12, y: 6 } },
      { id: 'b', p0: { x: 8, y: 6 }, p1: { x: 9, y: 4 } },
    ]
    const det = detect(lines, circle)
    expect(det.looseEnds.length).toBe(1)
    const fixed = fixLooseEnd(lines, det.looseEnds, det.looseEnds[0], 'extend', null, circle, id)
    const after = detect(fixed, circle)
    expect(after.looseEnds.length + after.gaps.length).toBe(0)
    expect(after.pieces.length).toBe(3)
  })
})
