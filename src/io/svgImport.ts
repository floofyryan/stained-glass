/**
 * Turn an SVG drawing into lead lines. Paths, lines, polylines, polygons,
 * rectangles, circles and ellipses are read (with transforms, viewBox and
 * units), arcs become cubic Béziers, and the result is cleaned: zero-length
 * bits dropped, nearly-touching ends joined, shared outlines deduplicated.
 */
import type { LeadLine, Pt } from '../model/types'
import { IDENTITY, applyAffine, dedupeLines, multiply, clipLinesToRect, clipLinesToPanel, type Affine } from '../geometry/shapes'
import { nearestOnEdge, type Panel } from '../geometry/outline'

export type Seg = { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }

// ---------------------------------------------------------------------------
// numbers, lengths, transforms

const NUM = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g

const UNIT_IN: Record<string, number> = { '': 1 / 96, px: 1 / 96, pt: 1 / 72, pc: 1 / 6, mm: 1 / 25.4, cm: 1 / 2.54, in: 1, q: 1 / 101.6, em: 16 / 96, ex: 8 / 96 }

/** A length in inches, or null for percentages and junk. */
export function parseLengthInches(v: string | null | undefined): number | null {
  if (!v) return null
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)\s*$/.exec(v)
  if (!m) return null
  const u = m[2].toLowerCase()
  if (!(u in UNIT_IN)) return null
  return parseFloat(m[1]) * UNIT_IN[u]
}

const num = (v: string | null | undefined, d = 0) => {
  if (v == null) return d
  const x = parseFloat(v)
  return Number.isFinite(x) ? x : d
}

export function parseTransform(s: string | null | undefined): Affine {
  let m: Affine = IDENTITY
  if (!s) return m
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g
  let r: RegExpExecArray | null
  while ((r = re.exec(s))) {
    const a = (r[2].match(NUM) ?? []).map(Number)
    let t: Affine = IDENTITY
    switch (r[1]) {
      case 'matrix':
        if (a.length === 6) t = a as Affine
        break
      case 'translate':
        t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]
        break
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]
        break
      case 'rotate': {
        const th = ((a[0] ?? 0) * Math.PI) / 180
        const c = Math.cos(th)
        const sn = Math.sin(th)
        const cx = a[1] ?? 0
        const cy = a[2] ?? 0
        t = [c, sn, -sn, c, cx - c * cx + sn * cy, cy - sn * cx - c * cy]
        break
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0]
        break
      case 'skewY':
        t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]
        break
    }
    m = multiply(m, t)
  }
  return m
}

// ---------------------------------------------------------------------------
// path data

/** Endpoint-parameterised SVG arc to cubic segments (≤ 90° each). */
export function arcToCubics(p0: Pt, rx: number, ry: number, phiDeg: number, largeArc: boolean, sweep: boolean, p1: Pt): Seg[] {
  if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-12) return []
  rx = Math.abs(rx)
  ry = Math.abs(ry)
  if (rx < 1e-12 || ry < 1e-12) return [{ p0, p1 }]
  const phi = (phiDeg * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (p0.x - p1.x) / 2
  const dy = (p0.y - p1.y) / 2
  const x1 = cos * dx + sin * dy
  const y1 = -sin * dx + cos * dy
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const num2 = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1
  let co = Math.sqrt(Math.max(0, num2 / den))
  if (largeArc === sweep) co = -co
  const cxp = (co * rx * y1) / ry
  const cyp = (-co * ry * x1) / rx
  const cx = cos * cxp - sin * cyp + (p0.x + p1.x) / 2
  const cy = sin * cxp + cos * cyp + (p0.y + p1.y) / 2
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    return a
  }
  const th1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
  let dth = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
  if (!sweep && dth > 0) dth -= 2 * Math.PI
  if (sweep && dth < 0) dth += 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9))
  const step = dth / n
  const k = (4 / 3) * Math.tan(step / 4)
  const pt = (t: number): Pt => ({ x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos })
  const d = (t: number): Pt => ({ x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos })
  const out: Seg[] = []
  let prev = p0
  for (let i = 0; i < n; i++) {
    const a = th1 + i * step
    const b = a + step
    const end = i === n - 1 ? p1 : pt(b)
    const da = d(a)
    const db = d(b)
    out.push({ p0: prev, c1: { x: prev.x + k * da.x, y: prev.y + k * da.y }, c2: { x: end.x - k * db.x, y: end.y - k * db.y }, p1: end })
    prev = end
  }
  return out
}

