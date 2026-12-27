/**
 * Designing glass on the object in 3D: draw lead lines, curves, shapes and
 * ready-made patterns on its faces, erase them, and paint pieces with glass. Points are worked out on the face under
 * the pointer and turned back into layout (net) coordinates, so everything
 * lands in the same design as drawing on the flat layout.
 */
import { objectJoints } from '../../geometry/assembly'
import { clipToPolygon, splitByFace } from '../../geometry/camera3d'
import { bentLine, clipToFace } from '../../geometry/facePatterns'
import { faceTo3D } from '../../geometry/object3d'
import { pointInPolygon } from '../../geometry/polygon'
import { constrainAngle, snapPoint, type SnapKind } from '../snap'
import type { LeadLine, Object3D, Pt } from '../../model/types'
import type { ViewTool, ViewCtx } from './types'

export type DesignToolKind = 'pattern' | 'draw' | 'curve' | 'shape' | 'erase' | 'paint'

export type DesignDeps = {
  object: () => Object3D | null
  lines: () => LeadLine[]
  /** panel outline and fold lines, for snapping */
  guides: () => { border: LeadLine[]; folds: LeadLine[] }
  pieces: () => { id?: string; outer: Pt[]; color: string | null }[]
  paintColor: () => string | null
  onLines: (lines: LeadLine[]) => void
  newId: () => string
  /** the lead for a shape drawn on a face from a to b */
  shape: (face: number, a: Pt, b: Pt, even: boolean) => LeadLine[]
  /** the lead a click on a face would put down, on every face it goes on */
  pattern: (face: number) => LeadLine[]
  onPattern: (face: number) => void
  onErase: (id: string) => void
  onPaint: (pieceId: string) => void
  /** Escape with nothing in progress */
  onExit?: () => void
}

type Draft = { face: number; p0: Pt; end: Pt; kind: SnapKind; clickMode: boolean; downAt: Pt; even: boolean; /** a curve's ends are set: where it bends to */ bend?: Pt }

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

