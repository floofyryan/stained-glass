/**
 * Lettering. In lead, block letters become pieces of glass, joined to the design
 * around them. In copper, single-stroke letters are bent from wire or tape.
 * Both are laid out about their middle, then put in place.
 */
import type { LeadLine, Object3D, Pt } from '../model/types'
import { flattenLine } from './bezier'
import { firstHit, type IdFn } from './fixes'
import { GLASS_FONT } from './glassFont'
import { faceAt, faceTo3D } from './object3d'
import { insidePanel, nearestOnEdge, type Panel } from './outline'
import { bbox, type BBox } from './polygon'
import { labelPoint } from './regions'
import { applyAffine, clipLinesToPanel, clipLinesToRect, dedupeLines, KAPPA, transformLine, type Affine, type RectBox } from './shapes'
import { dist } from './vec'
import { WIRE_FONT, type WireStyle } from './wireFont'

export type { WireStyle }
/** What joins glass letters to the rest: a strip right across, or a box with one line from each corner. */
export type TextAround = 'strip' | 'box'

/** Letters laid out about (0, 0), upright. */
export type TextLayout = {
  /** as tall as this (a capital's height) */
  height: number
  lines: LeadLine[]
  /** how far the letters reach */
  box: BBox
  /** a point in each piece of glass that is part of a letter */
  seeds: Pt[]
  /** each piece of a letter, for showing it filled */
  parts: LeadLine[][]
  /** characters there is no letter for */
  missing: string[]
}

/** The tallest and shortest letters on offer, and the smallest glass ones that are still easy to cut. */
export const TEXT_SIZES = { lead: { min: 1, max: 24, easy: 3 }, copper: { min: 0.25, max: 24 } }

const P = (x: number, y: number): Pt => ({ x, y })
const plainBase = (c: string) => c.normalize('NFD').replace(/\p{M}/gu, '')
const TIDY: Record<string, string> = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...' }
const tidy = (s: string) => [...s.replace(/\s+/g, ' ').trim()].map((c) => TIDY[c] ?? c).join('')

// ---------------------------------------------------------------------------
// glass letters

/** A shape from the font (see glassFont) as lines, in units. */
function partLines(part: string): LeadLine[] {
  const c = part.split(' ').map((p) => p.split(','))
  return c.flatMap(([x, y, side], i) => {
    const a = P(+x, +y)
    const n = c[(i + 1) % c.length]
    const b = P(+n[0], +n[1])
    if (!side) return dist(a, b) > 1e-9 ? [{ id: '', p0: a, p1: b }] : []
    const k = KAPPA
    if (side === 'h') return [{ id: '', p0: a, c1: P(a.x + (b.x - a.x) * k, a.y), c2: P(b.x, b.y + (a.y - b.y) * k), p1: b }]
    if (side === 'v') return [{ id: '', p0: a, c1: P(a.x, a.y + (b.y - a.y) * k), c2: P(b.x + (a.x - b.x) * k, b.y), p1: b }]
    // part of a circle, bowed out by `side`
    const s = +side
    const chord = dist(a, b)
    const half = 2 * Math.atan((2 * s) / chord)
    const r = chord / 2 / Math.sin(half)
    const h = (4 / 3) * Math.tan(half / 2) * r
    const u = P((b.x - a.x) / chord, (b.y - a.y) / chord)
    const out = P(u.y, -u.x)
    const cos = Math.cos(half)
    const sin = Math.sin(half)
    return [{ id: '', p0: a, c1: P(a.x + (u.x * cos + out.x * sin) * h, a.y + (u.y * cos + out.y * sin) * h), c2: P(b.x - (u.x * cos - out.x * sin) * h, b.y - (u.y * cos - out.y * sin) * h), p1: b }]
  })
}

