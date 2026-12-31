/**
 * Splits areas that can't be one piece of glass: any that goes all the way
 * round another, and any bigger than the sheets it could be cut from.
 */
import { convexHull, signedArea } from '../geometry/polygon'
import { dist } from '../geometry/vec'
import type { Pt } from '../model/types'
import { NONE, nearest, patches } from './areas'

export type CutRules = {
  /** smallest part worth having, in cells */
  least: number
  /** can this be cut from a sheet? Given the corners round the outside, in cells. */
  fits: (hull: Pt[], area: number) => boolean
}

type Part = { size: number; hull: Pt[] }
/** Straight cuts out from one point, each this far. */
type Cut = { from: Pt; to: Pt[] }

const TURN = 2 * Math.PI
const DIRECTIONS = 32

/** A cell's middle, or just off it: a cut right through the middles of cells would leave some on neither side. */
const spot = (i: number, w: number): Pt => ({ x: (i % w) + 0.5137, y: Math.floor(i / w) + 0.5291 })

/** One area on its own, in a box just bigger than it. */
class Shape {
  w: number
  h: number
  size = 0
  on: Uint8Array
  /** cells of other areas inside it */
  inner: Uint8Array

  constructor(w: number, h: number, isOn: (x: number, y: number) => boolean) {
    this.w = w
    this.h = h
    this.on = new Uint8Array(w * h)
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++)
        if (isOn(x, y)) {
          this.on[y * w + x] = 1
          this.size++
        }
    // whatever can't be reached from outside is inside
    this.inner = new Uint8Array(w * h).fill(1)
    const stack = [0]
    this.inner[0] = 0
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      for (let dy = -w; dy <= w; dy += w)
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy + dx
          if (x + dx < 0 || x + dx >= w || j < 0 || j >= w * h || !this.inner[j] || this.on[j]) continue
          this.inner[j] = 0
          stack.push(j)
        }
    }
    for (let i = 0; i < w * h; i++) if (this.on[i]) this.inner[i] = 0
  }

  /** From a point out to the edge: how far, and how much of that is this area. */
  reach(from: Pt, angle: number): { to: Pt; cut: number } {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
    let cut = 0
    let t = 0
    for (; ; t += 0.5) {
      const i = Math.floor(from.y + dy * t) * this.w + Math.floor(from.x + dx * t)
      if (this.on[i]) cut += 0.5
      else if (!this.inner[i]) break
    }
    // a little past the edge, so no gap is left there
    return { to: { x: from.x + dx * (t + 1), y: from.y + dy * (t + 1) }, cut }
  }

  /** The parts these cuts leave. Cells keep their part's number in `into` when given. */
  parts(cut: Cut, into?: Int32Array): Part[] {
    const { w, h, on } = this
    const seen = new Int32Array(w * h).fill(-1)
    const { x: fx, y: fy } = cut.from
    const ways = cut.to.map((to) => ({ ux: to.x - fx, uy: to.y - fy, back: -0.75 * dist(to, cut.from), far: dist(to, cut.from) ** 2 }))
    const crosses = (ax: number, ay: number, bx: number, by: number) => {
      for (let k = 0; k < ways.length; k++) {
        const { ux, uy, back, far } = ways[k]
        const a = ux * (ay - fy) - uy * (ax - fx)
        const b = ux * (by - fy) - uy * (bx - fx)
        if (a >= 0 === b >= 0) continue
        const m = ((ax + bx) / 2 - fx) * ux + ((ay + by) / 2 - fy) * uy
        if (m >= back && m <= far) return true
      }
      return false
    }
    const out: Part[] = []
    const stack = new Int32Array(this.size)
    const [lo, hi] = [new Int32Array(h), new Int32Array(h)]
    for (let s = 0; s < w * h; s++) {
      if (!on[s] || seen[s] >= 0) continue
      const n = out.length
      lo.fill(w)
      hi.fill(-1)
      let size = 0
      let top = 0
      seen[s] = n
      stack[top++] = s
      while (top) {
        const i = stack[--top]
        const y = (i / w) | 0
        const x = i - y * w
        size++
        if (x < lo[y]) lo[y] = x
        if (x > hi[y]) hi[y] = x
        for (let k = 0; k < 4; k++) {
          const dx = k === 0 ? 1 : k === 1 ? -1 : 0
          const dy = k === 2 ? 1 : k === 3 ? -1 : 0
          const j = i + dy * w + dx
          if (!on[j] || seen[j] >= 0 || crosses(x + 0.5, y + 0.5, x + dx + 0.5, y + dy + 0.5)) continue
          seen[j] = n
          stack[top++] = j
        }
      }
      const ends: Pt[] = []
      for (let y = 0; y < h; y++) if (hi[y] >= 0) ends.push({ x: lo[y], y }, { x: lo[y], y: y + 1 }, { x: hi[y] + 1, y }, { x: hi[y] + 1, y: y + 1 })
      out.push({ size, hull: convexHull(ends) })
    }
    into?.set(seen)
    return out
  }
}