export function makeDesignTool(kind: DesignToolKind, deps: DesignDeps): ViewTool {
  let draft: Draft | null = null
  let hover: { face: number; p: Pt; kind: SnapKind } | null = null
  let hoverLine: string | null = null
  let hoverPiece: string | null = null
  let hoverFace: number | null = null
  const drawing = kind === 'draw' || kind === 'curve' || kind === 'shape'

  const snap = (p: Pt, ctx: ViewCtx, face: number, q: Pt) => {
    const g = deps.guides()
    const o = deps.object()
    const r = snapPoint(p, { lines: [...g.folds, ...deps.lines()], width: 0, height: 0, border: g.border, radius: ctx.inchPerPx(face, q) * SNAP_PX })
    // a snap that would leave the face (onto another part of the layout) isn't wanted
    if (o && r.kind !== 'none' && !nearFace(o, face, r.p)) return { p, kind: 'none' as SnapKind }
    return r
  }
  const endOn = (ctx: ViewCtx, q: Pt, shift: boolean): { p: Pt; kind: SnapKind } | null => {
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
    if (kind === 'shape' && !pointInPolygon(p, o.faces[draft.face].net)) return { p, kind: 'none' }
    return snap(p, ctx, kind === 'draw' ? (hit?.face ?? draft.face) : draft.face, q)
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
    draft = null
    if (lines.length) deps.onLines(lines)
  }

  const lineHit = (ctx: ViewCtx, q: Pt): string | null => {
    const o = deps.object()
    if (!o) return null
    let best: string | null = null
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
            best = l.id
          }
        }
      }
    }
    return best
  }

  const tool: ViewTool = {
    cursor: () => (drawing ? 'crosshair' : kind === 'pattern' ? (hoverFace !== null ? 'copy' : 'default') : kind === 'erase' ? (hoverLine ? 'pointer' : 'default') : hoverPiece ? 'copy' : 'default'),
    down: (p, ctx) => {
      if (p.button !== 0) return false
      if (drawing) {
        if (draft?.bend) {
          draft.bend = ctx.onFace(draft.face, p.q) ?? draft.bend
          return true
        }
        if (draft?.clickMode) {
          draft.even = p.shift
          const e = endOn(ctx, p.q, p.shift)
          if (e) draft.end = e.p
          finish()
          return true
        }
        const hit = startAt(ctx, p.q)
        if (!hit) return false
        const s = snap(hit.net, ctx, hit.face, p.q)
        draft = { face: hit.face, p0: s.p, end: s.p, kind: s.kind, clickMode: false, downAt: p.q, even: p.shift }
        return true
      }
      if (kind === 'erase') {
        const id = lineHit(ctx, p.q)
        if (!id) return false
        deps.onErase(id)
        hoverLine = null
        return true
      }
      // a drag still turns the view: a pattern goes on when the button comes up without one
      if (kind === 'pattern') return false
      const hit = ctx.hit(p.q)
      if (!hit) return false
      const piece = deps.pieces().find((pc) => pc.id && pointInPolygon(hit.net, pc.outer))
      if (!piece?.id) return false
      deps.onPaint(piece.id)
      return true
    },
    move: (p, ctx) => {
      if (drawing) {
        if (draft?.bend) {
          draft.bend = ctx.onFace(draft.face, p.q) ?? draft.bend
          return true
        }
        if (draft) {
          draft.even = p.shift
          const e = endOn(ctx, p.q, p.shift)
          if (e) {
            draft.end = e.p
            draft.kind = e.kind
          }
          return true
        }
        const hit = startAt(ctx, p.q)
        hover = hit ? { face: hit.face, ...snap(hit.net, ctx, hit.face, p.q) } : null
        return false
      }
      if (kind === 'erase') {
        hoverLine = lineHit(ctx, p.q)
        return false
      }
      const hit = ctx.hit(p.q)
      if (kind === 'pattern') {
        hoverFace = hit?.face ?? null
        return false
      }
      hoverPiece = hit ? (deps.pieces().find((pc) => pc.id && pointInPolygon(hit.net, pc.outer))?.id ?? null) : null
      return false
    },
    up: (p) => {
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
      if (kind !== 'pattern' || p.button !== 0) return false
      const hit = ctx.hit(p.q)
      if (hit) deps.onPattern(hit.face)
      hoverFace = null
      return !!hit
    },
    key: (e) => {
      if (e.key === 'Escape') {
        if (draft) draft = null
        else deps.onExit?.()
        return true
      }
      return false
    },
    leave: () => {
      hover = null
      hoverLine = null
      hoverPiece = null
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
      const dot = (face: number, p: Pt, kindOf: SnapKind) => {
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
      const lead = (lines: LeadLine[], width: number) => {
        g.strokeStyle = '#e08a14'
        g.lineWidth = width * dpr
        g.lineCap = 'round'
        for (const l of lines)
          for (const part of splitByFace(o, l)) {
            if (part.face !== draft?.face && !ctx.faces[part.face]?.facing) continue
            polyline(part.face, part.pts)
            g.stroke()
          }
      }
      if (drawing) {
        if (draft) {
          lead(made(), 3)
          dot(draft.face, draft.p0, 'end')
          const ef = kind === 'draw' ? (splitByFace(o, { p0: draft.p0, p1: draft.end }).pop()?.face ?? draft.face) : draft.face
          dot(ef, draft.end, draft.bend ? 'end' : draft.kind)
        } else if (hover) dot(hover.face, hover.p, hover.kind)
      }
      if (kind === 'pattern' && hoverFace !== null && o.faces[hoverFace]) {
        polyline(hoverFace, [...o.faces[hoverFace].net, o.faces[hoverFace].net[0]])
        g.fillStyle = 'rgba(224,138,20,0.12)'
        g.fill()
        lead(deps.pattern(hoverFace), 2)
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

function nearFace(o: Object3D, face: number, p: Pt) {
  const net = o.faces[face].net
  if (pointInPolygon(p, net)) return true
  for (let i = 0; i < net.length; i++) if (segDist(p, net[i], net[(i + 1) % net.length]) < 1e-3) return true
  return false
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
