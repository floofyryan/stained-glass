/**
 * Panel outlines. A panel is a shape inside its width × height box: a rectangle,
 * rounded rectangle, oval (a circle when the box is square), round-topped arch,
 * pointed (gothic) arch, or a polygon. The outline is a closed loop of lead lines
 * (straight or cubic) and plays the part the rectangle's four edges used to.
 */
import type { LeadLine, PanelShape, Pt } from '../model/types'
import { flattenLine, nearestOnLine } from './bezier'
import { pointInPolygon, signedArea } from './polygon'
import { flattenLoops, outlineLoops } from './loops'
export { flattenLoops, outlineLoops }

export type Panel = {
  width: number
  height: number
  shape: PanelShape
  /** true for a plain rectangle: the fast, exact rectangle code paths apply */
  rect: boolean
  /** the outline as a closed loop of lines */
  lines: LeadLine[]
  /** the outline flattened finely, for inside tests (the first loop) */
  poly: Pt[]
  /** every loop of the outline flattened: one, or several for a 3D object laid out in separate parts */
  polys: Pt[][]
  /** fixed seams inside the panel (the folds of a 3D object's net) */
  folds: LeadLine[]
}

export const SHAPE_LABELS: Record<PanelShape['kind'], string> = {
  rect: 'Rectangle',
  rounded: 'Rounded corners',
  oval: 'Oval or circle',
  arch: 'Round arch',
  gothic: 'Pointed arch',
  polygon: 'Polygon',
  custom: 'Custom',
}

const P = (x: number, y: number): Pt => ({ x, y })
const OUTLINE = '__border'

/** Settings with defaults filled in and clamped to what fits the box. */
export function shapeParams(W: number, H: number, s: PanelShape | undefined) {
  const kind = s?.kind ?? 'rect'
  const radius = Math.max(0, Math.min(s?.radius ?? Math.min(W, H) / 6, Math.min(W, H) / 2))
  const sides = Math.max(3, Math.min(16, Math.round(s?.sides ?? 8)))
  // a round arch rises at most to the full height; a pointed arch needs at least half the width
  const archRise = Math.max(0.1, Math.min(s?.rise ?? W / 2, H))
  const gothicRise = Math.max(W / 2, Math.min(s?.rise ?? (W * Math.sqrt(3)) / 2, H))
  return { kind, radius, sides, rise: kind === 'gothic' ? gothicRise : archRise }
}

/** An elliptical arc as cubics of at most 90° each, from angle a0 to a1 (radians, y down). */
export function arcLines(c: Pt, rx: number, ry: number, a0: number, a1: number, start?: Pt, end?: Pt): Omit<LeadLine, 'id'>[] {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9))
  const at = (a: number) => P(c.x + rx * Math.cos(a), c.y + ry * Math.sin(a))
  const d = (a: number) => P(-rx * Math.sin(a), ry * Math.cos(a))
  const out: Omit<LeadLine, 'id'>[] = []
  let prev = start ?? at(a0)
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    const b = a0 + ((a1 - a0) * (i + 1)) / n
    const k = (4 / 3) * Math.tan((b - a) / 4)
    const pb = i === n - 1 && end ? end : at(b)
    const da = d(a)
    const db = d(b)
    out.push({ p0: prev, c1: P(prev.x + k * da.x, prev.y + k * da.y), c2: P(pb.x - k * db.x, pb.y - k * db.y), p1: pb })
    prev = pb
  }
  return out
}

/**
 * The outline as a closed loop. With `inset`, the outline of the shape that sits
 * `inset` in from it all round (used for borders): exact for rectangles,
 * polygons, circles and both arches, close for ovals.
 */