/** Lower is better: short cuts that leave plain, even shapes. */
function score(s: Shape, parts: Part[], cut: number, rules: CutRules, even: number): number {
  // a cut that only leaves crumbs is worse than none
  if (parts.length < 2 || parts.some((p) => p.size < rules.least)) return Infinity
  let v = cut / Math.sqrt(s.size)
  for (const p of parts) {
    v += (2 * (Math.abs(signedArea(p.hull)) - p.size)) / s.size
    if (!rules.fits(p.hull, p.size)) v += 0.5
  }
  return v + even * (Math.max(...parts.map((p) => p.size)) / s.size)
}

/** The point furthest from any edge of the largest thing inside this area. */
function middleOfInner(s: Shape): Pt {
  const found = patches(Int32Array.from(s.inner, (v) => (v ? 1 : NONE)), s.w)
  const sizes = new Array<number>(found.n).fill(0)
  for (const l of found.label) if (l >= 0) sizes[l]++
  const most = sizes.indexOf(Math.max(...sizes))
  const { d } = nearest((i) => found.label[i] !== most, s.w, s.h)
  const i = d.indexOf(d.reduce((a, b) => Math.max(a, b)))
  return spot(i, s.w)
}

function bestCut(s: Shape, rules: CutRules): Cut | null {
  const options: { cut: Cut; len: number }[] = []
  let even = 0
  if (s.inner.includes(1)) {
    const from = middleOfInner(s)
    const rays = Array.from({ length: DIRECTIONS }, (_, k) => s.reach(from, (k / DIRECTIONS) * TURN))
    for (let i = 0; i < DIRECTIONS; i++)
      for (let j = i + Math.ceil(DIRECTIONS * 0.3); j <= i + DIRECTIONS / 2 && j < DIRECTIONS + i; j++) {
        const [a, b] = [rays[i], rays[j % DIRECTIONS]]
        options.push({ cut: { from, to: [a.to, b.to] }, len: a.cut + b.cut })
      }
  } else {
    even = 1.5
    // across at places spread along the thick of it, straight or slanted
    const { d } = nearest((i) => !s.on[i], s.w, s.h)
    const most = d.reduce((a, b) => Math.max(a, b))
    const thick: Pt[] = []
    for (let i = 0; i < d.length; i++) if (d[i] > 0.45 * most && (d[i] >= most || i % 7 === 0)) thick.push(spot(i, s.w))
    const at: Pt[] = [{ x: thick.reduce((v, p) => v + p.x, 0) / thick.length, y: thick.reduce((v, p) => v + p.y, 0) / thick.length }]
    const away = thick.map((p) => dist(p, at[0]))
    for (let k = 0; k < 9; k++) {
      const i = away.reduce((m, v, n) => (v > away[m] ? n : m), 0)
      at.push(thick[i])
      thick.forEach((p, n) => (away[n] = Math.min(away[n], dist(p, thick[i]))))
    }
    for (const from of at) {
      if (!s.on[Math.floor(from.y) * s.w + Math.floor(from.x)]) continue
      const here: typeof options = []
      for (let k = 0; k < DIRECTIONS / 2; k++) {
        const [a, b] = [s.reach(from, (k / DIRECTIONS) * TURN), s.reach(from, (k / DIRECTIONS + 0.5) * TURN)]
        here.push({ cut: { from, to: [a.to, b.to] }, len: a.cut + b.cut })
      }
      options.push(...here.sort((a, b) => a.len - b.len).slice(0, 5))
    }
  }
  options.sort((a, b) => a.len - b.len)
  // a big area is tried out at half the size first, and the best few checked properly
  const few = options.slice(0, 48)
  if (s.size > 4000) {
    const small = new Shape((s.w >> 1) + 2, (s.h >> 1) + 2, (x, y) => s.on[(2 * y - 1) * s.w + 2 * x - 1] === 1 && 2 * x - 1 < s.w)
    const half = (p: Pt): Pt => ({ x: (p.x + 1) / 2, y: (p.y + 1) / 2 })
    const rough: CutRules = { least: rules.least / 4, fits: (hull, area) => rules.fits(hull.map((p) => ({ x: 2 * p.x - 1, y: 2 * p.y - 1 })), area * 4) }
    const rank = new Map(few.map((o) => [o, score(small, small.parts({ from: half(o.cut.from), to: o.cut.to.map(half) }), o.len / 2, rough, even)]))
    few.sort((a, b) => rank.get(a)! - rank.get(b)!)
    few.length = Math.min(few.length, 4)
  }
  let best: Cut | null = null
  let low = Infinity
  for (const o of few) {
    const v = score(s, s.parts(o.cut), o.len, rules, even)
    if (v < low) [best, low] = [o.cut, v]
  }
  return best
}

