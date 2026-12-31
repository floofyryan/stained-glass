/**
 * Designing glass on the object in 3D: draw lead lines, curves, shapes and
 * ready-made patterns on its faces, change them after, erase them, and paint
 * pieces with glass. Points are worked out on the face under the pointer and turned back into layout (net) coordinates, so everything
 * lands in the same design as drawing on the flat layout.
 */
import { adjust, bendLine, carryLines, facePairs, moveHandle, moveJoint, shapeMiddle, shapeOf, type FacePairs } from '../../geometry/adjust'
import { objectJoints } from '../../geometry/assembly'
import { nearestOnLine } from '../../geometry/bezier'
import { clipToPolygon, splitByFace } from '../../geometry/camera3d'
import { snapOnFace, snapSize, type FaceMarks, type FaceSnap } from '../../geometry/faceSnap'
import { bentLine, clipToFace, rejoin } from '../../geometry/facePatterns'
import { faceTo3D } from '../../geometry/object3d'
import { pointInPolygon } from '../../geometry/polygon'
import { closestOnSegment, dist } from '../../geometry/vec'
import { fmtIn } from '../../model/units'
import { constrainAngle } from '../snap'
import type { LeadLine, Object3D, Pt } from '../../model/types'
import type { PlacedShape } from '../../geometry/fittings'
import type { ViewTool, ViewCtx } from './types'

export type DesignToolKind = 'pattern' | 'draw' | 'curve' | 'shape' | 'adjust' | 'erase' | 'paint' | 'place'

export type DesignDeps = {
  object: () => Object3D | null
  lines: () => LeadLine[]
  /** what there is to snap to on a face, leaving out some lines */
  marks: (face: number, without?: Set<string>) => FaceMarks
  /** snapping: on or off, and the grid (0 for none) */
  snap: () => { on: boolean; grid: number }
  pieces: () => { id?: string; outer: Pt[]; color: string | null }[]
  paintColor: () => string | null
  onLines: (lines: LeadLine[]) => void
  newId: () => string
  /** the lead for a shape drawn on a face from a to b */
  shape: (face: number, a: Pt, b: Pt, even: boolean) => LeadLine[]
  onShape: (face: number, a: Pt, b: Pt, even: boolean) => void
  /** the shape being drawn goes corner to corner, not out from its middle */
  cornered: () => boolean
  /** the line picked to change */
  picked: () => string | null
  onPick: (id: string | null) => void
  /** change a shape's petals or sides together, and matching faces too */
  together: () => { alike: boolean; faces: boolean }
  onAdjust: (lines: LeadLine[], step: 'start' | 'move' | 'end', label: string) => void
  onRemove: () => void
  /** the lead a click on a face would put down, on every face it goes on */
  pattern: (face: number) => LeadLine[]
  onPattern: (face: number) => void
  onErase: (id: string) => void
  onPaint: (pieceId: string) => void
  /** the hardware in hand, as it would land here */
  placing: (p: Pt, reach: number) => PlacedShape[]
  onPlace: (p: Pt, reach: number) => void
  /** hardware under this point, for the eraser */
  fittingAt: (p: Pt, reach: number) => { id: string; shapes: PlacedShape[] } | null
  /** Escape with nothing in progress */
  onExit?: () => void
}

type Snapped = Pick<FaceSnap, 'p' | 'kind'> & Partial<FaceSnap>
type Draft = { face: number; p0: Pt; end: Pt; at: Snapped; clickMode: boolean; downAt: Pt; even: boolean; /** a curve's ends are set: where it bends to */ bend?: Pt }

const SNAP_PX = 10

/** The face to start drawing on; just outside the shape's edge still counts. */
function startAt(ctx: ViewCtx, q: Pt) {
  const on = ctx.hit(q)
  if (on) return on
  for (const r of [4, 8])
    for (let i = 0; i < 8; i++) {
      const h = ctx.hit({ x: q.x + r * Math.cos((i * Math.PI) / 4), y: q.y + r * Math.sin((i * Math.PI) / 4) })
      if (h) return h
    }
  return null
}