/** Parse SVG path data into straight and cubic segments (user units). */
export function parsePathData(d: string): Seg[] {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []
  const out: Seg[] = []
  let i = 0
  let cmd = ''
  let cur: Pt = { x: 0, y: 0 }
  let start: Pt = { x: 0, y: 0 }
  let lastC2: Pt | null = null // for S
  let lastQ: Pt | null = null // for T
  const isCmd = (t: string) => /^[A-Za-z]$/.test(t)
  const nextNum = () => {
    if (i >= tokens.length || isCmd(tokens[i])) throw new Error('bad path')
    return parseFloat(tokens[i++])
  }
  // arc flags may be written without separators ("a1 1 0 01 5 5")
  const nextFlag = () => {
    if (i >= tokens.length) throw new Error('bad path')
    const t = tokens[i]
    if (t[0] === '0' || t[0] === '1') {
      if (t.length > 1) {
        tokens[i] = t.slice(1)
        return t[0] === '1'
      }
      i++
      return t === '1'
    }
    throw new Error('bad flag')
  }
  try {
    while (i < tokens.length) {
      if (isCmd(tokens[i])) cmd = tokens[i++]
      else if (!cmd) break
      const rel = cmd === cmd.toLowerCase()
      const C = cmd.toUpperCase()
      const P = (x: number, y: number): Pt => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y })
      switch (C) {
        case 'M': {
          cur = P(nextNum(), nextNum())
          start = cur
          cmd = rel ? 'l' : 'L' // further pairs are line-tos
          lastC2 = lastQ = null
          break
        }
        case 'L': {
          const p = P(nextNum(), nextNum())
          out.push({ p0: cur, p1: p })
          cur = p
          lastC2 = lastQ = null
          break
        }
        case 'H': {
          const x = nextNum()
          const p = { x: rel ? cur.x + x : x, y: cur.y }
          out.push({ p0: cur, p1: p })
          cur = p
          lastC2 = lastQ = null
          break
        }
        case 'V': {
          const y = nextNum()
          const p = { x: cur.x, y: rel ? cur.y + y : y }
          out.push({ p0: cur, p1: p })
          cur = p
          lastC2 = lastQ = null
          break
        }
        case 'C': {
          const c1 = P(nextNum(), nextNum())
          const c2 = P(nextNum(), nextNum())
          const p = P(nextNum(), nextNum())
          out.push({ p0: cur, c1, c2, p1: p })
          cur = p
          lastC2 = c2
          lastQ = null
          break
        }
        case 'S': {
          const c1 = lastC2 ? { x: 2 * cur.x - lastC2.x, y: 2 * cur.y - lastC2.y } : cur
          const c2 = P(nextNum(), nextNum())
          const p = P(nextNum(), nextNum())
          out.push({ p0: cur, c1, c2, p1: p })
          cur = p
          lastC2 = c2
          lastQ = null
          break
        }
        case 'Q': {
          const q = P(nextNum(), nextNum())
          const p = P(nextNum(), nextNum())
          out.push(quad(cur, q, p))
          cur = p
          lastQ = q
          lastC2 = null
          break
        }
        case 'T': {
          const q: Pt = lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : cur
          const p = P(nextNum(), nextNum())
          out.push(quad(cur, q, p))
          cur = p
          lastQ = q
          lastC2 = null
          break
        }
        case 'A': {
          const rx = nextNum()
          const ry = nextNum()
          const rot = nextNum()
          const large = nextFlag()
          const sweep = nextFlag()
          const p = P(nextNum(), nextNum())
          out.push(...arcToCubics(cur, rx, ry, rot, large, sweep, p))
          cur = p
          lastC2 = lastQ = null
          break
        }
        case 'Z': {
          if (Math.hypot(cur.x - start.x, cur.y - start.y) > 1e-12) out.push({ p0: cur, p1: start })
          cur = start
          lastC2 = lastQ = null
          break
        }
        default:
          i++
      }
    }
  } catch {
    // keep what parsed before the error, as browsers do
  }
  return out
}

