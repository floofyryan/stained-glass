/**
 * Finds the main shapes in a picture: a map of areas of similar colour, each
 * big enough and wide enough to be a piece of glass.
 *
 * The picture is first broken into many small patches, then the two neighbours
 * that would be missed least are joined, over and over, until as many are left
 * as you asked for.
 */
import { labOf, type Lab } from './color'

/** The picture laid over the panel, one colour per cell. */
export type Grid = {
  w: number
  h: number
  /** three numbers a cell */
  lab: Float32Array
  /** 0 where there is no glass; otherwise which part of the panel (a face of a 3D object). Areas never cross from one to another. */
  zone: Uint8Array
}

/** No area. */
export const NONE = -1

export function gridOf(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, zone: Uint8Array): Grid {
  const lab = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    // see-through parts read as white paper
    const a = rgba[i * 4 + 3] / 255
    const on = (v: number) => Math.round(v * a + 255 * (1 - a))
    lab.set(labOf(on(rgba[i * 4]), on(rgba[i * 4 + 1]), on(rgba[i * 4 + 2])), i * 3)
  }
  return { w, h, lab, zone }
}

/** Even out texture and noise while keeping the edges between colours. */
export function soften(g: Grid, rounds = 3, reach = 2): Float32Array {
  const { w, h, zone } = g
  // how much a neighbour counts, by how different it is; past the end it counts for nothing
  const near = Float32Array.from({ length: 1024 }, (_, i) => Math.exp(-i / 128))
  let from = g.lab
  for (let round = 0; round < rounds; round++) {
    const to = new Float32Array(from.length)
    const k = 128 / (2 * (round ? 9 : 12) ** 2)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (!zone[i]) continue
        const L = from[i * 3]
        const a = from[i * 3 + 1]
        const b = from[i * 3 + 2]
        let sL = 0
        let sa = 0
        let sb = 0
        let sw = 0
        for (let yy = Math.max(0, y - reach); yy <= Math.min(h - 1, y + reach); yy++)
          for (let xx = Math.max(0, x - reach); xx <= Math.min(w - 1, x + reach); xx++) {
            const j = yy * w + xx
            if (zone[j] !== zone[i]) continue
            const l2 = from[j * 3]
            const a2 = from[j * 3 + 1]
            const b2 = from[j * 3 + 2]
            const d = ((L - l2) * (L - l2) + (a - a2) * (a - a2) + (b - b2) * (b - b2)) * k
            if (d >= 1024) continue
            const wt = near[d | 0]
            sL += l2 * wt
            sa += a2 * wt
            sb += b2 * wt
            sw += wt
          }
        to[i * 3] = sL / sw
        to[i * 3 + 1] = sa / sw
        to[i * 3 + 2] = sb / sw
      }
    from = to
  }
  return from
}

// ---------------------------------------------------------------------------
// joining neighbours

type Side = { len: number; jump: number; drawn: number }

/** A set of areas and which ones touch, that can be joined two at a time. */
class Areas {
  size: Float64Array
  sum: Float64Array
  next: Map<number, Side>[]
  into: Int32Array
  stamp: Int32Array
  left = 0
  readonly label: Int32Array
  readonly n: number