export function outlineLines(W: number, H: number, shape: PanelShape | undefined, inset = 0): Omit<LeadLine, 'id'>[] {
  const { kind, radius, sides, rise } = shapeParams(W, H, shape)
  const b = inset
  const segs: Omit<LeadLine, 'id'>[] = []
  const line = (a: Pt, c: Pt) => {
    if (Math.hypot(a.x - c.x, a.y - c.y) > 1e-9) segs.push({ p0: a, p1: c })
  }
  const x0 = b
  const y0 = b
  const x1 = W - b
  const y1 = H - b
  if (shape?.kind === 'custom') {
    // custom outlines have no inset form; the border tool says so
    if (inset > 0) return []
    return (shape.path ?? []).map((l) => ({ ...l }))
  }
  switch (kind) {
    case 'rect': {
      line(P(x0, y0), P(x1, y0))
      line(P(x1, y0), P(x1, y1))
      line(P(x1, y1), P(x0, y1))
      line(P(x0, y1), P(x0, y0))
      break
    }
    case 'rounded': {
      const r = Math.max(0, radius - b)
      const q = Math.PI / 2
      if (r < 1e-6) return outlineLines(W, H, { kind: 'rect' }, inset)
      line(P(x0 + r, y0), P(x1 - r, y0))
      segs.push(...arcLines(P(x1 - r, y0 + r), r, r, -q, 0, P(x1 - r, y0), P(x1, y0 + r)))
      line(P(x1, y0 + r), P(x1, y1 - r))
      segs.push(...arcLines(P(x1 - r, y1 - r), r, r, 0, q, P(x1, y1 - r), P(x1 - r, y1)))
      line(P(x1 - r, y1), P(x0 + r, y1))
      segs.push(...arcLines(P(x0 + r, y1 - r), r, r, q, 2 * q, P(x0 + r, y1), P(x0, y1 - r)))
      line(P(x0, y1 - r), P(x0, y0 + r))
      segs.push(...arcLines(P(x0 + r, y0 + r), r, r, 2 * q, 3 * q, P(x0, y0 + r), P(x0 + r, y0)))
      break
    }
    case 'oval': {
      const c = P(W / 2, H / 2)
      const rx = W / 2 - b
      const ry = H / 2 - b
      const q = Math.PI / 2
      const pts = [P(c.x, c.y - ry), P(c.x + rx, c.y), P(c.x, c.y + ry), P(c.x - rx, c.y)]
      for (let i = 0; i < 4; i++) segs.push(...arcLines(c, rx, ry, -q + i * q, i * q, pts[i], pts[(i + 1) % 4]))
      break
    }
    case 'arch': {
      // half ellipse on top of a rectangle; the spring line stays put when inset
      const c = P(W / 2, rise)
      const rx = W / 2 - b
      const ry = rise - b
      const spring = Math.min(rise, y1)
      line(P(x0, y1), P(x0, spring))
      if (spring < rise - 1e-9) {
        // inset below the spring line: no straight sides, the arc meets the bottom
        const a = Math.asin(Math.min(1, (spring - rise) / -ry))
        const start = Math.PI + a
        segs.push(...arcLines(c, rx, ry, start, 3 * Math.PI - start))
        line(segs[segs.length - 1].p1, P(x1, y1))
      } else {
        segs.push(...arcLines(c, rx, ry, Math.PI, 2 * Math.PI, P(x0, rise), P(x1, rise)))
        line(P(x1, rise), P(x1, y1))
      }
      line(P(x1, y1), P(x0, y1))
      break
    }
    case 'gothic': {
      // two circular arcs centred on the spring line, meeting at the apex
      const R = (W * W) / 4 + rise * rise
      const r = R / W
      const rr = r - b
      const apexY = rise - Math.sqrt(Math.max(0, rr * rr - (r - W / 2) ** 2))
      const apex = P(W / 2, apexY)
      const cl = P(r, rise)
      const cr = P(W - r, rise)
      const aL = Math.atan2(apex.y - cl.y, apex.x - cl.x) + 2 * Math.PI
      const aR = Math.atan2(apex.y - cr.y, apex.x - cr.x)
      line(P(x0, y1), P(x0, rise))
      segs.push(...arcLines(cl, rr, rr, Math.PI, aL, P(x0, rise), apex))
      segs.push(...arcLines(cr, rr, rr, aR, 0, apex, P(x1, rise)))
      line(P(x1, rise), P(x1, y1))
      line(P(x1, y1), P(x0, y1))
      break
    }
    case 'polygon': {
      const vs = polygonVertices(W, H, sides)
      const inner = b > 0 ? insetConvex(vs, b) : vs
      for (let i = 0; i < inner.length; i++) line(inner[i], inner[(i + 1) % inner.length])
      break
    }
  }
  return segs.map((s) => ({ ...s, p0: clean(s.p0, W, H), p1: clean(s.p1, W, H), ...(s.c1 ? { c1: s.c1, c2: s.c2 } : {}) }))
}

