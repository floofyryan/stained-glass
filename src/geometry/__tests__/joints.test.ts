import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../../model/samples'
import type { LeadLine } from '../../model/types'
import { bendTwins, disconnect, dragAlone, dragJoint, dragLines, endTowards, keepGlass, networkOf, pullEnd, twinsOf } from '../joints'
import { symmetryTransforms, type Symmetry } from '../shapes'
import { panelOf } from '../outline'
import { assignmentsByPiece, detectPieces } from '../regions'

const L = (id: string, x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id, p0: { x: x0, y: y0 }, p1: { x: x1, y: y1 } })
const edge = panelOf(10, 10).lines
const get = (ls: LeadLine[], id: string) => ls.find((l) => l.id === id)!
const near = (p: { x: number; y: number }, x: number, y: number) => {
  expect(p.x).toBeCloseTo(x, 5)
  expect(p.y).toBeCloseTo(y, 5)
}
const open = (ls: LeadLine[]) => {
  const d = detectPieces(10, 10, ls)
  return d.dangling.length + d.gaps.length + d.looseEnds.length
}
// a sideways H: an upright from top to bottom, with a line touching it on each side
const H = [L('m', 5, 0, 5, 10), L('l', 0, 3, 5, 3), L('r', 5, 6, 10, 6)]

describe('dragging lines', () => {
  it('lines that touch it stretch and shrink, and nothing comes open', () => {
    const out = dragLines(networkOf(H, edge), ['m'], { x: 2, y: 0 })
    near(get(out, 'm').p0, 7, 0)
    near(get(out, 'l').p1, 7, 3)
    near(get(out, 'l').p0, 0, 3)
    near(get(out, 'r').p0, 7, 6)
    expect(open(out)).toBe(0)
    expect(detectPieces(10, 10, out).pieces).toHaveLength(4)
  })

  it('sideways only: a line held at both ends does not slide off the panel', () => {
    const out = dragLines(networkOf(H, edge), ['m'], { x: 1, y: 2 })
    near(get(out, 'm').p0, 6, 0)
    near(get(out, 'm').p1, 6, 10)
    near(get(out, 'l').p1, 6, 3)
  })

  it('a slanted line keeps its direction as it follows', () => {
    const out = dragLines(networkOf([L('m', 5, 0, 5, 10), L('s', 0, 0, 5, 5)], edge), ['m'], { x: 2, y: 0 })
    near(get(out, 's').p1, 7, 7)
  })

  it('a line between two others slides along both', () => {
    const lines = [L('a', 2, 0, 2, 10), L('b', 8, 0, 8, 10), L('x', 2, 4, 8, 4)]
    const out = dragLines(networkOf(lines, edge), ['x'], { x: 1, y: 2 })
    near(get(out, 'x').p0, 2, 6)
    near(get(out, 'x').p1, 8, 6)
    expect(get(out, 'a')).toEqual(lines[0])
  })

  it('corners it shares go with it', () => {
    const out = dragLines(networkOf([L('a', 0, 5, 4, 5), L('b', 4, 5, 6, 5), L('c', 6, 5, 10, 5)], edge), ['b'], { x: 0, y: -2 })
    near(get(out, 'a').p1, 4, 3)
    near(get(out, 'c').p0, 6, 3)
    near(get(out, 'a').p0, 0, 5)
  })

  it('moving a corner brings along what rests partway on its lines', () => {
    const lines = [L('a', 0, 5, 5, 5), L('b', 5, 5, 10, 5), L('t', 2.5, 5, 2.5, 10)]
    const net = networkOf(lines, edge)
    const out = dragJoint(net, net.at.get('a p1')!, { x: 5, y: 3 })
    near(get(out, 't').p0, 2.5, 4)
    expect(open(out)).toBe(0)
  })

  it('no sample comes open when any one of its lines is nudged', () => {
    for (const s of SAMPLES.slice(0, 4)) {
      const p = s.make()
      const panel = panelOf(p.width, p.height, p.shape)
      const o = panel.rect ? {} : { outline: panel.lines }
      const net = networkOf(p.lines, panel.lines)
      p.lines.slice(0, 30).forEach((l) => {
        const d = detectPieces(p.width, p.height, dragLines(net, [l.id], { x: 0.06, y: 0.04 }), o)
        expect(d.dangling.length + d.gaps.length + d.looseEnds.length, `${p.name} ${l.id}`).toBe(0)
      })
    }
  })

  it('a piece keeps its glass when a line is dragged over the point that held it', () => {
    const g = [{ id: 'g1', seed: { x: 5.5, y: 3 }, glassId: 'red' }, { id: 'g2', seed: { x: 1, y: 1 }, glassId: 'blue' }]
    const out = dragLines(networkOf(H, edge), ['m'], { x: 3, y: 0 })
    const [a, b] = [detectPieces(10, 10, H).pieces, detectPieces(10, 10, out).pieces]
    const kept = keepGlass(g, { pieces: a, lines: H }, { pieces: b, lines: out })
    const by = assignmentsByPiece(b, kept)
    const at = (x: number, y: number) => by.get(b.find((p) => Math.min(...p.outer.map((q) => Math.hypot(q.x - x, q.y - y))) < 1e-6 && p.label.x > 8 === x > 8)!.id)?.glassId
    expect(at(10, 0)).toBe('red')
    expect(at(0, 0)).toBe('blue')
  })
})