function quad(p0: Pt, q: Pt, p1: Pt): Seg {
  return { p0, c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) }, c2: { x: p1.x + (2 / 3) * (q.x - p1.x), y: p1.y + (2 / 3) * (q.y - p1.y) }, p1 }
}

const polyPoints = (s: string | null, close: boolean): Seg[] => {
  const a = (s?.match(NUM) ?? []).map(Number)
  const pts: Pt[] = []
  for (let i = 0; i + 1 < a.length; i += 2) pts.push({ x: a[i], y: a[i + 1] })
  const out: Seg[] = []
  for (let i = 0; i + 1 < pts.length; i++) out.push({ p0: pts[i], p1: pts[i + 1] })
  if (close && pts.length > 2) out.push({ p0: pts[pts.length - 1], p1: pts[0] })
  return out
}

const ellipseSegs = (cx: number, cy: number, rx: number, ry: number): Seg[] => {
  if (rx <= 0 || ry <= 0) return []
  const a = arcToCubics({ x: cx + rx, y: cy }, rx, ry, 0, false, true, { x: cx - rx, y: cy })
  const b = arcToCubics({ x: cx - rx, y: cy }, rx, ry, 0, false, true, { x: cx + rx, y: cy })
  return [...a, ...b]
}

function rectSegs(x: number, y: number, w: number, h: number, rx: number, ry: number): Seg[] {
  if (w <= 0 || h <= 0) return []
  if (rx <= 0 && ry <= 0) return polyPoints(`${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}`, true)
  rx = Math.min(rx || ry, w / 2)
  ry = Math.min(ry || rx, h / 2)
  const d = `M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z`
  return parsePathData(d)
}

// ---------------------------------------------------------------------------
// documents

export type SvgReadResult = {
  /** segments in inches at the drawing's natural size, origin at the drawing's top-left */
  segments: Seg[]
  width: number
  height: number
  warnings: string[]
}

const SKIP = new Set(['defs', 'clippath', 'mask', 'symbol', 'marker', 'pattern', 'title', 'desc', 'metadata', 'style', 'script', 'lineargradient', 'radialgradient', 'filter', 'foreignobject'])

function styleProp(el: Element, prop: string): string | null {
  const st = el.getAttribute('style')
  if (st) {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(st)
    if (m) return m[1].trim()
  }
  return el.getAttribute(prop)
}