  constructor(label: Int32Array, n: number, g: Grid, lab: Float32Array, side?: Int32Array | null) {
    const { w, h } = g
    this.label = label
    this.n = n
    this.size = new Float64Array(n)
    this.sum = new Float64Array(n * 3)
    this.into = Int32Array.from({ length: n }, (_, i) => i)
    this.stamp = new Int32Array(n)
    this.next = Array.from({ length: n }, () => new Map())
    for (let i = 0; i < label.length; i++) {
      const l = label[i]
      if (l < 0) continue
      this.size[l]++
      for (let c = 0; c < 3; c++) this.sum[l * 3 + c] += lab[i * 3 + c]
    }
    for (let i = 0; i < n; i++) if (this.size[i]) this.left++
    const touch = (i: number, j: number) => {
      const [p, q] = [label[i], label[j]]
      if (p < 0 || q < 0 || p === q || g.zone[i] !== g.zone[j]) return
      const jump = Math.sqrt((lab[i * 3] - lab[j * 3]) ** 2 + (lab[i * 3 + 1] - lab[j * 3 + 1]) ** 2 + (lab[i * 3 + 2] - lab[j * 3 + 2]) ** 2)
      const drawn = side && side[i] !== side[j] ? 1 : 0
      for (const [s, t] of [[p, q], [q, p]]) {
        const e = this.next[s].get(t)
        if (e) {
          e.len++
          e.jump += jump
          e.drawn += drawn
        } else this.next[s].set(t, { len: 1, jump, drawn })
      }
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (x + 1 < w) touch(i, i + 1)
        if (y + 1 < h) touch(i, i + w)
      }
  }

  mean(i: number): Lab {
    const n = this.size[i] || 1
    return [this.sum[i * 3] / n, this.sum[i * 3 + 1] / n, this.sum[i * 3 + 2] / n]
  }

