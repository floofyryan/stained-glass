/**
 * One-click fixes for pieces too small or too narrow to cut: merge the piece into
 * a neighbour by removing the lead between them, or move one of its lines a little.
 * Every fix is tried on the whole design first (see recheck.ts) and offered only
 * if the result is better. With symmetry on, the same fix is made at every
 * matching position.
 */
import type { LeadLine, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { flattenLine, isCurve, nearestOnLine } from './bezier'
import type { Issue } from './checks'
import { inscribedWidth } from './checks'
import { faceAt, matchingFaceMaps } from './object3d'
import type { Panel } from './outline'
import { inspect, tryLines, type Change, type Design, type FixContext, type Inspection } from './recheck'
import { pieceAt, type DetectResult, type Piece } from './regions'
import { applyAffine, IDENTITY, pointAt, sameLine, splitLineAt, symmetryTransforms, transformLine, type Affine, type Symmetry } from './shapes'
import { add, cross, dist, lineIntersection, norm, scale, segmentIntersection, sub } from './vec'

export type Fix = {
  kind: 'merge' | 'nudge' | 'relief' | 'star'
  label: string
  /** what else to know before applying it */
  note?: string
  /** changes no colours and moves nothing far, so "fix all" may use it */
  safe: boolean
  /** symmetric positions the fix is made at */
  copies: number
  /** the design with the fix made */
  after: Inspection
  /** for the preview: lead that goes, lead that comes, and the pieces that change */
  removed: LeadLine[]
  added: LeadLine[]
  pieces: Piece[]
}

/** How close (in) counts as the same joint; the piece finder joins points within 0.01. */
const JOINT = 0.012

export const isSliver = (i: Issue) => i.kind === 'tiny' || i.kind === 'narrow'

/** Affine maps that carry a point's surroundings to each symmetric position (itself first). */
export function symmetryMaps(at: Pt, s: Symmetry | null, panel: Panel): Affine[] {
  if (!s || s.mode === 'off') return [IDENTITY]
  if (s.mode === 'faces') {
    const o = panel.shape.object
    const from = o ? faceAt(o, at) : -1
    return o && from >= 0 ? [IDENTITY, ...matchingFaceMaps(o, from).map((x) => x.m)] : [IDENTITY]
  }
  return symmetryTransforms(s, { x: panel.width / 2, y: panel.height / 2 })
}

// ---------------------------------------------------------------------------
// the stretches of a line between joints, and the pieces either side

type Stretch = { t0: number; t1: number; left?: Piece; right?: Piece; length: number }

/** Joints where three or more pieces of lead meet. */
export function jointsOf(det: DetectResult): Pt[] {
  const deg = det.graph.verts.map(() => 0)
  for (const [u, v] of det.graph.edges) {
    deg[u]++
    deg[v]++
  }
  return det.graph.verts.filter((_, i) => deg[i] >= 3)
}

function boxOf(l: LeadLine) {
  const ps = [l.p0, l.p1, l.c1 ?? l.p0, l.c2 ?? l.p1]
  const xs = ps.map((p) => p.x)
  const ys = ps.map((p) => p.y)
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

function touchesPiece(l: LeadLine, p: Piece): boolean {
  const b = boxOf(l)
  return (
    p.outer.some((q) => q.x <= b.x1 + JOINT) && p.outer.some((q) => q.x >= b.x0 - JOINT) && p.outer.some((q) => q.y <= b.y1 + JOINT) && p.outer.some((q) => q.y >= b.y0 - JOINT)
  )
}

function stretches(l: LeadLine, joints: Pt[], pieces: Piece[]): Stretch[] {
  const b = boxOf(l)
  const ts = [0, 1]
  for (const j of joints) {
    if (j.x < b.x0 - JOINT || j.x > b.x1 + JOINT || j.y < b.y0 - JOINT || j.y > b.y1 + JOINT) continue
    const n = nearestOnLine(l, j)
    if (n.d <= JOINT) ts.push(n.t)
  }
  ts.sort((x, y) => x - y)
  const stops = [0]
  for (const t of ts) if (dist(pointAt(l, t), pointAt(l, stops[stops.length - 1])) > 0.02) stops.push(t)
  // the last joint may sit almost at the end
  if (stops.length > 1 && dist(pointAt(l, stops[stops.length - 1]), l.p1) <= 0.02) stops[stops.length - 1] = 1
  else if (stops[stops.length - 1] !== 1) stops.push(1)
  const out: Stretch[] = []
  for (let i = 0; i + 1 < stops.length; i++) {
    const [t0, t1] = [stops[i], stops[i + 1]]
    const m = (t0 + t1) / 2
    const e = (t1 - t0) * 0.05
    const d = norm(sub(pointAt(l, m + e), pointAt(l, m - e)))
    const n = scale({ x: -d.y, y: d.x }, 0.015)
    const at = pointAt(l, m)
    out.push({ t0, t1, left: pieceAt(pieces, add(at, n)), right: pieceAt(pieces, sub(at, n)), length: dist(pointAt(l, t0), at) + dist(at, pointAt(l, t1)) })
  }
  return out
}

// ---------------------------------------------------------------------------
// merge

type Pair = [Piece, Piece]
const hasPair = (pairs: Pair[], a?: Piece, b?: Piece) => !!a && !!b && a !== b && pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))