/** Split until every area can be one piece. Returns the new map, areas numbered from 0. */
export function cutUp(label: Int32Array, w: number, h: number, rulesFor: (area: number) => CutRules): Int32Array {
  const out = Int32Array.from(label)
  let n = out.reduce((m, l) => Math.max(m, l), -1) + 1
  const from = Array.from({ length: n }, (_, i) => i)
  // the box each area is in
  const boxes = Array.from({ length: n }, () => [w, h, -1, -1])
  for (let i = 0; i < out.length; i++) {
    if (out[i] < 0) continue
    const b = boxes[out[i]]
    const [x, y] = [i % w, Math.floor(i / w)]
    if (x < b[0]) b[0] = x
    if (y < b[1]) b[1] = y
    if (x > b[2]) b[2] = x
    if (y > b[3]) b[3] = y
  }
  for (let at = 0; at < n && n < 1000; at++) {
    const [x0, y0, x1, y1] = boxes[at]
    if (x1 < 0) continue
    const s = new Shape(x1 - x0 + 3, y1 - y0 + 3, (x, y) => out[(y + y0 - 1) * w + x + x0 - 1] === at)
    const rules = rulesFor(from[at])
    const whole = s.parts({ from: { x: 0, y: 0 }, to: [] })
    if (!s.inner.includes(1) && (whole.length !== 1 || rules.fits(whole[0].hull, s.size))) continue
    const cut = bestCut(s, rules)
    if (!cut) continue
    const into = new Int32Array(s.w * s.h)
    const parts = s.parts(cut, into)
    // the first part keeps the number and is looked at again; the rest wait their turn
    for (let i = 0; i < into.length; i++) if (into[i] > 0) out[(Math.floor(i / s.w) + y0 - 1) * w + (i % s.w) + x0 - 1] = n + into[i] - 1
    for (let k = 1; k < parts.length; k++) {
      from.push(from[at])
      boxes.push(boxes[at])
    }
    n += parts.length - 1
    at--
  }
  return patches(out, w).label
}

/** Corners where one area touches itself would pinch a piece to nothing: fill them in. */
export function unpinch(label: Int32Array, w: number, h: number, zone: Uint8Array): Int32Array {
  const out = Int32Array.from(label)
  for (let round = 0, more = true; more && round < 8; round++) {
    more = false
    for (let y = 0; y + 1 < h; y++)
      for (let x = 0; x + 1 < w; x++) {
        const i = y * w + x
        const [a, b, c, d] = [out[i], out[i + 1], out[i + w], out[i + w + 1]]
        if (a === d && a >= 0 && b !== a && c !== a) {
          const j = b >= 0 && zone[i + 1] === zone[i] ? i + 1 : i + w
          if (zone[j] === zone[i]) [out[j], more] = [a, true]
        } else if (b === c && b >= 0 && a !== b && d !== b) {
          const j = a >= 0 && zone[i] === zone[i + 1] ? i : i + w + 1
          if (zone[j] === zone[i + 1]) [out[j], more] = [b, true]
        }
      }
  }
  return out
}
