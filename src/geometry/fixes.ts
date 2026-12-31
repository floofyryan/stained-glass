/**
 * One-click fixes for open lead (gaps and loose ends), and the same fix repeated
 * at every symmetric position, so a symmetric design stays symmetric.
 */
import type { LeadLine, Pt } from '../model/types'
import { cubicAt, flattenLine, isCurve, nearestOnLine, splitLine } from './bezier'
import type { Panel } from './outline'
import { facePoints } from './object3d'
import { detectPieces, type Gap } from './regions'
import { applyAffine, symmetryTransforms, type Symmetry } from './shapes'
import { dist, segmentIntersection } from './vec'

export type IdFn = () => string
const END_TOL = 1e-3

/** Where a point lands under each symmetry copy (itself first), without repeats. */
export function symmetricPoints(p: Pt, s: Symmetry, panel: Panel): Pt[] {
  if (s.mode === 'faces') return panel.shape.object ? facePoints(panel.shape.object, p) : [p]
  const out: Pt[] = []
  for (const m of symmetryTransforms(s, { x: panel.width / 2, y: panel.height / 2 })) {
    const q = applyAffine(m, p)
    if (!out.some((o) => dist(o, q) < END_TOL)) out.push(q)
  }
  return out
}

/** The fix's points: just `at` with symmetry off, otherwise every symmetric copy of it. */
const targets = (at: Pt, s: Symmetry | null, panel: Panel) => (s && s.mode !== 'off' ? symmetricPoints(at, s, panel) : [at])

/** Close a gap by moving the free end onto the line it nearly meets, and the matching gaps at each symmetric position. */
export function closeGaps(lines: LeadLine[], gaps: Gap[], at: Pt, s: Symmetry | null, panel: Panel): LeadLine[] {
  const todo = targets(at, s, panel)
    .map((q) => gaps.find((g) => dist(g.at, q) < 0.01))
    .filter((g): g is Gap => !!g)
  return moveEnds(lines, todo)
}

function moveEnds(lines: LeadLine[], gaps: Gap[]): LeadLine[] {
  return lines.map((l) => {
    let nl = l
    for (const g of gaps) {
      if (dist(nl.p0, g.at) < 1e-6) nl = { ...nl, p0: g.to }
      if (dist(nl.p1, g.at) < 1e-6) nl = { ...nl, p1: g.to }
    }
    return nl
  })
}

type End = { line: LeadLine; atEnd: 'p0' | 'p1' }

function lineEndingAt(lines: LeadLine[], q: Pt): End | null {
  for (const l of lines) {
    if (dist(l.p1, q) < END_TOL) return { line: l, atEnd: 'p1' }
    if (dist(l.p0, q) < END_TOL) return { line: l, atEnd: 'p0' }
  }
  return null
}

/** Everything a line can end on besides other lines: the panel edge, and the folds of a 3D object. */
const fixed = (panel: Panel) => [...panel.lines, ...panel.folds]

/** Direction the line is heading as it reaches the end. */
function headingAt({ line: l, atEnd }: End): Pt {
  const end = l[atEnd]
  let from: Pt
  if (isCurve(l)) {
    const c = atEnd === 'p1' ? l.c2! : l.c1!
    from = dist(c, end) > 1e-9 ? c : cubicAt([l.p0, l.c1!, l.c2!, l.p1], atEnd === 'p1' ? 0.98 : 0.02)
  } else from = atEnd === 'p1' ? l.p0 : l.p1
  const d = Math.hypot(end.x - from.x, end.y - from.y) || 1
  return { x: (end.x - from.x) / d, y: (end.y - from.y) / d }
}

/** First thing a ray from `o` in direction `d` hits: another line or the panel edge, exactly on it. */
export function firstHit(o: Pt, d: Pt, lines: LeadLine[], skip: string, panel: Panel): Pt | null {
  const far = { x: o.x + d.x * 1e4, y: o.y + d.y * 1e4 }
  let best: { t: number; p: Pt; on: LeadLine } | null = null
  for (const l of [...lines.filter((x) => x.id !== skip), ...fixed(panel)]) {
    const pts = flattenLine(l, 1e-3)
    for (let i = 0; i + 1 < pts.length; i++) {
      const h = segmentIntersection(o, far, pts[i], pts[i + 1])
      if (h && h.t * 1e4 > 1e-4 && (!best || h.t < best.t)) best = { t: h.t, p: h.p, on: l }
    }
  }
  if (!best) return null
  return isCurve(best.on) ? nearestOnLine(best.on, best.p).point : best.p
}