/** Take out the lead between each pair of pieces. Lines that go on past them are cut at the joint. */
function withoutLeadBetween(lines: LeadLine[], pairs: Pair[], ins: Inspection, joints: Pt[], id: () => string): { lines: LeadLine[]; removed: LeadLine[] } {
  const out: LeadLine[] = []
  const removed: LeadLine[] = []
  for (const l of lines) {
    if (!pairs.some(([a]) => touchesPiece(l, a))) {
      out.push(l)
      continue
    }
    const st = stretches(l, joints, ins.det.pieces)
    const goes = st.map((s) => hasPair(pairs, s.left, s.right))
    if (!goes.includes(true)) {
      out.push(l)
      continue
    }
    // cut only where a kept part meets a removed one
    const cuts = st.slice(1).flatMap((s, i) => (goes[i] !== goes[i + 1] ? [s.t0] : []))
    const parts = cuts.length ? splitLineAt(l, cuts, id) : [l]
    let gone = goes[0]
    let first = true
    for (const p of parts) {
      if (gone) removed.push(p)
      else {
        out.push(first ? { ...p, id: l.id } : p)
        first = false
      }
      gone = !gone
    }
  }
  return { lines: out, removed }
}

const similar = (a: Piece, b: Piece) => Math.abs(a.area - b.area) <= 0.02 * Math.max(a.area, b.area) + 1e-3

function mergeInto(ctx: FixContext, ins: Inspection, a: Piece, b: Piece, joints: Pt[]): Fix | null {
  const pairs: Pair[] = []
  let copies = 0
  for (const m of symmetryMaps(a.label, ctx.symmetry, ins.panel)) {
    const a2 = pieceAt(ins.det.pieces, applyAffine(m, a.label))
    const b2 = pieceAt(ins.det.pieces, applyAffine(m, b.label))
    if (!a2 || !b2 || a2 === b2 || !similar(a, a2) || !similar(b, b2) || hasPair(pairs, a2, b2)) continue
    pairs.push([a2, b2])
    copies++
  }
  const { lines, removed } = withoutLeadBetween(ins.design.lines, pairs, ins, joints, ctx.id)
  if (!removed.length) return null
  const c = tryLines(ctx, ins, lines, (n) => n === -copies)
  if (!c || !cured(c, a.label)) return null
  const name = (x: Inspection, p: Piece) => ctx.library.find((g) => g.id === x.assigned.get(p.id)?.glassId)?.name
  const now = name(c.after, pieceAt(c.after.det.pieces, a.label)!)
  const [from, into] = [name(ins, a), name(ins, b)]
  let note = now && 'Same glass.'
  if (c.recoloured) note = from === into ? 'Same glass, but the grain runs a different way.' : now === from ? `Piece ${b.number} becomes ${now} too.` : `Piece ${a.number} becomes ${now ?? 'the same glass'} too.`
  return {
    kind: 'merge',
    label: `Merge with piece ${b.number}`,
    note,
    safe: !c.recoloured,
    copies,
    after: c.after,
    removed,
    added: [],
    pieces: c.now,
  }
}