/** A regular polygon stretched to fill the box: flat top for an even number of sides, point up for odd and for four (a diamond). */
export function polygonVertices(W: number, H: number, sides: number): Pt[] {
  // four sides make a diamond (a flat-topped one would just be the rectangle)
  const off = sides % 2 === 0 && sides !== 4 ? Math.PI / sides : 0
  const unit = Array.from({ length: sides }, (_, i) => {
    const a = -Math.PI / 2 + off + (2 * Math.PI * i) / sides
    return P(Math.cos(a), Math.sin(a))
  })
  const xs = unit.map((p) => p.x)
  const ys = unit.map((p) => p.y)
  const [mx, Mx, my, My] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return unit.map((p) => P(((p.x - mx) / (Mx - mx)) * W, ((p.y - my) / (My - my)) * H))
}

/** Move every edge of a convex polygon inward by d. */
export function insetConvex(vs: Pt[], d: number): Pt[] {
  const s = Math.sign(signedArea(vs)) || 1
  const n = vs.length
  const edges = vs.map((a, i) => {
    const b = vs[(i + 1) % n]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    // inward normal for this orientation (y down)
    const nx = (-(b.y - a.y) / len) * s
    const ny = ((b.x - a.x) / len) * s
    return { a: P(a.x + nx * d, a.y + ny * d), dir: P(b.x - a.x, b.y - a.y) }
  })
  return edges.map((e, i) => {
    const f = edges[(i - 1 + n) % n]
    const den = f.dir.x * e.dir.y - f.dir.y * e.dir.x
    const t = ((e.a.x - f.a.x) * e.dir.y - (e.a.y - f.a.y) * e.dir.x) / den
    return P(f.a.x + f.dir.x * t, f.a.y + f.dir.y * t)
  })
}

function clean(p: Pt, W: number, H: number): Pt {
  const fix = (v: number, refs: number[]) => {
    for (const r of refs) if (Math.abs(v - r) < 1e-9) return r
    return v
  }
  return P(fix(p.x, [0, W, W / 2]), fix(p.y, [0, H, H / 2]))
}

const cache = new Map<string, Panel>()

/** The panel for a project's size and shape (cached). */
const byShape = new WeakMap<PanelShape, Panel>()

export function panelOf(width: number, height: number, shape?: PanelShape): Panel {
  // a 3D object's shape is never changed in place, so it can be looked up as it is
  const known = shape?.object && byShape.get(shape)
  if (known && known.width === width && known.height === height) return known
  const key = shape?.object ? '' : JSON.stringify([width, height, shape ?? null])
  const hit = key ? cache.get(key) : undefined
  if (hit) return hit
  const rect = !shape || shape.kind === 'rect'
  const lines = outlineLines(width, height, shape).map((l, i) => ({ ...l, id: `${OUTLINE}${i}` }))
  const polys = flattenLoops(lines)
  const folds = (shape?.kind === 'custom' ? (shape.folds ?? []) : []).map((l, i) => ({ ...l, id: `__fold${i}` }))
  const panel = { width, height, shape: shape ?? { kind: 'rect' as const }, rect, lines, poly: polys[0] ?? [], polys, folds }
  if (shape?.object) byShape.set(shape, panel)
  else {
    if (cache.size > 50) cache.clear()
    cache.set(key, panel)
  }
  return panel
}

export function insidePanel(panel: Panel, p: Pt): boolean {
  if (panel.rect) return p.x > 0 && p.y > 0 && p.x < panel.width && p.y < panel.height
  return inLoops(p, panel.polys)
}

/** Inside any of the loops (they never overlap or nest). */
export function inLoops(p: Pt, polys: Pt[][]): boolean {
  return polys.some((q) => pointInPolygon(p, q))
}

/** Distance from p to the panel's edge, and the nearest point on it. */
export function nearestOnEdge(panel: Panel, p: Pt): { point: Pt; d: number } {
  let best = { point: p, d: Infinity }
  for (const l of panel.lines) {
    const n = nearestOnLine(l, p)
    if (n.d < best.d) best = { point: n.point, d: n.d }
  }
  return best
}