  /** How different two neighbours look, less where the colour slides from one to the other with no edge. */
  apart(i: number, j: number, s: Side): number {
    const [p, q] = [this.mean(i), this.mean(j)]
    // light and dark of one colour matter a little less than a change of colour
    const d = 0.8 * (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
    // a line drawn between two areas keeps them apart, whatever their colours
    return d * (0.3 + 0.7 * Math.min(1, s.jump / s.len / 12)) + 900 * (s.drawn / s.len)
  }

  /** What is lost by joining them: big areas that look different, with little edge in common, cost the most. */
  cost(i: number, j: number, s: Side): number {
    const [a, b] = [this.size[i], this.size[j]]
    return (((a * b) / (a + b)) * (this.apart(i, j, s) + 2)) / s.len
  }

  join(keep: number, gone: number) {
    this.size[keep] += this.size[gone]
    for (let c = 0; c < 3; c++) this.sum[keep * 3 + c] += this.sum[gone * 3 + c]
    this.next[keep].delete(gone)
    for (const [k, s] of this.next[gone]) {
      if (k === keep) continue
      const back = this.next[k]
      back.delete(gone)
      const e = this.next[keep].get(k)
      if (e) {
        e.len += s.len
        e.jump += s.jump
        e.drawn += s.drawn
        back.set(keep, { ...e })
      } else {
        this.next[keep].set(k, s)
        back.set(keep, { ...s })
      }
    }
    this.next[gone].clear()
    this.size[gone] = 0
    this.into[gone] = keep
    this.stamp[keep]++
    this.stamp[gone]++
    this.left--
  }

  /** Join the pair that would be missed least until this many are left. */
  reduce(to: number) {
    const heap = new Heap()
    const put = (i: number, j: number, s: Side) => heap.push(this.cost(i, j, s), i, j, this.stamp[i], this.stamp[j])
    this.next.forEach((m, i) => m.forEach((s, j) => i < j && put(i, j, s)))
    while (this.left > to) {
      const t = heap.pop()
      if (!t) return
      const [, i, j, si, sj] = t
      if (this.stamp[i] !== si || this.stamp[j] !== sj || !this.size[i] || !this.size[j]) continue
      const [keep, gone] = this.size[i] >= this.size[j] ? [i, j] : [j, i]
      this.join(keep, gone)
      this.next[keep].forEach((s, k) => put(Math.min(keep, k), Math.max(keep, k), s))
    }
  }

  /** Join an area to the neighbour most like it. */
  private giveAway(i: number) {
    let best = -1
    let bestCost = Infinity
    this.next[i].forEach((s, j) => {
      // of two that look alike, the one it shares more edge with
      const c = (this.apart(i, j, s) + 20) / s.len
      if (c < bestCost) [best, bestCost] = [j, c]
    })
    if (this.size[best] >= this.size[i]) this.join(best, i)
    else this.join(i, best)
  }

  /** Join every area smaller than this to the neighbour most like it, smallest first. */
  absorb(least: number) {
    for (;;) {
      let small = -1
      for (let i = 0; i < this.n; i++) if (this.size[i] && this.size[i] < least && this.next[i].size && (small < 0 || this.size[i] < this.size[small])) small = i
      if (small < 0) return
      this.giveAway(small)
    }
  }

  /** Join these areas, smallest first, to the neighbours most like them. */
  drop(which: number[]) {
    for (const i of which.sort((a, b) => this.size[a] - this.size[b])) if (this.size[i] && this.next[i].size) this.giveAway(i)
  }

  /** Join neighbours nobody could tell apart. */
  blend(alike: number) {
    for (let more = true; more; ) {
      more = false
      for (let i = 0; i < this.n; i++)
        for (const [j, s] of [...this.next[i]])
          if (this.size[i] >= this.size[j] && this.next[i].has(j) && this.apart(i, j, s) < alike) {
            this.join(i, j)
            more = true
          }
    }
  }

  /** The map with the joined areas numbered 0, 1, 2… */
  map(): Int32Array {
    const to = new Int32Array(this.n).fill(NONE)
    let k = 0
    const root = (i: number) => {
      while (this.into[i] !== i) i = this.into[i]
      return i
    }
    for (let i = 0; i < this.n; i++) if (this.size[i]) to[i] = k++
    for (let i = 0; i < this.n; i++) if (to[i] === NONE) to[i] = to[root(i)]
    return this.label.map((l) => (l < 0 ? NONE : to[l]))
  }
}

/** Smallest first. */
class Heap {
  private a: number[][] = []
  push(...t: number[]) {
    const { a } = this
    let i = a.push(t) - 1
    while (i) {
      const p = (i - 1) >> 1
      if (a[p][0] <= a[i][0]) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): number[] | undefined {
    const { a } = this
    const top = a[0]
    const end = a.pop()
    if (a.length && end) {
      a[0] = end
      for (let i = 0; ; ) {
        let m = i
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && a[c][0] < a[m][0]) m = c
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

// ---------------------------------------------------------------------------
// maps of areas

/** Number each joined-up patch of equal values. Cells with NONE stay NONE. */
export function patches(value: Int32Array, w: number): { label: Int32Array; n: number } {
  const label = new Int32Array(value.length).fill(NONE)
  const stack: number[] = []
  let n = 0
  for (let s = 0; s < value.length; s++) {
    if (value[s] === NONE || label[s] !== NONE) continue
    label[s] = n
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= value.length || label[j] !== NONE || value[j] !== value[s]) continue
        label[j] = n
        stack.push(j)
      }
    }
    n++
  }
  return { label, n }
}

/** For every cell, the nearest marked cell and how far it is (exact straight-line distance). */
export function nearest(marked: (i: number) => boolean, w: number, h: number): { d: Float64Array; at: Int32Array } {
  const far = 1e12
  const n = w * h
  const d = new Float64Array(n)
  const at = new Int32Array(n).fill(NONE)
  for (let i = 0; i < n; i++) {
    if (marked(i)) at[i] = i
    else d[i] = far
  }
  const m = Math.max(w, h)
  const [v, z, f, src] = [new Int32Array(m), new Float64Array(m + 1), new Float64Array(m), new Int32Array(m)]
  // the lower envelope of parabolas, along the columns and then the rows
  const pass = (len: number, idx: (q: number) => number) => {
    let k = -1
    for (let q = 0; q < len; q++) {
      f[q] = d[idx(q)]
      src[q] = at[idx(q)]
      if (f[q] >= far) continue
      let s = -Infinity
      while (k >= 0) {
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
        if (s > z[k]) break
        k--
      }
      if (k < 0) s = -Infinity
      v[++k] = q
      z[k] = s
      z[k + 1] = Infinity
    }
    if (k < 0) return
    for (let q = 0, j = 0; q < len; q++) {
      while (z[j + 1] < q) j++
      d[idx(q)] = (q - v[j]) ** 2 + f[v[j]]
      at[idx(q)] = src[v[j]]
    }
  }
  for (let x = 0; x < w; x++) pass(h, (q) => q * w + x)
  for (let y = 0; y < h; y++) pass(w, (q) => y * w + q)
  for (let i = 0; i < n; i++) d[i] = Math.sqrt(d[i])
  return { d, at }
}

/** Smooth ragged edges: each cell takes the area that over half the cells round it are in. */
function settle(label: Int32Array, g: Grid, reach: number, rounds: number): Int32Array {
  const { w, h, zone } = g
  const disc: [number, number][] = []
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (x * x + y * y <= reach * reach + 0.5) disc.push([x, y])
  let from = label
  for (let round = 0; round < rounds; round++) {
    const to = Int32Array.from(from)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (from[i] < 0) continue
        // away from any edge there is nothing to settle
        const edge = (j: number, ok: boolean) => ok && from[j] !== from[i] && from[j] >= 0
        if (!edge(i - 1, x > 0) && !edge(i + 1, x < w - 1) && !edge(i - w, y > 0) && !edge(i + w, y < h - 1)) continue
        const votes = new Map<number, number>()
        let all = 0
        for (const [dx, dy] of disc) {
          const [xx, yy] = [x + dx, y + dy]
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (from[j] < 0 || zone[j] !== zone[i]) continue
          votes.set(from[j], (votes.get(from[j]) ?? 0) + 1)
          all++
        }
        // more than half, or where three areas meet the biggest would creep over the others
        for (const [l, v] of votes) if (v > all / 2) to[i] = l
      }
    from = to
  }
  return from
}

const count = (label: Int32Array) => label.reduce((m, l) => Math.max(m, l), -1) + 1

/**
 * Take away every part narrower than `width` cells and share it out between the
 * areas beside it. An area pinched to less than that becomes two.
 */
function widen(label: Int32Array, p: Patchwork, width: number): Int32Array {
  const { grid, soft, side } = p
  const { w, h, zone } = grid
  const r = width / 2
  const other = (i: number, j: number, ok: boolean) => !ok || label[j] !== label[i]
  const edge = nearest((i) => {
    if (label[i] < 0) return true
    const x = i % w
    return other(i, i - 1, x > 0) || other(i, i + 1, x < w - 1) || other(i, i - w, i >= w) || other(i, i + w, i + w < w * h)
  }, w, h)
  const wide = (i: number) => label[i] >= 0 && edge.d[i] + 0.5 > r
  // thin all along: it goes whole to the neighbour most like it, not in slivers to all of them
  const keeps = new Set<number>()
  for (let i = 0; i < label.length; i++) if (wide(i)) keeps.add(label[i])
  const n = count(label)
  const thin = Array.from({ length: n }, (_, i) => i).filter((i) => !keeps.has(i))
  if (thin.length && keeps.size) {
    const a = new Areas(label, n, grid, soft, side)
    a.drop(thin)
    return widen(a.map(), p, width)
  }
  const core = patches(label.map((l, i) => (wide(i) ? l : NONE)), w)
  if (!core.n) return label
  // each wide part grows back over its own area, far enough to fill its corners but not a tail
  const own = Int32Array.from(core.label)
  const heap = new Heap()
  const grow = (i: number, src: number) => {
    const x = i % w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= own.length || own[j] !== NONE || label[j] !== label[i]) continue
      const d = Math.hypot((j % w) - (src % w), Math.floor(j / w) - Math.floor(src / w))
      if (d <= 1.6 * r + 1) heap.push(d, j, src)
    }
  }
  for (let i = 0; i < own.length; i++) if (core.label[i] !== NONE) grow(i, i)
  for (let t = heap.pop(); t; t = heap.pop()) {
    if (own[t[1]] !== NONE) continue
    own[t[1]] = own[t[2]]
    grow(t[1], t[2])
  }
  const out = new Int32Array(label.length).fill(NONE)
  // the rest goes to whatever is nearest; each part of the panel is shared out on its own
  for (const z of new Set(zone)) {
    if (!z) continue
    const near = nearest((i) => zone[i] === z && own[i] >= 0, w, h)
    for (let i = 0; i < out.length; i++) if (zone[i] === z) out[i] = near.at[i] < 0 ? label[i] + core.n : own[near.at[i]]
  }
  return patches(out, w).label
}