/** Straight lines that overlap or follow on become one. */
function joinStraight(lines: LeadLine[]): LeadLine[] {
  const rows = new Map<string, { o: Pt; d: Pt; iv: [number, number][] }>()
  for (const l of lines) {
    let d = P(l.p1.x - l.p0.x, l.p1.y - l.p0.y)
    const len = Math.hypot(d.x, d.y)
    if (len < 1e-6) continue
    d = P(d.x / len, d.y / len)
    if (d.x < -1e-6 || (Math.abs(d.x) <= 1e-6 && d.y < 0)) d = P(-d.x, -d.y)
    const off = -d.y * l.p0.x + d.x * l.p0.y
    const key = [Math.round(Math.atan2(d.y, d.x) * 2000), Math.round(off * 500)]
    // look at the neighbouring rows too, so rounding never keeps a pair apart
    let row
    for (const i of [0, -1, 1]) for (const j of [0, -1, 1]) row ??= rows.get(`${key[0] + i}:${key[1] + j}`)
    if (!row) rows.set(key.join(':'), (row = { o: P(-d.y * off, d.x * off), d, iv: [] }))
    const t = (p: Pt) => (p.x - row.o.x) * row.d.x + (p.y - row.o.y) * row.d.y
    const [a, b] = [t(l.p0), t(l.p1)]
    row.iv.push(a < b ? [a, b] : [b, a])
  }
  const out: LeadLine[] = []
  for (const { o, d, iv } of rows.values()) {
    iv.sort((a, b) => a[0] - b[0])
    let cur = iv[0]
    const put = () => out.push({ id: '', p0: P(o.x + d.x * cur[0], o.y + d.y * cur[0]), p1: P(o.x + d.x * cur[1], o.y + d.y * cur[1]) })
    for (const x of iv.slice(1)) {
      if (x[0] <= cur[1] + 1e-4) cur = [cur[0], Math.max(cur[1], x[1])]
      else {
        put()
        cur = x
      }
    }
    put()
  }
  return out
}

const isStraight = (l: LeadLine) => !l.c1

/** The letters a piece of glass lettering is made of: capitals, without accents, “&” as “+”. */
function glassChars(text: string): { chars: string[]; missing: string[] } {
  const missing = new Set<string>()
  const chars: string[] = []
  for (const c of plainBase(tidy(text).replace(/&/g, '+').replace(/,/g, '.').toUpperCase())) {
    if (c === ' ' || GLASS_FONT[c]) chars.push(c)
    else missing.add(c)
  }
  // a letter that isn't there leaves no gap behind
  while (chars[0] === ' ') chars.shift()
  while (chars[chars.length - 1] === ' ') chars.pop()
  return { chars, missing: [...missing] }
}

export function glassText(text: string, height: number): TextLayout {
  const u = height / 10
  // the glass between two letters has to be wide enough to cut
  const gap = Math.max(1.6 * u, 0.42)
  const { chars, missing } = glassChars(text)
  let x = 0
  const parts: LeadLine[][] = []
  const cuts: LeadLine[] = []
  for (const c of chars) {
    const g = c === ' ' ? { w: 2.2, parts: [] } : GLASS_FONT[c]
    const at = (l: LeadLine) => transformLine(l, [u, 0, 0, u, x, -height / 2], '')
    parts.push(...g.parts.map((p) => partLines(p).map(at)))
    for (const s of g.cuts ?? []) cuts.push(at(partLines(s)[0]))
    x += g.w * u + gap
  }
  const width = Math.max(0, x - gap)
  const shift = (l: LeadLine) => transformLine(l, [1, 0, 0, 1, -width / 2, 0], '')
  const placed = parts.map((p) => p.map(shift))
  const all = [...placed.flat(), ...cuts.map(shift)]
  // sides along the top and bottom are the lines the letters stand between
  const onRail = (l: LeadLine) => [1, -1].some((s) => Math.abs(l.p0.y - (s * height) / 2) < 1e-6 && Math.abs(l.p1.y - (s * height) / 2) < 1e-6)
  return {
    height,
    lines: [...joinStraight(all.filter((l) => isStraight(l) && !onRail(l))), ...dedupeLines(all.filter((l) => !isStraight(l)))],
    box: { minX: -width / 2, maxX: width / 2, minY: -height / 2, maxY: height / 2 },
    seeds: placed.map((p) => labelPoint(p.flatMap((l) => flattenLine(l, 0.005).slice(0, -1)))),
    parts: placed,
    missing,
  }
}

// ---------------------------------------------------------------------------
// wire letters