/** The piece now at a point is neither tiny nor narrow. */
function cured(c: Change, at: Pt): boolean {
  const p = pieceAt(c.after.det.pieces, at)
  return !!p && !c.after.issues.get(p.id)!.some(isSliver)
}

// ---------------------------------------------------------------------------
// nudge

type End = 'p0' | 'p1'
const ENDS: End[] = ['p0', 'p1']
export type Ends = 'both' | End

/** Move one end of a line, keeping a curve's shape near the other end. */
function moveEnd(l: LeadLine, end: End, to: Pt): LeadLine {
  const by = sub(to, l[end])
  if (!isCurve(l)) return { ...l, [end]: to }
  return end === 'p0' ? { ...l, p0: to, c1: add(l.c1!, by) } : { ...l, p1: to, c2: add(l.c2!, by) }
}

const towards = (l: LeadLine, end: End): Pt => {
  const from = isCurve(l) ? (end === 'p0' ? pointAt(l, 0.02) : pointAt(l, 0.98)) : end === 'p0' ? l.p1 : l.p0
  return norm(sub(l[end], from))
}

/** Where the infinite line through `p` along `d` crosses a lead line, nearest to `near`. */
function crossing(p: Pt, d: Pt, on: LeadLine, near: Pt, reach: number): Pt | null {
  const a = add(p, scale(d, -reach))
  const b = add(p, scale(d, reach))
  const pts = flattenLine(on, 1e-3)
  let best: Pt | null = null
  for (let i = 0; i + 1 < pts.length; i++) {
    const h = segmentIntersection(a, b, pts[i], pts[i + 1])
    if (h && (!best || dist(h.p, near) < dist(best, near))) best = h.p
  }
  return best && isCurve(on) ? nearestOnLine(on, best).point : best
}

/**
 * Move a line sideways by `by`, or swing it by moving one end. Its ends slide along
 * whatever lead or edge they rest on, lines joined end to end with it follow, and
 * lines that stop on it are made longer or shorter to still reach it. Null when it
 * can't be done simply.
 */
export function nudgeLine(lines: LeadLine[], lineId: string, by: Pt, which: Ends, panel: Panel): LeadLine[] | null {
  const l = lines.find((x) => x.id === lineId)
  if (!l) return null
  const step = Math.hypot(by.x, by.y)
  const reach = Math.max(1, step * 6)
  const others = lines.filter((x) => x.id !== lineId)
  let next = l
  const joined: { id: string; end: End; to: Pt }[] = []
  for (const end of ENDS) {
    if (which !== 'both' && which !== end) continue
    const at = l[end]
    const want = add(at, by)
    const dir = towards(l, end)
    const atEnd = others.flatMap((o) => ENDS.filter((e) => dist(o[e], at) <= JOINT).map((e) => ({ line: o, end: e })))
    const edges = panel.lines.filter((o) => nearestOnLine(o, at).d <= JOINT)
    // on the net of an object the panel's edge is a seam to another face, whose lead wouldn't follow
    if (edges.length && panel.shape.object) return null
    const rests = [...edges, ...panel.folds.filter((o) => nearestOnLine(o, at).d <= JOINT), ...others.filter((o) => !atEnd.some((x) => x.line === o) && nearestOnLine(o, at).d <= JOINT)]
    let to: Pt | null
    if (rests.length) {
      const hits = rests.map((o) => crossing(want, dir, o, want, reach)).filter((p): p is Pt => !!p)
      if (!hits.length) return null
      to = hits.reduce((a, b) => (dist(b, want) < dist(a, want) ? b : a))
    } else if (atEnd.length === 1 && !isCurve(atEnd[0].line) && Math.abs(cross(dir, towards(atEnd[0].line, atEnd[0].end))) > 0.35) {
      // a corner: slide along the other line, so it keeps its direction
      to = lineIntersection(want, dir, at, towards(atEnd[0].line, atEnd[0].end))
    } else to = want
    if (!to || dist(to, at) > Math.max(step * 4, 0.05)) return null
    next = moveEnd(next, end, to)
    for (const x of atEnd) joined.push({ id: x.line.id, end: x.end, to })
  }
  return lines.map((o) => {
    if (o.id === lineId) return next
    let nu = o
    for (const j of joined) if (j.id === o.id) nu = moveEnd(nu, j.end, j.to)
    for (const e of ENDS) {
      if (ENDS.some((k) => dist(o[e], l[k]) <= JOINT) || nearestOnLine(l, o[e]).d > JOINT) continue
      nu = moveEnd(nu, e, crossing(o[e], towards(o, e), next, o[e], reach) ?? nearestOnLine(next, o[e]).point)
    }
    return nu
  })
}