/**
 * Lines drawn on the picture (as in a colouring page): narrow dark strokes with
 * lighter colour on both sides. Gives which side of the lines each cell is on.
 */
export function drawnLines(g: Grid, widest: number): { side: Int32Array; likely: boolean } {
  const { w, h, lab, zone } = g
  const r = Math.max(2, Math.ceil(widest / 2))
  // light spreads over anything dark and narrow, then draws back (a morphological closing)
  const slide = (from: Float32Array, pick: (a: number, b: number) => number) => {
    let a = from
    for (const step of [1, w]) {
      const to = new Float32Array(a.length)
      for (let i = 0; i < a.length; i++) {
        let v = a[i]
        const along = step === 1 ? i % w : Math.floor(i / w)
        const len = step === 1 ? w : h
        for (let k = -r; k <= r; k++) if (along + k >= 0 && along + k < len && zone[i + k * step]) v = pick(v, a[i + k * step])
        to[i] = v
      }
      a = to
    }
    return a
  }
  const light = new Float32Array(w * h)
  for (let i = 0; i < light.length; i++) light[i] = lab[i * 3]
  const closed = slide(slide(light, Math.max), Math.min)
  const stroke = Uint8Array.from(light, (l, i) => (zone[i] && closed[i] - l > 22 ? 1 : 0))
  let [dark, on, inStroke, flat, off] = [0, 0, 0, 0, 0]
  for (let i = 0; i < light.length; i++) if (stroke[i]) [dark, on] = [dark + light[i], on + 1]
  const level = on ? dark / on + 12 : 0
  let darkCells = 0
  for (let i = 0; i < light.length; i++) {
    if (!zone[i]) continue
    if (light[i] < level) {
      darkCells++
      inStroke += stroke[i]
    }
    // the strokes' soft rims are neither line nor paper
    const right = i % w < w - 1 && zone[i + 1] ? i + 1 : i
    const down = i + w < light.length && zone[i + w] ? i + w : i
    if (stroke[i] || stroke[right] || stroke[down]) continue
    off++
    if (Math.abs(light[i] - light[right]) + Math.abs(light[i] - light[down]) < 4) flat++
  }
  // a line drawing is flat between its lines, and its darkest parts are the lines
  const likely = on > 0.01 * (on + off) && on < 0.45 * (on + off) && flat > 0.93 * off && inStroke > 0.6 * darkCells
  const inside = patches(Int32Array.from(light, (_, i) => (zone[i] && !stroke[i] ? zone[i] : NONE)), w)
  const near = nearest((i) => inside.label[i] !== NONE, w, h)
  return { side: Int32Array.from(near.at, (j, i) => (zone[i] && j >= 0 ? inside.label[j] : NONE)), likely }
}