/** The nearest point on a face to one that may be off it. */
function onto(net: Pt[], p: Pt): Pt {
  if (pointInPolygon(p, net)) return p
  return net.map((a, i) => closestOnSegment(p, a, net[(i + 1) % net.length])).reduce((a, b) => (b.d < a.d ? b : a)).point
}

/** A drag in Adjust, from the lines as they were. */
type Change = {
  face: number
  base: LeadLine[]
  /** the lines it's about */
  ls: LeadLine[]
  marks: FaceMarks
  pairs: FacePairs
  downAt: Pt
  begun: boolean
  label: string
  make: (p: Pt, snap: (p: Pt) => Snapped, alt: boolean) => Map<string, LeadLine>
  at?: Snapped
  note?: string
}

export function makeDesignTool(kind: DesignToolKind, deps: DesignDeps): ViewTool {
  let draft: Draft | null = null
  let hover: { face: number; at: Snapped } | null = null
  let change: Change | null = null
  let q: Pt = { x: 0, y: 0 }
  let hoverLine: string | null = null
  let hoverPiece: string | null = null
  let ghost: PlacedShape[] = []
  let hoverFace: number | null = null
  const drawing = kind === 'draw' || kind === 'curve' || kind === 'shape'

  const free = (p: Pt): Snapped => ({ p, kind: 'none' })
  const snap = (p: Pt, ctx: ViewCtx, face: number, q: Pt, off: boolean): Snapped => {
    const s = deps.snap()
    return s.on && !off ? snapOnFace(p, deps.marks(face), ctx.inchPerPx(face, q) * SNAP_PX, s.grid) : free(p)
  }
  const endOn = (ctx: ViewCtx, q: Pt, shift: boolean, off: boolean): Snapped | null => {
    if (!draft) return null
    const o = deps.object()
    if (!o) return null
    const hit = ctx.hit(q)
    const folds = foldNeighbours(o)
    let p: Pt | null = null
    if (hit && (hit.face === draft.face || (kind === 'draw' && folds[draft.face]?.has(hit.face)))) p = hit.net
    else {
      // off the face (or past a seam): stay on the starting face's plane and stop at its edge
      p = ctx.onFace(draft.face, q)
      if (p && kind !== 'shape' && !pointInPolygon(p, o.faces[draft.face].net)) p = clipToPolygon(draft.p0, p, o.faces[draft.face].net)
    }
    if (!p) return null
    if (shift && kind !== 'shape') p = constrainAngle(draft.p0, p)
    // a shape's size may run past the face: it's cut at the edge
    if (kind === 'shape' && !deps.cornered()) {
      const s = deps.snap()
      return s.on && !off ? snapSize(draft.p0, p, deps.marks(draft.face), ctx.inchPerPx(draft.face, q) * SNAP_PX, s.grid) : free(p)
    }
    if (kind === 'shape' && !pointInPolygon(p, o.faces[draft.face].net)) return free(p)
    return snap(p, ctx, kind === 'draw' ? (hit?.face ?? draft.face) : draft.face, q, off)
  }
  /** what the drawing in progress would make */
  const made = (): LeadLine[] => {
    const o = deps.object()
    if (!draft || !o || Math.hypot(draft.end.x - draft.p0.x, draft.end.y - draft.p0.y) <= 0.05) return []
    if (kind === 'shape') return deps.shape(draft.face, draft.p0, draft.end, draft.even)
    if (kind === 'curve' && draft.bend) return clipToFace([bentLine(draft.p0, draft.end, draft.bend, deps.newId())], o, draft.face, deps.newId)
    return [{ id: deps.newId(), p0: draft.p0, p1: draft.end }]
  }
  const finish = () => {
    if (!draft) return
    const lines = made()
    // a curve's ends are set: next, how far it bends
    if (kind === 'curve' && !draft.bend && lines.length) {
      draft.bend = { x: (draft.p0.x + draft.end.x) / 2, y: (draft.p0.y + draft.end.y) / 2 }
      return
    }
    const d = draft
    draft = null
    if (!lines.length) return
    if (kind === 'shape') deps.onShape(d.face, d.p0, d.end, d.even)
    else deps.onLines(lines)
  }

  const lineOn = (ctx: ViewCtx, q: Pt): { id: string; face: number } | null => {
    const o = deps.object()
    if (!o) return null
    let best: { id: string; face: number } | null = null
    let bd = 8
    for (const l of deps.lines()) {
      for (const part of splitByFace(o, l)) {
        const sf = ctx.faces[part.face]
        if (!sf?.facing) continue
        const to3 = faceTo3D({ ...sf.f, net: o.faces[part.face].net })
        const s = part.pts.map((p) => ctx.toScreen(to3(p)))
        for (let i = 0; i < s.length - 1; i++) {
          const d = segDist(q, s[i], s[i + 1])
          if (d < bd) {
            bd = d
            best = { id: l.id, face: part.face }
          }
        }
      }
    }
    return best
  }
  const lineHit = (ctx: ViewCtx, q: Pt) => lineOn(ctx, q)?.id ?? null

  // ---- Adjust: the picked line and its shape --------------------------------------
  const at = (ctx: ViewCtx, face: number, p: Pt): Pt | null => {
    const o = deps.object(), f = ctx.faces[face]
    return o && f ? ctx.toScreen(faceTo3D({ ...f.f, net: o.faces[face].net })(p)) : null
  }
  /** The picked line, its shape, and the grips to drag. */
  const picked = (ctx: ViewCtx) => {
    const o = deps.object(), lines = deps.lines(), l = lines.find((x) => x.id === deps.picked())
    if (!o || !l) return null
    const face = splitByFace(o, l)[0]?.face
    if (face === undefined) return null
    const shape = shapeOf(lines, l), whole = shape.length > 1
    const middle = shapeMiddle(shape)
    // the size grip sits just beyond the point furthest out
    const tip = shape.flatMap((x) => [x.p0, x.p1]).reduce((a, p) => (dist(p, middle) > dist(a, middle) + 1e-6 ? p : a))
    const M = at(ctx, face, middle), T = at(ctx, face, tip)
    if (!M || !T) return null
    const d = Math.max(1, Math.hypot(T.x - M.x, T.y - M.y))
    const size = whole ? { x: T.x + ((T.x - M.x) / d) * 20, y: T.y + ((T.y - M.y) / d) * 20 } : null
    // just the picked line's ends: a flower has more joints than there's room to show
    return { l, face, shape, middle: whole ? middle : null, M, tip, size, joints: [l.p0, l.p1] }
  }
  type Grip = { kind: 'middle' | 'size' | 'c1' | 'c2' } | { kind: 'joint'; p: Pt }
  const gripAt = (ctx: ViewCtx, q: Pt): Grip | null => {
    const s = picked(ctx)
    if (!s) return null
    const near = (p: Pt | null, r = 10) => !!p && Math.hypot(p.x - q.x, p.y - q.y) < r
    if (near(s.size, 11)) return { kind: 'size' }
    if (s.middle && near(s.M, 11)) return { kind: 'middle' }
    for (const c of ['c1', 'c2'] as const) if (s.l[c] && near(at(ctx, s.face, s.l[c]!))) return { kind: c }
    const j = s.joints.map((p) => ({ p, s: at(ctx, s.face, p) })).filter((x) => near(x.s))
    if (!j.length) return null
    return { kind: 'joint', p: j.reduce((a, b) => (Math.hypot(b.s!.x - q.x, b.s!.y - q.y) < Math.hypot(a.s!.x - q.x, a.s!.y - q.y) ? b : a)).p }
  }
  const begin = (face: number, ls: LeadLine[], also: LeadLine[], label: string, make: Change['make']) => {
    const o = deps.object()!, base = deps.lines()
    const ids = new Set([...ls, ...also].map((l) => l.id))
    // the lead running on from them moves too, so it's nothing to snap to
    for (const l of base) if (l.part?.join && ls.some((x) => x.part?.of === l.part!.of)) ids.add(l.id)
    change = { face, base, ls, marks: deps.marks(face, ids), pairs: deps.together().faces ? facePairs(base, o, face, ids) : [], downAt: q, begun: false, label, make }
  }
  const startChange = (ctx: ViewCtx): boolean => {
    const o = deps.object()
    if (!o) return false
    const g = gripAt(ctx, q), s = picked(ctx)
    const inside = (p: Pt) => onto(o.faces[s!.face].net, p)
    if (g && s) {
      if (g.kind === 'joint') {
        const j = g.p, ends = deps.lines().filter((l) => dist(l.p0, j) < 1e-3 || dist(l.p1, j) < 1e-3)
        begin(s.face, s.shape, ends, 'Moved a joint', (p, snap) => moveJoint(ends.filter((l) => !l.part?.join), j, inside(snap(p).p)))
      } else if (g.kind === 'middle') {
        const m = s.middle!
        begin(s.face, s.shape, [], 'Moved a shape', (p, snap) => {
          const to = inside(snap(p).p)
          return rejoin(o, s.face, change!.base, carryLines(s.shape, m, { x: to.x - m.x, y: to.y - m.y }), m, to)
        })
      } else if (g.kind === 'size') {
        const m = s.middle!, r = dist(s.tip, m), a = Math.atan2(s.tip.y - m.y, s.tip.x - m.x)
        const grip = ctx.onFace(s.face, s.size!), k = grip ? r / dist(grip, m) : 1
        begin(s.face, s.shape, [], 'Sized a shape', (p, _, alt) => {
          const set = deps.snap(), want = { x: m.x + (p.x - m.x) * k, y: m.y + (p.y - m.y) * k }
          const t = set.on && !alt ? snapSize(m, want, change!.marks, ctx.inchPerPx(s.face, q) * SNAP_PX, set.grid) : free(want)
          change!.at = t
          change!.note = `${fmtIn(dist(t.p, m) * 2, 16)} across`
          return rejoin(o, s.face, change!.base, carryLines(s.shape, m, { x: 0, y: 0 }, Math.max(0.1, dist(t.p, m)) / r, Math.atan2(t.p.y - m.y, t.p.x - m.x) - a), m, m)
        })
      } else {
        const w = g.kind
        begin(s.face, s.shape, [], 'Reshaped a curve', (p, _, alt) => moveHandle(change!.base, s.l, w, p, !alt))
      }
      return true
    }
    const on = lineOn(ctx, q)
    if (!on) return false
    deps.onPick(on.id)
    const l = deps.lines().find((x) => x.id === on.id)!, p = ctx.onFace(on.face, q)
    if (!p || splitByFace(o, l).some((x) => x.face !== on.face)) return true
    const t = nearestOnLine(l, p).t
    begin(on.face, shapeOf(deps.lines(), l), [l], 'Bent a line', (to) => new Map([[l.id, bendLine(l, t, onto(o.faces[on.face].net, to))]]))
    return true
  }
  const followChange = (ctx: ViewCtx, alt: boolean) => {
    const c = change
    if (!c) return
    if (!c.begun && Math.hypot(q.x - c.downAt.x, q.y - c.downAt.y) < 4) return
    const p = ctx.onFace(c.face, q)
    if (!p) return
    if (!c.begun) deps.onAdjust(c.base, 'start', c.label)
    c.begun = true
    c.at = undefined
    const set = deps.snap()
    const edits = c.make(p, (x) => (c.at = set.on && !alt ? snapOnFace(x, c.marks, ctx.inchPerPx(c.face, q) * SNAP_PX, set.grid) : free(x)), alt)
    deps.onAdjust(adjust(c.base, edits, { alike: deps.together().alike, pairs: c.pairs }), 'move', c.label)
  }
  const endChange = (keep: boolean) => {
    const c = change, o = deps.object()
    change = null
    if (!c?.begun || !o) return
    if (!keep) return deps.onAdjust(c.base, 'end', c.label)
    // lead pushed over the edge of its face is cut there
    const was = new Map(c.base.map((l) => [l.id, l]))
    const lines = deps.lines().flatMap((l) => {
      const b = was.get(l.id)
      if (!b || b === l) return [l]
      const faces = new Set(splitByFace(o, b).map((x) => x.face))
      return faces.size === 1 ? clipToFace([l], o, [...faces][0], deps.newId).map((x, i) => (i ? x : { ...x, id: l.id })) : [l]
    })
    deps.onAdjust(lines, 'end', c.label)
  }

  const reachAt = (ctx: ViewCtx, face: number, q: Pt) => ctx.inchPerPx(face, q) * SNAP_PX * 2
  /** Hardware is on top, so it goes before the lines. */
  const eraseHit = (ctx: ViewCtx, q: Pt): string | null => {
    const hit = ctx.hit(q)
    const f = hit && deps.fittingAt(hit.net, ctx.inchPerPx(hit.face, q) * 4)
    ghost = f?.shapes ?? []
    return f ? f.id : lineHit(ctx, q)
  }

  const tool: ViewTool = {
    cursor: () => (drawing ? 'crosshair' : kind === 'place' ? 'copy' : kind === 'pattern' ? (hoverFace !== null ? 'copy' : 'default') : kind === 'adjust' ? (change ? 'grabbing' : hoverLine ? 'grab' : 'default') : kind === 'erase' ? (hoverLine ? 'pointer' : 'default') : hoverPiece ? 'copy' : 'default'),
    down: (p, ctx) => {
      if (p.button !== 0) return false
      q = p.q
      if (kind === 'adjust') return startChange(ctx)
      if (drawing) {
        if (draft?.bend) {
          draft.bend = ctx.onFace(draft.face, p.q) ?? draft.bend
          return true
        }
        if (draft?.clickMode) {
          draft.even = p.shift
          const e = endOn(ctx, p.q, p.shift, p.alt || p.ctrl)
          if (e) draft.end = e.p
          finish()
          return true
        }
        const hit = startAt(ctx, p.q)
        if (!hit) return false
        const s = snap(hit.net, ctx, hit.face, p.q, p.alt || p.ctrl)
        draft = { face: hit.face, p0: s.p, end: s.p, at: s, clickMode: false, downAt: p.q, even: p.shift }
        return true
      }
      if (kind === 'erase') {
        const id = eraseHit(ctx, p.q)
        if (!id) return false
        deps.onErase(id)
        hoverLine = null
        ghost = []
        return true
      }
      // a drag still turns the view: a pattern goes on when the button comes up without one
      if (kind === 'pattern') return false
      const hit = ctx.hit(p.q)
      if (!hit) return false
      if (kind === 'place') {
        deps.onPlace(hit.net, reachAt(ctx, hit.face, p.q))
        ghost = []
        return true
      }
      const piece = deps.pieces().find((pc) => pc.id && pointInPolygon(hit.net, pc.outer))
      if (!piece?.id) return false
      deps.onPaint(piece.id)
      return true
    },
    move: (p, ctx) => {
      q = p.q
      if (kind === 'adjust') {
        if (change) {
          followChange(ctx, p.alt || p.ctrl)
          return true
        }
        const l = lineHit(ctx, p.q)
        hoverLine = l ?? (gripAt(ctx, p.q) ? deps.picked() : null)
        return false
      }
      if (drawing) {
        if (draft?.bend) {
          draft.bend = ctx.onFace(draft.face, p.q) ?? draft.bend
          return true
        }
        if (draft) {
          draft.even = p.shift
          const e = endOn(ctx, p.q, p.shift, p.alt || p.ctrl)
          if (e) {
            draft.end = e.p
            draft.at = e
          }
          return true
        }
        const hit = startAt(ctx, p.q)
        hover = hit ? { face: hit.face, at: snap(hit.net, ctx, hit.face, p.q, p.alt || p.ctrl) } : null
        return false
      }
      if (kind === 'erase') {
        hoverLine = eraseHit(ctx, p.q)
        return false
      }
      const hit = ctx.hit(p.q)
      if (kind === 'place') {
        ghost = hit ? deps.placing(hit.net, reachAt(ctx, hit.face, p.q)) : []
        return false
      }
      if (kind === 'pattern') {
        hoverFace = hit?.face ?? null
        return false
      }
      hoverPiece = hit ? (deps.pieces().find((pc) => pc.id && pointInPolygon(hit.net, pc.outer))?.id ?? null) : null
      return false
    },
    up: (p) => {
      if (change) {
        endChange(true)
        return true
      }
      if (!drawing || !draft) return false
      if (draft.bend) {
        finish()
        return true
      }
      const moved = Math.hypot(p.q.x - draft.downAt.x, p.q.y - draft.downAt.y) > 6
      if (moved) finish()
      else draft.clickMode = true
      return true
    },
    click: (p, ctx) => {
      if (kind === 'adjust') {
        deps.onPick(null)
        return true
      }
      if (kind !== 'pattern' || p.button !== 0) return false
      const hit = ctx.hit(p.q)
      if (hit) deps.onPattern(hit.face)
      hoverFace = null
      return !!hit
    },
    key: (e) => {
      if (e.key === 'Escape') {
        if (change) endChange(false)
        else if (draft) draft = null
        else if (kind === 'adjust' && deps.picked()) deps.onPick(null)
        else deps.onExit?.()
        return true
      }
      if (kind === 'adjust' && (e.key === 'Delete' || e.key === 'Backspace') && deps.picked() && !change) {
        deps.onRemove()
        return true
      }
      return false
    },
    leave: () => {
      hover = null
      hoverLine = null
      hoverPiece = null
      ghost = []
      hoverFace = null
    },
    draw: (g, ctx) => {
      const o = deps.object()
      if (!o) return
      const dpr = ctx.dpr
      const polyline = (face: number, pts: Pt[]) => {
        const f = ctx.faces[face]
        if (!f) return
        const to3 = faceTo3D({ ...f.f, net: o.faces[face].net })
        g.beginPath()
        pts.forEach((q, k) => {
          const s = ctx.toScreen(to3(q))
          if (k) g.lineTo(s.x * dpr, s.y * dpr)
          else g.moveTo(s.x * dpr, s.y * dpr)
        })
      }
      const dot = (face: number, p: Pt, kindOf: Snapped['kind']) => {
        const f = ctx.faces[face]
        if (!f) return
        const s = ctx.toScreen(faceTo3D({ ...f.f, net: o.faces[face].net })(p))
        g.beginPath()
        g.arc(s.x * dpr, s.y * dpr, (kindOf === 'none' ? 3 : 5) * dpr, 0, Math.PI * 2)
        g.fillStyle = kindOf === 'none' ? 'rgba(224,138,20,0.6)' : '#e08a14'
        g.fill()
        g.strokeStyle = '#fff'
        g.lineWidth = 1.5 * dpr
        g.stroke()
      }
      const text = (s: string, below = 26) => {
        g.font = `600 ${11 * dpr}px system-ui, sans-serif`
        const w = g.measureText(s).width + 10 * dpr, x = (q.x + 14) * dpr, y = (q.y + below) * dpr
        g.fillStyle = 'rgba(43,42,40,0.92)'
        g.beginPath()
        g.roundRect(x, y - 9 * dpr, w, 18 * dpr, 4 * dpr)
        g.fill()
        g.fillStyle = '#fff'
        g.textAlign = 'left'
        g.textBaseline = 'middle'
        g.fillText(s, x + 5 * dpr, y + 0.5 * dpr)
      }
      /** the snap in use: what it's to, and what it's level with */
      const caught = (face: number, s: Snapped | undefined, size?: string) => {
        g.save()
        g.setLineDash([5 * dpr, 4 * dpr])
        g.strokeStyle = '#c03fa0'
        g.lineWidth = 1.5 * dpr
        for (const [a, b] of s?.guides ?? []) {
          polyline(face, [a, b])
          g.stroke()
        }
        g.restore()
        const t = [size, s?.label].filter(Boolean).join(' · ')
        if (t) text(t)
      }
      const grid = (face: number) => {
        const { on, grid: step } = deps.snap()
        const f = ctx.faces[face]
        if (!on || !step || !f?.facing || step / ctx.inchPerPx(face, q) < 5) return
        const m = deps.marks(face), [a, b, c, d] = m.axes
        const u = m.net.map((p) => ({ x: (p.x - m.middle.x) * a + (p.y - m.middle.y) * b, y: (p.x - m.middle.x) * c + (p.y - m.middle.y) * d }))
        const back = (x: number, y: number) => ({ x: m.middle.x + x * a + y * c, y: m.middle.y + x * b + y * d })
        const x0 = Math.min(...u.map((p) => p.x)), x1 = Math.max(...u.map((p) => p.x)), y0 = Math.min(...u.map((p) => p.y)), y1 = Math.max(...u.map((p) => p.y))
        g.save()
        polyline(face, m.net)
        g.closePath()
        g.clip()
        g.strokeStyle = 'rgba(40,70,120,0.22)'
        g.lineWidth = dpr
        for (let i = Math.ceil(x0 / step); i * step <= x1; i++) {
          polyline(face, [back(i * step, y0), back(i * step, y1)])
          g.stroke()
        }
        for (let i = Math.ceil(y0 / step); i * step <= y1; i++) {
          polyline(face, [back(x0, i * step), back(x1, i * step)])
          g.stroke()
        }
        g.restore()
      }
      const lead = (lines: LeadLine[], width: number) => {
        g.strokeStyle = '#e08a14'
        g.lineWidth = width * dpr
        g.lineCap = 'round'
        for (const l of lines)
          for (const part of splitByFace(o, l)) {
            if (part.face !== (draft?.face ?? change?.face) && !ctx.faces[part.face]?.facing) continue
            polyline(part.face, part.pts)
            g.stroke()
          }
      }
      if (drawing) {
        const f = draft?.face ?? hover?.face
        if (f !== undefined) grid(f)
        if (draft) {
          lead(made(), 3)
          dot(draft.face, draft.p0, 'end')
          const ef = kind === 'draw' ? (splitByFace(o, { p0: draft.p0, p1: draft.end }).pop()?.face ?? draft.face) : draft.face
          dot(ef, draft.end, draft.bend ? 'end' : draft.at.kind)
          const r = dist(draft.p0, draft.end)
          if (r > 0.05 && !draft.bend) caught(ef, draft.at, kind === 'shape' ? (deps.cornered() ? undefined : `${fmtIn(2 * r, 16)} across`) : fmtIn(r, 16))
        } else if (hover) {
          dot(hover.face, hover.at.p, hover.at.kind)
          caught(hover.face, hover.at)
        }
      }
      if (kind === 'pattern' && hoverFace !== null && o.faces[hoverFace]) {
        polyline(hoverFace, [...o.faces[hoverFace].net, o.faces[hoverFace].net[0]])
        g.fillStyle = 'rgba(224,138,20,0.12)'
        g.fill()
        lead(deps.pattern(hoverFace), 2)
      }
      if (kind === 'adjust') {
        const s = picked(ctx)
        if (hoverLine && !change && hoverLine !== s?.l.id) lead(deps.lines().filter((l) => l.id === hoverLine), 4)
        if (s) {
          if (change?.begun) grid(s.face)
          const S = (p: Pt) => at(ctx, s.face, p)!
          g.globalAlpha = 0.55
          lead(s.shape, 2.5)
          g.globalAlpha = 1
          lead([s.l], 4)
          const grip = (p: Pt, r: number, fill: string, square = false) => {
            g.beginPath()
            if (square) g.rect((p.x - r) * dpr, (p.y - r) * dpr, 2 * r * dpr, 2 * r * dpr)
            else g.arc(p.x * dpr, p.y * dpr, r * dpr, 0, Math.PI * 2)
            g.fillStyle = fill
            g.fill()
            g.strokeStyle = '#1f6fd0'
            g.lineWidth = 1.8 * dpr
            g.stroke()
          }
          for (const j of s.joints) grip(S(j), 4, '#fff', true)
          for (const [c, e] of [['c1', 'p0'], ['c2', 'p1']] as const) {
            if (!s.l[c]) continue
            g.strokeStyle = '#1f6fd0'
            g.lineWidth = 1.2 * dpr
            polyline(s.face, [s.l[e], s.l[c]!])
            g.stroke()
            grip(S(s.l[c]!), 5, '#8fc0ff')
          }
          if (s.middle && s.size) {
            grip(s.M, 8, '#1f6fd0')
            g.strokeStyle = '#fff'
            g.lineWidth = 1.6 * dpr
            g.beginPath()
            for (const [x, y] of [[1, 0], [0, 1]]) {
              g.moveTo((s.M.x - 4.5 * x) * dpr, (s.M.y - 4.5 * y) * dpr)
              g.lineTo((s.M.x + 4.5 * x) * dpr, (s.M.y + 4.5 * y) * dpr)
            }
            g.stroke()
            grip(s.size, 7, '#ffc46b')
          }
          if (change?.begun) caught(s.face, change.at, change.note)
        }
      }
      for (const s of ghost) {
        if (s.face < 0) continue
        polyline(s.face, s.closed ? [...s.pts, s.pts[0]] : s.pts)
        g.strokeStyle = kind === 'erase' ? '#d9534f' : '#e08a14'
        g.lineWidth = 2 * dpr
        g.stroke()
      }
      if (kind === 'erase' && hoverLine) {
        const l = deps.lines().find((x) => x.id === hoverLine)
        if (l) {
          g.strokeStyle = '#d9534f'
          g.lineWidth = 4 * dpr
          g.lineCap = 'round'
          for (const part of splitByFace(o, l)) {
            polyline(part.face, part.pts)
            g.stroke()
          }
        }
      }
      if (kind === 'paint' && hoverPiece) {
        const pc = deps.pieces().find((x) => x.id === hoverPiece)
        if (pc) {
          const c = pc.outer.reduce((a, q) => ({ x: a.x + q.x / pc.outer.length, y: a.y + q.y / pc.outer.length }), { x: 0, y: 0 })
          const face = o.faces.findIndex((f) => pointInPolygon(c, f.net))
          if (face >= 0) {
            polyline(face, [...pc.outer, pc.outer[0]])
            g.fillStyle = (deps.paintColor() ?? '#ffffff') + 'aa'
            g.fill()
            g.strokeStyle = '#e08a14'
            g.lineWidth = 2.5 * dpr
            g.stroke()
          }
        }
      }
    },
  }
  return tool
}

function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y)
}

const foldCache = new WeakMap<Object3D, Set<number>[]>()
/** Faces joined to each face by a fold (next to it in the layout too). */
function foldNeighbours(o: Object3D): Set<number>[] {
  const hit = foldCache.get(o)
  if (hit) return hit
  const out = o.faces.map(() => new Set<number>())
  for (const j of objectJoints(o)) if (j.kind === 'fold' && j.b !== null) {
    out[j.a].add(j.b)
    out[j.b].add(j.a)
  }
  foldCache.set(o, out)
  return out
}