/** The same nudge at each symmetric position where the same line is found. */
function nudgeAll(ctx: FixContext, ins: Inspection, at: Pt, l: LeadLine, by: Pt, which: Ends): { lines: LeadLine[]; copies: number } | null {
  let lines: LeadLine[] | null = ins.design.lines
  const done: { id: string; by: Pt; which: Ends }[] = []
  for (const m of symmetryMaps(at, ctx.symmetry, ins.panel)) {
    const image = transformLine(l, m, l.id)
    const twin = m === IDENTITY ? l : ins.design.lines.find((o) => sameLine(o, image, 0.01))
    if (!twin) continue
    const d = sub(applyAffine(m, by), applyAffine(m, { x: 0, y: 0 }))
    const flipped = dist(twin.p0, image.p0) > dist(twin.p0, image.p1)
    const w = which === 'both' || !flipped ? which : which === 'p0' ? 'p1' : 'p0'
    if (done.some((x) => x.id === twin.id && x.which === w && dist(x.by, d) < 1e-6)) continue
    lines = nudgeLine(lines, twin.id, d, w, ins.panel)
    if (!lines) return null
    done.push({ id: twin.id, by: d, which: w })
  }
  return { lines, copies: new Set(done.map((x) => x.id)).size }
}

/** The smallest move of one of the piece's lines that makes it big enough. */
function nudge(ctx: FixContext, ins: Inspection, a: Piece, joints: Pt[]): Fix | null {
  const sides = ins.design.lines
    .filter((l) => touchesPiece(l, a))
    .flatMap((l) => {
      const mine = stretches(l, joints, ins.det.pieces).filter((s) => (s.left === a) !== (s.right === a))
      if (!mine.length) return []
      const s = mine.reduce((x, y) => (y.length > x.length ? y : x))
      const m = (s.t0 + s.t1) / 2
      const d = norm(sub(pointAt(l, Math.min(1, m + 0.02)), pointAt(l, Math.max(0, m - 0.02))))
      // away from the piece
      const out = s.left === a ? { x: d.y, y: -d.x } : { x: -d.y, y: d.x }
      return [{ l, out, length: mine.reduce((t, x) => t + x.length, 0) }]
    })
    .sort((x, y) => y.length - x.length)
    .slice(0, 4)
  if (!sides.length) return null
  const { minArea, minWidth } = ctx.checks
  const short = Math.max(minWidth - inscribedWidth(a.outer, a.holes).width, (minArea - a.area) / sides[0].length, 1 / 32)
  const most = Math.max(0.5, minWidth)
  const steps = [...new Set([1.1, 1.6, 2.4, 3.6].map((k) => Math.ceil(short * k * 16) / 16))].filter((s) => s <= most)
  for (const step of steps)
    for (const which of ['both', 'p0', 'p1'] as Ends[])
      for (const { l, out } of sides) {
        const moved = nudgeAll(ctx, ins, a.label, l, scale(out, step), which)
        if (!moved) continue
        const c = tryLines(ctx, ins, moved.lines, (n) => n === 0)
        if (!c || !cured(c, a.label)) continue
        const old = new Map(ins.design.lines.map((x) => [x.id, x]))
        const added = moved.lines.filter((x) => old.get(x.id) !== x)
        return {
          kind: 'nudge',
          label: which === 'both' ? `Move a line ${fmtIn(step)}` : `Swing a line ${fmtIn(step)}`,
          note: 'Keeps every piece and its glass.',
          safe: step <= Math.max(0.25, minWidth / 2),
          copies: moved.copies,
          after: c.after,
          removed: added.map((x) => old.get(x.id)!),
          added,
          pieces: c.now,
        }
      }
  return null
}