export type Patchwork = {
  grid: Grid
  soft: Float32Array
  label: Int32Array
  n: number
  /** which side of the drawn lines each cell is on, when they are being followed */
  side: Int32Array | null
  /** the picture looks like a line drawing */
  drawing: boolean
}

/** The picture as many small patches, ready to be joined up. Slow part: done once for each picture and position. */
export function patchwork(grid: Grid, opts: { lines?: boolean; lineWidth?: number } = {}): Patchwork {
  const { w, h, zone } = grid
  const found = drawnLines(grid, opts.lineWidth ?? 8)
  const side = (opts.lines ?? found.likely) ? found.side : null
  // a drawn line takes the colour beside it: the lead goes where it was
  let from = grid
  if (side) {
    const near = nearest((i) => side[i] !== NONE && calm(grid, i), w, h)
    const lab = new Float32Array(grid.lab.length)
    for (let i = 0; i < zone.length; i++) for (let c = 0; c < 3; c++) lab[i * 3 + c] = grid.lab[(near.at[i] < 0 ? i : near.at[i]) * 3 + c]
    from = { ...grid, lab }
  }
  const soft = soften(from)
  // neighbours that are all but the same colour, most alike first, joined while they stay alike (Felzenszwalb)
  const parent = Int32Array.from({ length: w * h }, (_, i) => i)
  const size = new Int32Array(w * h).fill(1)
  const spread = new Float32Array(w * h)
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const pairs: number[] = []
  const diff: number[] = []
  const pair = (i: number, j: number) => {
    if (!zone[i] || zone[i] !== zone[j] || (side && side[i] !== side[j])) return
    pairs.push(i, j)
    diff.push(Math.sqrt((soft[i * 3] - soft[j * 3]) ** 2 + (soft[i * 3 + 1] - soft[j * 3 + 1]) ** 2 + (soft[i * 3 + 2] - soft[j * 3 + 2]) ** 2))
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (x + 1 < w) pair(i, i + 1)
      if (y + 1 < h) pair(i, i + w)
    }
  const order = Uint32Array.from(diff.keys())
  const key = Float32Array.from(diff)
  order.sort((a, b) => key[a] - key[b])
  const loose = 14
  for (const e of order) {
    const [a, b] = [find(pairs[e * 2]), find(pairs[e * 2 + 1])]
    if (a === b || key[e] > Math.min(spread[a] + loose / size[a], spread[b] + loose / size[b])) continue
    const [keep, gone] = size[a] >= size[b] ? [a, b] : [b, a]
    parent[gone] = keep
    size[keep] += size[gone]
    spread[keep] = key[e]
  }
  const ids = new Map<number, number>()
  const label = new Int32Array(w * h).fill(NONE)
  for (let i = 0; i < label.length; i++) {
    if (!zone[i]) continue
    const r = find(i)
    if (!ids.has(r)) ids.set(r, ids.size)
    label[i] = ids.get(r)!
  }
  return { grid: from, soft, label, n: ids.size, side, drawing: found.likely }
}