/** SVG path data for the outline. */
export function outlinePath(lines: Omit<LeadLine, 'id'>[]): string {
  if (!lines.length) return ''
  const f = (v: number) => +v.toFixed(5)
  let d = ''
  for (const loop of outlineLoops(lines)) {
    d += `M${f(loop[0].p0.x)} ${f(loop[0].p0.y)}`
    for (const l of loop) d += l.c1 ? `C${f(l.c1.x)} ${f(l.c1.y)} ${f(l.c2!.x)} ${f(l.c2!.y)} ${f(l.p1.x)} ${f(l.p1.y)}` : `L${f(l.p1.x)} ${f(l.p1.y)}`
    d += 'Z'
  }
  return d
}

// ---------------------------------------------------------------------------
// borders on shaped panels

export type ShapedBorder = { lines: LeadLine[]; map?: (p: Pt) => Pt; inside: (p: Pt) => boolean } | { error: string }

function looseRing(lines: Omit<LeadLine, 'id'>[], id: () => string): Panel {
  const ls = lines.map((l) => ({ ...l, id: id() }))
  const poly: Pt[] = []
  for (const l of ls) poly.push(...flattenLine(l, 2e-4).slice(0, -1))
  return { width: 0, height: 0, shape: { kind: 'rect' }, rect: false, lines: ls, poly, polys: [poly], folds: [] }
}

const snapTo = (lines: LeadLine[], p: Pt) => {
  let best = { point: p, d: Infinity }
  for (const l of lines) {
    const n = nearestOnLine(l, p)
    if (n.d < best.d) best = n
  }
  return best.point
}

/**
 * A border band `width` in from a shaped panel's edge, cut into pieces at the
 * corners and along the curves (a ring-shaped piece can't be cut), plus what to
 * do with the lines already drawn: shrink, cut or keep.
 */
