/**
 * Block letters and numbers drawn for stained glass: every letter, and the
 * background round and inside it, is made of pieces with no inside corners, so
 * the middles of A and O are pieces of their own with lead running to them.
 *
 * A letter stands in a cell five strokes high. Shapes are lists of corners; four
 * numbers are a rectangle (left, top, right, bottom).
 */
import type { LeadLine, Pt } from './types'
import { closestOnSegment, dist, lerp } from '../geometry/vec'

type Glyph = { w: number; on: string[]; off: string[] }

// the parts round letters share
const top = '.5 .5 1 0 2 0 2.5 .5 2 1 1 1'
const bottom = '.5 4.5 1 4 2 4 2.5 4.5 2 5 1 5'
const left = '0 1 .5 .5 1 1 1 4 .5 4.5 0 4'
const right = '3 1 3 4 2.5 4.5 2 4 2 1 2.5 .5'
const TL = '0 0 1 0 .5 .5 0 1'
const TR = '2 0 3 0 3 1 2.5 .5'
const BL = '0 4 .5 4.5 1 5 0 5'
const BR = '3 4 3 5 2 5 2.5 4.5'
const stem = '0 0 1 5'
const flatTop = '1 0 2 0 2.5 .5 2 1 1 1'
const flatBottom = '1 4 2 4 2.5 4.5 2 5 1 5'
const upRight = '2.5 .5 3 1 3 2 2.5 2.5 2 2 2 1'
const lowRight = '2.5 2.5 3 3 3 4 2.5 4.5 2 4 2 3'
const upLeft = '.5 .5 1 1 1 2 .5 2.5 0 2 0 1'
const lowLeft = '.5 2.5 1 3 1 4 .5 4.5 0 4 0 3'
const bar = '1 2 2 2 2.5 2.5 2 3 1 3'
const barBoth = '.5 2.5 1 2 2 2 2.5 2.5 2 3 1 3'
const upStub = '2.5 .5 3 1 3 1.5 2 1.5 2 1'
const lowStub = '.5 4.5 0 4 0 3.5 1 3.5 1 4'
const notchRight = '3 2 3 3 2.5 2.5'
const notchLeft = '0 2 .5 2.5 0 3'
const upEye = '1 1 2 2'
const lowEye = '1 3 2 4'

const nums = (s: string) => s.split(' ').map(Number)
/** The same shape seen in a mirror or upside down. */
const flip = (s: string, w: number, x: boolean, y: boolean) => {
  const n = nums(s)
  const f = n.map((v, i) => (i % 2 ? (y ? 5 - v : v) : x ? w - v : v))
  return (n.length === 4 ? [Math.min(f[0], f[2]), Math.min(f[1], f[3]), Math.max(f[0], f[2]), Math.max(f[1], f[3])] : f).join(' ')
}
const both = (s: string, w: number) => [s, flip(s, w, true, false)]
const turned = (g: Glyph, x: boolean, y: boolean): Glyph => ({ w: g.w, on: g.on.map((s) => flip(s, g.w, x, y)), off: g.off.map((s) => flip(s, g.w, x, y)) })

const O: Glyph = { w: 3, on: [top, left, right, bottom], off: [TL, TR, BL, BR, '1 1 2 4'] }
const M: Glyph = { w: 4, on: [stem, '3 0 4 5', '1 0 2 2 2 3.8 1 1.8', '3 0 3 1.8 2 3.8 2 2'], off: ['1 0 3 0 2 2', '1 1.8 2 3.8 2 5 1 5', '3 1.8 3 5 2 5 2 3.8'] }
const six: Glyph = { w: 3, on: [top, left, bottom, upStub, bar, lowRight], off: [TL, TR, BL, BR, upEye, '2 1.5 3 1.5 3 3 2 2', lowEye] }