/** Clear of any stroke: about the same lightness as the cells round it. */
function calm({ w, h, lab, zone }: Grid, i: number): boolean {
  if (!zone[i]) return false
  const x = i % w
  for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i + w < w * h]] as [number, boolean][])
    if (ok && zone[j] && Math.abs(lab[j * 3] - lab[i * 3]) > 6) return false
  // in the middle of a wide dark stroke all is calm too: only the lighter of two calm places counts
  return lab[i * 3] > 30
}

export type AreaMap = { label: Int32Array; n: number; mean: Lab[]; size: number[] }

export function measure(label: Int32Array, p: Patchwork): AreaMap {
  const a = new Areas(label, count(label), p.grid, p.grid.lab)
  return { label, n: a.n, mean: Array.from({ length: a.n }, (_, i) => a.mean(i)), size: [...a.size] }
}

/** The picture as about `pieces` areas, none smaller than `least` cells or narrower than `width` cells. */
export function areasOf(p: Patchwork, pieces: number, least: number, width: number): AreaMap {
  const { grid, soft, side } = p
  const start = new Areas(p.label, p.n, grid, soft, side)
  // specks go first, then whatever is missed least, then anything still too small to cut
  start.absorb(Math.min(6, least / 4))
  start.reduce(Math.max(pieces * 3, 60))
  start.absorb(least)
  start.reduce(pieces)
  start.blend(8)
  let label = settle(start.map(), grid, Math.max(2, Math.round(width / 3)), 3)
  for (let round = 0; round < 3; round++) {
    label = widen(patches(label, grid.w).label, p, width)
    const a = new Areas(label, count(label), grid, soft, side)
    a.absorb(least)
    label = a.map()
  }
  const { label: done, n } = patches(label, grid.w)
  const end = new Areas(done, n, grid, soft, side)
  end.absorb(least)
  return measure(end.map(), p)
}