export function wireText(text: string, style: WireStyle, height: number): TextLayout {
  const font = WIRE_FONT[style]
  const u = height / 1000
  const missing = new Set<string>()
  const lines: LeadLine[] = []
  let x = 0
  for (const c of tidy(text)) {
    const g = font[c] ?? font[plainBase(c)]
    if (!g) {
      missing.add(c)
      continue
    }
    const pt = (a: string, b: string) => P(x + +a * u, +b * u + height / 2)
    let last = P(0, 0)
    for (const [, cmd, rest] of g[1].matchAll(/([MLC])([-\d ]+)/g)) {
      const n = rest.trim().split(' ')
      const end = pt(n[n.length - 2], n[n.length - 1])
      if (cmd === 'L') lines.push({ id: '', p0: last, p1: end })
      if (cmd === 'C') lines.push({ id: '', p0: last, c1: pt(n[0], n[1]), c2: pt(n[2], n[3]), p1: end })
      last = end
    }
    // these fonts leave a wide gap between words
    x += g[0] * u * (c === ' ' ? 0.6 : 1)
  }
  const b = lines.length ? bbox(lines.flatMap((l) => flattenLine(l, 0.01))) : { minX: 0, maxX: 0, minY: 0, maxY: 0 }
  const mid = (b.minX + b.maxX) / 2
  return { height, lines: lines.map((l) => transformLine(l, [1, 0, 0, 1, -mid, 0], '')), box: { ...b, minX: b.minX - mid, maxX: b.maxX - mid }, seeds: [], parts: [], missing: [...missing] }
}

// ---------------------------------------------------------------------------
// where it goes

export const turned = (deg: number, at: Pt): Affine => {
  const r = (deg * Math.PI) / 180
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), at.x, at.y]
}
export const undo = ([a, b, c, d, e, f]: Affine): Affine => [a, c, b, d, -(a * e + b * f), -(c * e + d * f)]

/** The turn that makes something upright on a face of a 3D object, as it stands; 0 for a lid or a base. */
export function faceUpright(o: Object3D, face: number): number {
  const f = o.faces[face]
  const to3 = faceTo3D(f)
  const h = (p: Pt) => to3(p)[1]
  const q = f.net[0]
  const up = P(h(P(q.x + 1, q.y)) - h(q), h(P(q.x, q.y + 1)) - h(q))
  if (Math.hypot(up.x, up.y) < 0.2) return 0
  const deg = (Math.atan2(up.x, -up.y) * 180) / Math.PI
  return Math.round(deg * 1e4) / 1e4
}

export type TextPlace = {
  /** turned and moved into place by this */
  m: Affine
  layout: TextLayout
  /** the middle of the space it is in, where the letters are in line with it */
  centred: { x: boolean; y: boolean }
  /** the letters had to be made smaller than asked to fit */
  shrunk: boolean
  /** for glass: the box round the letters, reaching the edge where only a sliver would be left */
  box: RectBox
}

/** The least glass worth leaving between lettering and the edge. */
const SLIVER = 0.45

/**
 * Settle text near a point: on the panel (or the face of a 3D object there), the
 * right way up, no bigger than there is room for, and centred when it is close.
 */