/** Carry a loose end on, straight ahead, until it meets a line or the panel edge. */
export function extendEnd(lines: LeadLine[], q: Pt, panel: Panel, id: IdFn): LeadLine[] {
  const e = lineEndingAt(lines, q)
  if (!e) return lines
  const hit = firstHit(e.line[e.atEnd], headingAt(e), lines, e.line.id, panel)
  if (!hit) return lines
  if (!isCurve(e.line)) return lines.map((l) => (l.id === e.line.id ? { ...l, [e.atEnd]: hit } : l))
  // a curve gets a straight continuation along its tangent
  return [...lines, { id: id(), p0: e.line[e.atEnd], p1: hit }]
}

/** Where the line last meets other lead or the edge before its end, as a position along `pts` (index + fraction). Null if it meets nothing on the way. */
function lastMeeting({ line: l, atEnd }: End, lines: LeadLine[], panel: Panel): { pts: Pt[]; stop: number | null } {
  const pts = flattenLine(l, 1e-3)
  const stops: number[] = []
  for (const o of [...lines.filter((x) => x.id !== l.id), ...fixed(panel)]) {
    const ops = flattenLine(o, 1e-3)
    for (let i = 0; i + 1 < pts.length; i++)
      for (let j = 0; j + 1 < ops.length; j++) {
        const h = segmentIntersection(pts[i], pts[i + 1], ops[j], ops[j + 1])
        if (h) stops.push(i + h.t)
      }
    // ends of other lines resting on this one (T-joints)
    for (const p of [o.p0, o.p1]) {
      const n = nearestOnLine(l, p)
      if (n.d < 0.01) stops.push(n.t * (pts.length - 1))
    }
  }
  const last = pts.length - 1
  const fromEnd = (s: number) => (atEnd === 'p1' ? last - s : s)
  const usable = stops.filter((s) => fromEnd(s) > 1e-3 * last && fromEnd(s) < last * (1 - 1e-6))
  return { pts, stop: usable.length ? usable.reduce((a, b) => (fromEnd(b) < fromEnd(a) ? b : a)) : null }
}

/** How far a hanging end sticks out past the last thing its line crosses. Null if it crosses nothing: the whole line hangs. */
export function sticksOut(line: LeadLine, atEnd: 'p0' | 'p1', lines: LeadLine[], panel: Panel): number | null {
  const { pts, stop } = lastMeeting({ line, atEnd }, lines, panel)
  if (stop === null) return null
  const i = Math.min(pts.length - 2, Math.floor(stop))
  const seg = (k: number) => dist(pts[k], pts[k + 1])
  let d = seg(i) * (atEnd === 'p1' ? 1 - (stop - i) : stop - i)
  if (atEnd === 'p1') for (let k = i + 1; k + 1 < pts.length; k++) d += seg(k)
  else for (let k = 0; k < i; k++) d += seg(k)
  return d
}

/** Cut a loose end back to where the line last meets other lead; a line that meets nothing is removed. */
export function trimEnd(lines: LeadLine[], q: Pt, panel: Panel, id: IdFn): LeadLine[] {
  const e = lineEndingAt(lines, q)
  if (!e) return lines
  const l = e.line
  const { pts, stop } = lastMeeting(e, lines, panel)
  if (stop === null) return lines.filter((x) => x.id !== l.id)
  const last = pts.length - 1
  // exact cut position on the line
  const i = Math.min(last - 1, Math.floor(stop))
  const approx = { x: pts[i].x + (pts[i + 1].x - pts[i].x) * (stop - i), y: pts[i].y + (pts[i + 1].y - pts[i].y) * (stop - i) }
  const t = nearestOnLine(l, approx).t
  const [a, b] = splitLine(l, t, id(), id())
  const keep = e.atEnd === 'p1' ? a : b
  return lines.map((x) => (x.id === l.id ? { ...keep, id: l.id } : x))
}

/** Trim every loose end, and whatever is left hanging once those are gone, until nothing hangs. */
export function trimAll(lines: LeadLine[], panel: Panel, id: IdFn): LeadLine[] {
  let out = lines
  for (let round = 0; round <= lines.length; round++) {
    const { looseEnds } = detectPieces(panel.width, panel.height, [...panel.folds, ...out], panel.rect ? {} : { outline: panel.lines })
    const next = looseEnds.reduce((ls, q) => trimEnd(ls, q, panel, id), out)
    if (next === out) break
    out = next
  }
  return out
}

/** Apply a loose-end fix at `at`, and at each symmetric copy of it that is also a loose end. */
export function fixLooseEnd(
  lines: LeadLine[],
  looseEnds: Pt[],
  at: Pt,
  how: 'extend' | 'trim',
  s: Symmetry | null,
  panel: Panel,
  id: IdFn,
): LeadLine[] {
  let out = lines
  for (const q of targets(at, s, panel)) {
    const loose = looseEnds.find((p) => dist(p, q) < 0.01)
    if (!loose) continue
    out = how === 'extend' ? extendEnd(out, loose, panel, id) : trimEnd(out, loose, panel, id)
  }
  return out
}