describe('disconnecting', () => {
  const star = [L('a', 5, 5, 0, 5), L('b', 5, 5, 10, 5), L('c', 5, 5, 5, 0)]
  it('opens a joint so that every end is separate', () => {
    const out = disconnect(networkOf(star, edge), ['a', 'b', 'c'])
    near(get(out, 'a').p0, 4.75, 5)
    near(get(out, 'b').p0, 5.25, 5)
    near(get(out, 'c').p0, 5, 4.75)
    near(get(out, 'a').p1, 0, 5) // still on the panel's edge
    expect(networkOf(out, edge).joints.every((j) => j.ends.length === 1)).toBe(true)
  })

  it('frees one line from what it touches and from what touches it', () => {
    const out = disconnect(networkOf(H, edge), ['m'])
    near(get(out, 'l').p1, 4.75, 3)
    near(get(out, 'r').p0, 5.25, 6)
    expect(get(out, 'm')).toEqual(H[0])
    near(get(disconnect(networkOf(H, edge), ['l']), 'l').p1, 4.75, 3)
  })

  it('pulls out the line that runs the way you pull', () => {
    const net = networkOf(star, edge)
    const k = net.at.get('a p0')!
    expect(endTowards(net, k, { x: -1, y: 0.2 }).id).toBe('a')
    expect(endTowards(net, k, { x: 0, y: -1 }).id).toBe('c')
    const out = pullEnd(star, 'c', 'p0', { x: 6, y: 3 })
    near(get(out, 'c').p0, 6, 3)
    expect(get(out, 'a')).toEqual(star[0])
  })
})

describe('with symmetry on', () => {
  const maps = (s: Partial<Symmetry>) => () => symmetryTransforms({ mode: 'mirror-x', count: 6, mirror: false, ...s }, { x: 5, y: 5 })
  const lr = maps({})
  // two uprights, mirror images, with a crossbar between them; the second is drawn the other way up
  const pair = [L('a', 3, 0, 3, 10), L('b', 7, 10, 7, 0), L('x', 3, 4, 7, 4), L('s', 0, 6, 3, 6), L('t', 7, 6, 10, 6)]

  it('the matching line moves the opposite way, and all stays closed', () => {
    const net = networkOf(pair, edge)
    const out = dragLines(net, ['a'], { x: -1, y: 0 }, twinsOf(net, ['a'], lr))
    near(get(out, 'a').p0, 2, 0)
    near(get(out, 'b').p1, 8, 0)
    near(get(out, 'x').p0, 2, 4)
    near(get(out, 'x').p1, 8, 4)
    expect(open(out)).toBe(0)
  })

  it('a line that is its own mirror image only moves along the mirror', () => {
    const net = networkOf(pair, edge)
    const out = dragLines(net, ['x'], { x: 1, y: 1 }, twinsOf(net, ['x'], lr))
    near(get(out, 'x').p0, 3, 5)
    near(get(out, 'x').p1, 7, 5)
  })

  it('both halves chosen together move as asked', () => {
    const net = networkOf(pair, edge)
    const out = dragLines(net, ['a', 'b'], { x: 1, y: 0 }, twinsOf(net, ['a', 'b'], lr))
    near(get(out, 'a').p0, 4, 0)
    near(get(out, 'b').p1, 8, 0)
  })

  it('corners match, and one on the mirror line stays on it', () => {
    const v = [L('a', 0, 2, 5, 5), L('b', 10, 2, 5, 5), L('c', 5, 5, 5, 10)]
    const net = networkOf(v, edge)
    near(get(dragJoint(net, net.at.get('a p1')!, { x: 6, y: 7 }, lr), 'b').p1, 5, 7)
    const out = dragJoint(net, net.at.get('a p0')!, { x: 0, y: 1 }, lr)
    near(get(out, 'a').p0, 0, 1)
    near(get(out, 'b').p0, 10, 1)
  })

  it('pulling free, disconnecting and bending match too', () => {
    const net = networkOf(pair, edge)
    const tw = twinsOf(net, ['s'], lr)
    near(get(pullEnd(pair, 's', 'p1', { x: 2, y: 7 }, tw), 't').p0, 8, 7)
    near(get(dragAlone(pair, ['s'], { x: 0.5, y: 1 }, tw), 't').p0, 6.5, 7)
    near(get(disconnect(net, ['s'], tw), 't').p0, 7.25, 6)
    const c = (l: LeadLine, x1: number, x2: number, y = 3): LeadLine => ({ ...l, c1: { x: x1, y }, c2: { x: x2, y } })
    const curves = [c(L('p', 0, 4, 4, 4), 1, 3), c(L('q', 6, 4, 10, 4), 7, 9)]
    const twins = twinsOf(networkOf(curves, edge), ['p'], lr)
    const bent = bendTwins([{ ...curves[0], c1: { x: 1, y: 1 } }, curves[1]], twins)
    near(get(bent, 'q').c2!, 9, 1)
    near(get(bent, 'q').c1!, 7, 3)
  })

  it('works round a centre, even where the panel cut the copies off', () => {
    const R = maps({ mode: 'radial', count: 4 })
    const spokes = [L('n', 5, 3, 5, 0), L('e', 7, 5, 10, 5), L('s', 5, 7, 5, 10), L('w', 3, 5, 0, 5), L('1', 5, 3, 7, 5), L('2', 7, 5, 5, 7), L('3', 5, 7, 3, 5), L('4', 3, 5, 5, 3)]
    const net = networkOf(spokes, edge)
    const out = dragJoint(net, net.at.get('n p0')!, { x: 5, y: 2 }, R)
    near(get(out, 'e').p0, 8, 5)
    near(get(out, 's').p0, 5, 8)
    near(get(out, 'w').p0, 2, 5)
    expect(open(out)).toBe(0)
  })
})