const GLYPHS: Record<string, Glyph> = {
  A: { w: 3, on: [top, '0 1 .5 .5 1 1 1 5 0 5', '3 1 3 5 2 5 2 1 2.5 .5', '1 2.5 2 3.5'], off: [TL, TR, '1 1 2 2.5', '1 3.5 2 5'] },
  B: { w: 3, on: [stem, flatTop, upRight, bar, lowRight, flatBottom], off: [TR, notchRight, BR, upEye, lowEye] },
  C: { w: 3, on: [top, left, bottom, upStub, flip(upStub, 3, false, true)], off: [TL, TR, BL, BR, '1 1 2 4', '2 1.5 3 3.5'] },
  D: { w: 3, on: [stem, flatTop, right, flatBottom], off: [TR, BR, '1 1 2 4'] },
  E: { w: 3, on: [stem, '1 0 3 1', '1 2 3 3', '1 4 3 5'], off: ['1 1 3 2', '1 3 3 4'] },
  F: { w: 3, on: [stem, '1 0 3 1', '1 2 3 3'], off: ['1 1 3 2', '1 3 3 5'] },
  G: { w: 3, on: [top, left, bottom, upStub, '2.5 4.5 2 4 2 2.5 3 2.5 3 4'], off: [TL, TR, BL, BR, '1 1 2 4', '2 1.5 3 2.5'] },
  H: { w: 3, on: [stem, '2 0 3 5', '1 2 2 3'], off: ['1 0 2 2', '1 3 2 5'] },
  I: { w: 1, on: [stem], off: [] },
  J: { w: 3, on: ['2 0 3 0 3 4 2.5 4.5 2 4', bottom, lowStub], off: [BL, BR, '0 0 1 3.5', '1 0 2 4'] },
  K: { w: 3.2, on: [stem, '1 2 2.1 0 3.2 0 1.825 2.5 1 2.5', '1 2.5 1.825 2.5 3.2 5 2.1 5 1 3'], off: ['1 0 2.1 0 1 2', '1 3 2.1 5 1 5', '3.2 0 3.2 5 1.825 2.5'] },
  L: { w: 3, on: [stem, '1 4 3 5'], off: ['1 0 3 4'] },
  M,
  N: { w: 3.4, on: [stem, '2.4 0 3.4 5', '1 0 2.4 3.2 2.4 5 1 1.8'], off: ['1 0 2.4 0 2.4 3.2', '1 1.8 2.4 5 1 5'] },
  O,
  P: { w: 3, on: [stem, flatTop, upRight, bar], off: [TR, upEye, '1 3 2 5', '2 3 2.5 2.5 3 2 3 5 2 5'] },
  Q: { w: 3, on: [...O.on, BR], off: O.off.filter((s) => s !== BR) },
  R: { w: 3, on: [stem, flatTop, upRight, bar, '1 3 2 3 3 5 2 5'], off: [TR, upEye, '1 3 2 5 1 5', '2 3 2.5 2.5 3 2 3 5'] },
  S: { w: 3, on: [top, upLeft, upStub, barBoth, lowRight, bottom, lowStub], off: [TL, TR, BL, BR, upEye, '2 1.5 3 1.5 3 3 2 2', '0 2 1 3 1 3.5 0 3.5', lowEye] },
  T: { w: 3, on: ['0 0 3 1', '1 1 2 5'], off: ['0 1 1 5', '2 1 3 5'] },
  U: { w: 3, on: ['0 0 1 0 1 4 .5 4.5 0 4', '2 0 3 0 3 4 2.5 4.5 2 4', bottom], off: [BL, BR, '1 0 2 4'] },
  V: { w: 3.4, on: both('0 0 1 0 1.7 3 1.7 5 1.2 5', 3.4), off: ['1 0 2.4 0 1.7 3', ...both('0 0 1.2 5 0 5', 3.4)] },
  W: turned(M, false, true),
  X: { w: 3.4, on: ['0 0 1.1 0 1.7 1.35 1.7 2.5 1.1 2.5'].flatMap((s) => [s, flip(s, 3.4, true, false), flip(s, 3.4, false, true), flip(s, 3.4, true, true)]), off: ['1.1 0 2.3 0 1.7 1.35', '1.1 5 2.3 5 1.7 3.65', ...both('0 0 1.1 2.5 0 5', 3.4)] },
  Y: { w: 3.4, on: [...both('0 0 1.1 0 1.7 1.5 1.7 2.7 1.2 2.7', 3.4), '1.2 2.7 2.2 5'], off: ['1.1 0 2.3 0 1.7 1.5', ...both('0 0 1.2 2.7 1.2 5 0 5', 3.4)] },
  Z: { w: 3, on: ['0 0 3 1', '1.8 1 3 1 1.2 4 0 4', '0 4 3 5'], off: ['0 1 1.8 1 0 4', '3 1 3 4 1.2 4'] },
  0: O,
  1: { w: 2, on: ['1 0 2 5', '0 1 1 0 1 1.5'], off: ['0 0 1 0 0 1', '0 1 1 1.5 1 5 0 5'] },
  2: { w: 3, on: [top, '0 1 .5 .5 1 1 1 1.5 0 1.5', '2.5 .5 3 1 3 2 2 2 2 1', '2 2 3 2 1.2 4 0 4', '0 4 3 5'], off: [TL, TR, '1 1 2 1 2 2 1 3', '0 1.5 1 1.5 1 3 0 4', '3 2 3 4 1.2 4'] },
  3: { w: 3, on: [top, '0 1 .5 .5 1 1 1 1.5 0 1.5', upRight, bar, lowRight, bottom, lowStub], off: [TL, TR, BL, BR, notchRight, upEye, lowEye, '0 1.5 1 3.5'] },
  4: { w: 3, on: ['0 0 1 2.5', '0 2.5 2 3.5', '2 0 3 5'], off: ['1 0 2 2.5', '0 3.5 2 5'] },
  5: { w: 3, on: ['0 0 3 1', '0 1 1 2', '0 2 2 2 2.5 2.5 2 3 0 3', lowRight, '0 4 2 4 2.5 4.5 2 5 0 5'], off: ['1 1 3 2', '2 2 3 2 3 3 2.5 2.5', '0 3 2 4', BR] },
  6: six,
  7: { w: 3, on: ['0 0 3 1', '2 1 3 1 1.8 5 .8 5'], off: ['0 1 2 1 .8 5 0 5', '3 1 3 5 1.8 5'] },
  8: { w: 3, on: [top, upLeft, upRight, barBoth, lowLeft, lowRight, bottom], off: [TL, TR, BL, BR, notchLeft, notchRight, upEye, lowEye] },
  9: turned(six, true, true),
  '-': { w: 2, on: ['0 2 2 3'], off: ['0 0 2 2', '0 3 2 5'] },
  '+': { w: 3, on: ['1 1 2 2', '0 2 3 3', '1 3 2 4'], off: ['0 0 3 1', '0 1 1 2', '2 1 3 2', '0 3 1 4', '2 3 3 4', '0 4 3 5'] },
  '.': { w: 1, on: ['0 4 1 5'], off: ['0 0 1 4'] },
  "'": { w: 1, on: ['0 0 1 1.5'], off: ['0 1.5 1 5'] },
}
export const LETTERS = Object.keys(GLYPHS)