/** Read an SVG document. `parser` defaults to the browser's DOMParser. */
export function readSvg(text: string, parser?: { parseFromString(s: string, type: string): Document }): SvgReadResult {
  const P = parser ?? new DOMParser()
  const doc = P.parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error("This file isn't a readable SVG drawing.")
  const warnings = new Set<string>()

  // size and the viewBox → inches mapping
  const vb = (root.getAttribute('viewBox')?.match(NUM) ?? []).map(Number)
  const wIn = parseLengthInches(root.getAttribute('width'))
  const hIn = parseLengthInches(root.getAttribute('height'))
  let base: Affine
  let width: number
  let height: number
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    width = wIn ?? (hIn ? (hIn * vb[2]) / vb[3] : vb[2] / 96)
    height = hIn ?? (wIn ? (wIn * vb[3]) / vb[2] : vb[3] / 96)
    const s = Math.min(width / vb[2], height / vb[3])
    const ox = (width - vb[2] * s) / 2
    const oy = (height - vb[3] * s) / 2
    base = [s, 0, 0, s, ox - vb[0] * s, oy - vb[1] * s]
  } else {
    width = wIn ?? 0
    height = hIn ?? 0
    base = [1 / 96, 0, 0, 1 / 96, 0, 0]
  }

  const byId = new Map<string, Element>()
  for (const el of Array.from(doc.querySelectorAll('[id]'))) byId.set(el.getAttribute('id')!, el)

  const segs: Seg[] = []
  const emit = (list: Seg[], m: Affine) => {
    for (const s of list) {
      const o: Seg = { p0: applyAffine(m, s.p0), p1: applyAffine(m, s.p1) }
      if (s.c1 && s.c2) {
        o.c1 = applyAffine(m, s.c1)
        o.c2 = applyAffine(m, s.c2)
      }
      segs.push(o)
    }
  }
  const walk = (el: Element, m: Affine, depth: number) => {
    if (depth > 40) return
    const tag = el.tagName.toLowerCase().replace(/^svg:/, '')
    if (SKIP.has(tag)) return
    if (styleProp(el, 'display') === 'none' || styleProp(el, 'visibility') === 'hidden') return
    const t = el === root ? m : multiply(m, parseTransform(el.getAttribute('transform')))
    const n = (a: string) => num(el.getAttribute(a))
    switch (tag) {
      case 'svg':
        if (el !== root) {
          const tt = multiply(t, [1, 0, 0, 1, n('x'), n('y')])
          for (const c of Array.from(el.children)) walk(c, tt, depth + 1)
          return
        }
        break
      case 'path':
        emit(parsePathData(el.getAttribute('d') ?? ''), t)
        return
      case 'line':
        emit([{ p0: { x: n('x1'), y: n('y1') }, p1: { x: n('x2'), y: n('y2') } }], t)
        return
      case 'polyline':
        emit(polyPoints(el.getAttribute('points'), false), t)
        return
      case 'polygon':
        emit(polyPoints(el.getAttribute('points'), true), t)
        return
      case 'rect':
        emit(rectSegs(n('x'), n('y'), n('width'), n('height'), n('rx'), n('ry')), t)
        return
      case 'circle':
        emit(ellipseSegs(n('cx'), n('cy'), n('r'), n('r')), t)
        return
      case 'ellipse':
        emit(ellipseSegs(n('cx'), n('cy'), n('rx'), n('ry')), t)
        return
      case 'use': {
        const href = (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '').replace(/^#/, '')
        const target = byId.get(href)
        if (target) {
          const tt = multiply(t, [1, 0, 0, 1, n('x'), n('y')])
          const ttag = target.tagName.toLowerCase()
          if (ttag === 'symbol') for (const c of Array.from(target.children)) walk(c, tt, depth + 1)
          else walk(target, tt, depth + 1)
        }
        return
      }
      case 'text':
      case 'tspan':
        warnings.add('Text was skipped: convert text to paths in your drawing program first.')
        return
      case 'image':
        warnings.add('Embedded pictures were skipped: only lines and shapes are read.')
        return
    }
    for (const c of Array.from(el.children)) walk(c, t, depth + 1)
  }
  walk(root, base, 0)

  // a drawing with no stated size: use its bounds
  if (!(width > 0) || !(height > 0)) {
    const b = segBounds(segs)
    width = Math.max(1e-6, b.maxX - Math.min(0, b.minX))
    height = Math.max(1e-6, b.maxY - Math.min(0, b.minY))
  }
  return { segments: segs, width, height, warnings: [...warnings] }
}