export function addShapedBorder(
  panel: Panel,
  lines: LeadLine[],
  width: number,
  design: 'fit' | 'clip' | 'keep',
  curvePieces: number | undefined,
  id: () => string,
  clip: (lines: LeadLine[], inner: Panel) => LeadLine[],
  dedupe: (lines: LeadLine[], existing: LeadLine[]) => LeadLine[],
): ShapedBorder {
  const { width: W, height: H } = panel
  const { kind, radius, sides, rise } = shapeParams(W, H, panel.shape)
  const b = Math.max(0.05, Math.min(width, Math.min(W, H) / 2 - 0.1))
  if (kind === 'custom') return { error: 'Borders on custom shapes are not available yet. Draw the border lines yourself, or use a built-in shape.' }
  if ((kind === 'arch' || kind === 'gothic') && rise > H - b - 0.1)
    return { error: 'The arch reaches too far down for a border this wide. Make the arch lower or the border narrower.' }
  const inner = looseRing(outlineLines(W, H, panel.shape, b), id)
  const dividers: [Pt, Pt][] = []
  const radial = (c: Pt, rxo: number, ryo: number, rxi: number, ryi: number, a: number) =>
    dividers.push([P(c.x + rxo * Math.cos(a), c.y + ryo * Math.sin(a)), P(c.x + rxi * Math.cos(a), c.y + ryi * Math.sin(a))])
  const auto = (len: number, min: number) => Math.max(min, Math.round(len / 5))
  switch (kind) {
    case 'polygon': {
      const o = polygonVertices(W, H, sides)
      const i = insetConvex(o, b)
      o.forEach((p, k) => dividers.push([p, i[k]]))
      break
    }
    case 'oval': {
      const per = Math.PI * (3 * (W / 2 + H / 2) - Math.sqrt((3 * W / 2 + H / 2) * (W / 2 + 3 * H / 2)))
      let n = curvePieces ?? auto(per, 4)
      n = Math.max(3, Math.min(64, Math.round(n)))
      for (let k = 0; k < n; k++) radial(P(W / 2, H / 2), W / 2, H / 2, W / 2 - b, H / 2 - b, -Math.PI / 2 + Math.PI / n + (2 * Math.PI * k) / n)
      break
    }
    case 'rounded': {
      const ri = Math.max(0, radius - b)
      const q = Math.PI / 4
      const cs: [number, number, number][] = [
        [W - radius, radius, -q],
        [W - radius, H - radius, q],
        [radius, H - radius, 3 * q],
        [radius, radius, -3 * q],
      ]
      for (const [cx, cy, a] of cs) radial(P(cx, cy), radius, radius, ri, ri, a)
      break
    }
    case 'arch':
    case 'gothic': {
      dividers.push([P(0, H), P(b, H - b)], [P(W, H), P(W - b, H - b)])
      dividers.push([P(0, rise), P(b, rise)], [P(W, rise), P(W - b, rise)])
      if (kind === 'arch') {
        const len = (Math.PI / 2) * (W / 2 + rise)
        const n = Math.max(1, Math.min(40, Math.round(curvePieces ?? auto(len, 3))))
        for (let k = 1; k < n; k++) radial(P(W / 2, rise), W / 2, rise, W / 2 - b, rise - b, Math.PI + (Math.PI * k) / n)
      } else {
        const r = (W * W / 4 + rise * rise) / W
        const rr = r - b
        const apexIn = rise - Math.sqrt(Math.max(0, rr * rr - (r - W / 2) ** 2))
        dividers.push([P(W / 2, 0), P(W / 2, apexIn)])
        const aL = Math.atan2(-rise, W / 2 - r) + 2 * Math.PI
        const len = r * (aL - Math.PI)
        const n = Math.max(1, Math.min(20, Math.round((curvePieces ?? auto(2 * len, 4)) / 2)))
        for (let k = 1; k < n; k++) {
          const a = Math.PI + ((aL - Math.PI) * k) / n
          radial(P(r, rise), r, r, rr, rr, a)
          radial(P(W - r, rise), r, r, rr, rr, Math.PI - a) // mirror image on the right arc
        }
      }
      break
    }
  }
  const extra: LeadLine[] = dividers.map(([o, i]) => ({ id: id(), p0: snapTo(panel.lines, o), p1: snapTo(inner.lines, i) }))

  let kept = lines
  let map: ((p: Pt) => Pt) | undefined
  if (design === 'fit') {
    const sx = (W - 2 * b) / W
    const sy = (H - 2 * b) / H
    const m = (p: Pt) => P(W / 2 + (p.x - W / 2) * sx, H / 2 + (p.y - H / 2) * sy)
    map = m
    kept = clip(lines.map((l) => ({ ...l, p0: m(l.p0), p1: m(l.p1), ...(l.c1 ? { c1: m(l.c1), c2: m(l.c2!) } : {}) })), inner)
  } else if (design === 'clip') kept = clip(lines, inner)
  const ring = inner.lines.map((l) => ({ ...l, id: id() }))
  return { lines: [...kept, ...dedupe([...ring, ...extra], kept)], map, inside: (p) => pointInPolygon(p, inner.poly) }
}

// ---------------------------------------------------------------------------
// custom outlines

/**
 * Order lines that form one closed loop into a path (reversing some as needed).
 * Null unless every end meets exactly one other end and they make a single loop.
 */
export function loopFromLines(lines: Omit<LeadLine, 'id'>[], tol = 2e-3): Omit<LeadLine, 'id'>[] | null {
  if (lines.length < 2) return null
  const same = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) <= tol
  const rev = (l: Omit<LeadLine, 'id'>): Omit<LeadLine, 'id'> => ({ p0: l.p1, p1: l.p0, ...(l.c1 ? { c1: l.c2, c2: l.c1 } : {}) })
  // each end must touch exactly one other end
  for (const l of lines)
    for (const e of [l.p0, l.p1]) {
      const n = lines.reduce((k, o) => k + (same(o.p0, e) ? 1 : 0) + (same(o.p1, e) ? 1 : 0), 0)
      if (n !== 2) return null
    }
  const left = lines.slice(1)
  const out = [lines[0]]
  while (left.length) {
    const end = out[out.length - 1].p1
    const i = left.findIndex((o) => same(o.p0, end) || same(o.p1, end))
    if (i < 0) return null
    const o = left.splice(i, 1)[0]
    out.push(same(o.p0, end) ? o : rev(o))
  }
  if (!same(out[out.length - 1].p1, out[0].p0)) return null
  // close exactly
  return out.map((l, i) => ({ ...l, p1: out[(i + 1) % out.length].p0 }))
}