/** Strokes between letters, and for a space. */
const GAP = 0.6
const SPACE = 1.8

/** What will be drawn: capitals, with characters there is no letter for left out. */
export function letterText(text: string): { text: string; missing: string[] } {
  const up = text
    .toUpperCase()
    .replace(/&/g, '+')
    .replace(/[’‘`]/g, "'")
    .replace(/[–—]/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  const missing = [...new Set([...up].filter((c) => c !== ' ' && !GLYPHS[c]))]
  return { text: [...up].filter((c) => c === ' ' || GLYPHS[c]).join('').replace(/ +/g, ' ').trim(), missing }
}

const shape = (s: string, dx: number): Pt[] => {
  const n = nums(s)
  const p = n.length === 4 ? [n[0], n[1], n[2], n[1], n[2], n[3], n[0], n[3]] : n
  return Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[2 * i] + dx, y: p[2 * i + 1] }))
}

export type Lettering = { width: number; height: number; /** pieces of the letters and of the background, in inches from the top left */ on: Pt[][]; off: Pt[][] }

/** Width of the text when its letters are one inch high. */
export function letteringWidth(text: string): number {
  return layOut(text).w / 5
}

function layOut(raw: string) {
  const { text } = letterText(raw)
  const on: Pt[][] = []
  const off: Pt[][] = []
  let x = 0
  ;[...text].forEach((c, i) => {
    if (c === ' ') return
    if (i) {
      const gap = text[i - 1] === ' ' ? SPACE : GAP
      off.push(shape(`0 0 ${gap} 5`, x))
      x += gap
    }
    const g = GLYPHS[c]
    on.push(...g.on.map((s) => shape(s, x)))
    off.push(...g.off.map((s) => shape(s, x)))
    x += g.w
  })
  return { w: x, on, off }
}

export function lettering(text: string, height: number): Lettering {
  const { w, on, off } = layOut(text)
  const k = height / 5
  const size = (ps: Pt[][]) => ps.map((p) => p.map((q) => ({ x: q.x * k, y: q.y * k })))
  return { width: w * k, height, on: size(on), off: size(off) }
}

/** The lead round a set of pieces that fit together: every shared edge once, in as few lines as it can be. */
export function edgesOf(shapes: Pt[][], id: () => string): LeadLine[] {
  const key = (p: Pt) => `${p.x.toFixed(4)} ${p.y.toFixed(4)}`
  const corners = [...new Map(shapes.flat().map((p) => [key(p), p])).values()]
  const seen = new Map<string, [Pt, Pt]>()
  for (const s of shapes)
    s.forEach((a, i) => {
      const b = s[(i + 1) % s.length]
      const on = corners.map((c) => ({ c, at: closestOnSegment(c, a, b) })).filter((x) => x.at.d < 1e-4).sort((p, q) => p.at.t - q.at.t)
      for (let k = 1; k < on.length; k++) {
        const [p, q] = [on[k - 1].c, on[k].c]
        const name = [key(p), key(q)].sort().join('|')
        if (dist(p, q) > 1e-4 && !seen.has(name)) seen.set(name, [p, q])
      }
    })
  // straight runs with nothing meeting them along the way become one line
  const runs = [...seen.values()]
  const degree = new Map<string, number>()
  for (const r of runs) for (const p of r) degree.set(key(p), (degree.get(key(p)) ?? 0) + 1)
  for (let i = 0; i < runs.length; i++)
    for (let j = i + 1; j < runs.length; j++) {
      const shared = runs[i].find((p) => runs[j].some((q) => key(p) === key(q)))
      if (!shared || degree.get(key(shared)) !== 2) continue
      const [a, b] = [runs[i], runs[j]].map((r) => r.find((p) => key(p) !== key(shared))!)
      if (closestOnSegment(shared, a, b).d > 1e-4) continue
      runs[i] = [a, b]
      runs.splice(j, 1)
      j = i
    }
  return runs.map(([p0, p1]) => ({ id: id(), p0: lerp(p0, p1, 0), p1: { ...p1 } }))
}