// ---------------------------------------------------------------------------

/** Fixes for one tiny or narrow piece, best first. */
export function sliverFixes(ctx: FixContext, ins: Inspection, pieceId: string, safeOnly = false): Fix[] {
  const a = ins.det.pieces.find((p) => p.id === pieceId)
  if (!a || !ins.issues.get(a.id)?.some(isSliver)) return []
  const joints = jointsOf(ins.det)
  const shared = new Map<Piece, number>()
  for (const l of ins.design.lines) {
    if (!touchesPiece(l, a)) continue
    for (const s of stretches(l, joints, ins.det.pieces)) {
      const other: Piece | undefined = s.left === a ? s.right : s.right === a ? s.left : undefined
      if (other && other !== a) shared.set(other, (shared.get(other) ?? 0) + s.length)
    }
  }
  const glass = (p: Piece) => ins.assigned.get(p.id)?.glassId
  const near = [...shared.entries()].filter(([p]) => !safeOnly || glass(p) === glass(a) || !glass(p) || !glass(a))
  const merges = near
    .map(([b, length]) => ({ fix: mergeInto(ctx, ins, a, b, joints), length }))
    .filter((x): x is { fix: Fix; length: number } => !!x.fix)
    .sort((x, y) => y.length - x.length)
    .map((x) => x.fix)
  const same = merges.filter((f) => f.safe)
  if (safeOnly && same.length) return same
  const moved = nudge(ctx, ins, a, joints)
  return [...same.slice(0, 2), ...(moved ? [moved] : []), ...merges.filter((f) => !f.safe).slice(0, 2)].filter((f) => !safeOnly || f.safe)
}

export type FixAll = {
  after: Inspection
  /** problems fixed, and problems with no safe fix */
  fixed: number
  left: number
  removed: LeadLine[]
  added: LeadLine[]
  pieces: Piece[]
}

/**
 * Fix every problem that has a safe fix, one after another, each tried on the
 * design as the ones before left it. A generator, so a long run can show progress.
 */
export function* fixEvery(
  ctx: FixContext,
  design: Design | Inspection,
  wanted: (i: Issue) => boolean,
  fixFor: (ins: Inspection, i: Issue) => Fix | null | undefined,
): Generator<{ done: number; of: number }, FixAll> {
  const start = 'det' in design ? design : inspect(ctx, design)
  let ins = start
  const list = (x: Inspection) => [...x.issues.values()].flat().filter(wanted)
  const of = list(ins).length
  const skipped: Issue[] = []
  let removed: LeadLine[] = []
  let added: LeadLine[] = []
  let made = 0
  for (;;) {
    const next = list(ins).find((i) => !skipped.some((s) => s.kind === i.kind && dist(s.at, i.at) < 1e-3))
    if (!next || made > 400) break
    yield { done: of - list(ins).length + skipped.length, of }
    const fix = fixFor(ins, next)
    if (!fix) {
      skipped.push(next)
      continue
    }
    made++
    ins = fix.after
    // a line added by one fix and changed by the next is only shown as it ends up
    const gone = new Set(fix.removed.map((l) => l.id))
    removed = [...removed, ...fix.removed.filter((l) => !added.some((x) => x.id === l.id))]
    added = [...added.filter((l) => !gone.has(l.id)), ...fix.added]
  }
  const left = list(ins).length
  const before = new Set(start.det.pieces.map((p) => `${p.area.toFixed(3)},${p.label.x.toFixed(2)},${p.label.y.toFixed(2)}`))
  const pieces = ins === start ? [] : ins.det.pieces.filter((p) => !before.has(`${p.area.toFixed(3)},${p.label.x.toFixed(2)},${p.label.y.toFixed(2)}`))
  return { after: ins, fixed: of - left, left, removed, added, pieces }
}

export const fixAllSlivers = (ctx: FixContext, design: Design | Inspection) => fixEvery(ctx, design, isSliver, (ins, i) => sliverFixes(ctx, ins, i.pieceId, true)[0])

/** Run a generator to the end. */
export function finish<T, R>(g: Generator<T, R>): R {
  for (;;) {
    const n = g.next()
    if (n.done) return n.value
  }
}