export function placeText(make: (height: number) => TextLayout, o: { height: number; at: Pt; turn: number; panel: Panel; object?: Object3D; glass: boolean; /** how near the middle counts as in the middle */ snap?: number }): TextPlace {
  const face = o.object ? faceAt(o.object, o.at) : -1
  const angle = o.turn + (o.object && face >= 0 ? faceUpright(o.object, face) : 0)
  const spin = turned(angle, P(0, 0))
  const back = undo(spin)
  const room = bbox((face >= 0 ? o.object!.faces[face].net : o.panel.rect ? [P(0, 0), P(o.panel.width, 0), P(o.panel.width, o.panel.height), P(0, o.panel.height)] : o.panel.polys.flat()).map((q) => applyAffine(back, q)))
  const W = room.maxX - room.minX
  const H = room.maxY - room.minY
  // glass letters stand inside a box, with some glass at each end
  const ends = (h: number) => (o.glass ? Math.max(0.18 * h, 0.45) : 0)
  let height = o.height
  let layout = make(height)
  for (let i = 0; i < 6; i++) {
    const w = layout.box.maxX - layout.box.minX + 2 * ends(height)
    const k = Math.min(W / (w || 1), H / (layout.box.maxY - layout.box.minY || 1))
    if (k >= 1 - 1e-9) break
    height *= k * (i ? 0.995 : 1)
    layout = make(height)
  }
  const pad = ends(height)
  const at = applyAffine(back, o.at)
  const mid = P((room.minX + room.maxX) / 2, (room.minY + room.maxY) / 2)
  const near = o.snap ?? 0
  if (Math.abs(at.x - mid.x) <= near) at.x = mid.x
  if (Math.abs(at.y - mid.y) <= near) at.y = mid.y
  const b = layout.box
  const hold = (v: number, lo: number, hi: number, middle: number) => (lo > hi ? middle : Math.min(hi, Math.max(lo, v)))
  at.x = hold(at.x, room.minX - b.minX + pad, room.maxX - b.maxX - pad, mid.x - (b.minX + b.maxX) / 2)
  at.y = hold(at.y, room.minY - b.minY, room.maxY - b.maxY, mid.y - (b.minY + b.maxY) / 2)
  const box = { x0: b.minX - pad, x1: b.maxX + pad, y0: b.minY, y1: b.maxY }
  if (o.glass) {
    // rather than leave a sliver, sit on the edge, or run the box out to it
    if (at.y + box.y0 - room.minY < SLIVER) at.y = room.minY - box.y0
    else if (room.maxY - at.y - box.y1 < SLIVER) at.y = room.maxY - box.y1
    if (at.x + box.x0 - room.minX < SLIVER) box.x0 = room.minX - at.x
    if (room.maxX - at.x - box.x1 < SLIVER) box.x1 = room.maxX - at.x
  }
  return { m: turned(angle, applyAffine(spin, at)), layout, centred: { x: Math.abs(at.x - mid.x) < 1e-6, y: Math.abs(at.y - mid.y) < 1e-6 }, shrunk: height < o.height - 1e-3, box }
}

/** Glass letters set into the lead: what they cover is cleared, and their box is joined to what is around it. */
export function setInLead(place: TextPlace, around: TextAround, lines: LeadLine[], panel: Panel, id: IdFn): { lines: LeadLine[]; seeds: Pt[] } {
  const { m, layout, box: r } = place
  const back = undo(m)
  const kept = lines.flatMap((l) => {
    const local = transformLine(l, back, l.id)
    const parts = clipLinesToRect([local], r, 'outside', id)
    const same = parts.length === 1 && dist(parts[0].p0, local.p0) < 1e-6 && dist(parts[0].p1, local.p1) < 1e-6
    return same ? [l] : parts.map((x) => transformLine(x, m, x.id))
  })
  // a line on from a corner of the box, to the first lead or edge it meets
  const run = (x: number, y: number, dx: number, dy: number): LeadLine[] => {
    const from = applyAffine(m, P(x, y))
    if (!insidePanel(panel, from) || nearestOnEdge(panel, from).d < 0.01) return []
    const o = applyAffine(m, P(0, 0))
    const d = applyAffine(m, P(dx, dy))
    const hit = firstHit(from, P(d.x - o.x, d.y - o.y), kept, '', panel)
    if (!hit) return []
    const h = applyAffine(back, hit)
    return [{ id: '', p0: P(x, y), p1: dx ? P(h.x, y) : P(x, h.y) }]
  }
  const side = (x0: number, y0: number, x1: number, y1: number): LeadLine => ({ id: '', p0: P(x0, y0), p1: P(x1, y1) })
  const frame = [
    side(r.x0, r.y0, r.x1, r.y0),
    side(r.x0, r.y1, r.x1, r.y1),
    ...run(r.x0, r.y0, -1, 0),
    ...run(r.x1, r.y1, 1, 0),
    ...(around === 'box' ? [side(r.x0, r.y0, r.x0, r.y1), side(r.x1, r.y0, r.x1, r.y1), ...run(r.x1, r.y0, 0, -1), ...run(r.x0, r.y1, 0, 1)] : [...run(r.x1, r.y0, 1, 0), ...run(r.x0, r.y1, -1, 0)]),
  ]
  const made = [...joinStraight(frame), ...layout.lines].map((l) => transformLine(l, m, id()))
  return { lines: [...kept, ...dedupeLines(clipLinesToPanel(made, panel, 'inside', id), kept)], seeds: layout.seeds.map((s) => applyAffine(m, s)) }
}