export function segBounds(segs: Seg[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const s of segs)
    for (const p of [s.p0, s.p1, s.c1, s.c2]) {
      if (!p) continue
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  return { minX, minY, maxX, maxY }
}

// ---------------------------------------------------------------------------
// placing and cleaning

export type PlaceOptions = {
  /** 'fit': scale to fit the panel inside `margin`; 'width': make the drawing `width` inches wide; 'actual': natural size */
  size: 'fit' | 'width' | 'actual'
  width?: number
  margin: number
  /** join ends closer than this (inches) */
  join: number
  /** cut lines at the panel edge */
  clip: boolean
}

/** Scale, centre on the panel, join ends, drop duplicates and clip. */
export function placeDrawing(r: SvgReadResult, panelW: number, panelH: number, o: PlaceOptions, id: () => string, panel?: Panel): LeadLine[] {
  if (!r.segments.length) return []
  const b = segBounds(r.segments)
  const bw = Math.max(1e-9, b.maxX - b.minX)
  const bh = Math.max(1e-9, b.maxY - b.minY)
  let s = 1
  if (o.size === 'fit') s = Math.min((panelW - 2 * o.margin) / bw, (panelH - 2 * o.margin) / bh)
  else if (o.size === 'width' && o.width) s = o.width / bw
  if (!(s > 0)) s = 1
  const ox = (panelW - bw * s) / 2 - b.minX * s
  const oy = (panelH - bh * s) / 2 - b.minY * s
  const T = (p: Pt): Pt => ({ x: p.x * s + ox, y: p.y * s + oy })
  let lines: LeadLine[] = r.segments.map((g) => {
    const l: LeadLine = { id: '', p0: T(g.p0), p1: T(g.p1) }
    if (g.c1 && g.c2) {
      l.c1 = T(g.c1)
      l.c2 = T(g.c2)
    }
    return l
  })
  lines = joinEnds(lines, o.join).map((l) => straighten({ ...l, id: id() }))
  lines = lines.filter((l) => Math.hypot(l.p1.x - l.p0.x, l.p1.y - l.p0.y) > 1e-6 || l.c1)
  lines = dedupeLines(lines)
  if (o.clip && panel && !panel.rect) {
    // ends within the join distance of the outline go onto it, then cut at it
    const snap = (p: Pt): Pt => {
      const e = nearestOnEdge(panel, p)
      return e.d < o.join ? e.point : p
    }
    lines = clipLinesToPanel(lines.map((l) => ({ ...l, p0: snap(l.p0), p1: snap(l.p1) })), panel, 'inside', id)
  } else if (o.clip) {
    // also snap ends that land just outside/inside the edge onto it
    const W = panelW
    const H = panelH
    const snap = (p: Pt): Pt => ({ x: Math.abs(p.x) < o.join ? 0 : Math.abs(p.x - W) < o.join ? W : p.x, y: Math.abs(p.y) < o.join ? 0 : Math.abs(p.y - H) < o.join ? H : p.y })
    lines = lines.map((l) => ({ ...l, p0: snap(l.p0), p1: snap(l.p1) }))
    lines = clipLinesToRect(lines, { x0: 0, y0: 0, x1: W, y1: H }, 'inside', id)
  }
  return lines
}

/** Merge endpoints closer than tol into their average (so outlines close up). */
export function joinEnds(lines: LeadLine[], tol: number): LeadLine[] {
  if (tol <= 0) return lines
  const pts: Pt[] = []
  for (const l of lines) pts.push(l.p0, l.p1)
  const parent = pts.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const cell = Math.max(tol, 1e-9)
  const grid = new Map<string, number[]>()
  pts.forEach((p, i) => {
    const gx = Math.floor(p.x / cell)
    const gy = Math.floor(p.y / cell)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) if (Math.hypot(pts[j].x - p.x, pts[j].y - p.y) <= tol) parent[find(i)] = find(j)
    const k = `${gx},${gy}`
    const list = grid.get(k) ?? []
    list.push(i)
    grid.set(k, list)
  })
  const sum = new Map<number, { x: number; y: number; n: number }>()
  pts.forEach((p, i) => {
    const r = find(i)
    const s = sum.get(r) ?? { x: 0, y: 0, n: 0 }
    s.x += p.x
    s.y += p.y
    s.n++
    sum.set(r, s)
  })
  const at = (i: number): Pt => {
    const s = sum.get(find(i))!
    return { x: s.x / s.n, y: s.y / s.n }
  }
  return lines.map((l, k) => {
    const p0 = at(2 * k)
    const p1 = at(2 * k + 1)
    const out: LeadLine = { ...l, p0, p1 }
    if (l.c1 && l.c2) {
      // carry the handles with their ends
      out.c1 = { x: l.c1.x + p0.x - l.p0.x, y: l.c1.y + p0.y - l.p0.y }
      out.c2 = { x: l.c2.x + p1.x - l.p1.x, y: l.c2.y + p1.y - l.p1.y }
    }
    return out
  })
}

/** A cubic whose handles sit on its chord is stored as a straight line. */
function straighten(l: LeadLine): LeadLine {
  if (!l.c1 || !l.c2) return l
  const dx = l.p1.x - l.p0.x
  const dy = l.p1.y - l.p0.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return l
  const off = (p: Pt) => Math.abs((p.x - l.p0.x) * dy - (p.y - l.p0.y) * dx) / len
  const along = (p: Pt) => ((p.x - l.p0.x) * dx + (p.y - l.p0.y) * dy) / (len * len)
  if (off(l.c1) < 1e-4 && off(l.c2) < 1e-4 && along(l.c1) >= -1e-6 && along(l.c1) <= 1 + 1e-6 && along(l.c2) >= -1e-6 && along(l.c2) <= 1 + 1e-6) return { id: l.id, p0: l.p0, p1: l.p1 }
  return l
}
