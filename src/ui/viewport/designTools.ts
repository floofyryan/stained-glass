/**
 * Designing glass on the object in 3D: draw lead lines on its faces, erase
 * them, and paint pieces with glass. Points are worked out on the face under
 * the pointer and turned back into layout (net) coordinates, so everything
 * lands in the same design as drawing on the flat layout.
 */
import { objectJoints } from '../../geometry/assembly'
import { clipToPolygon, splitByFace } from '../../geometry/camera3d'
import { faceTo3D } from '../../geometry/object3d'
import { pointInPolygon } from '../../geometry/polygon'
import { constrainAngle, snapPoint, type SnapKind } from '../snap'
import type { LeadLine, Object3D, Pt } from '../../model/types'
import type { PlacedShape } from '../../geometry/fittings'
import type { ViewTool, ViewCtx } from './types'

export type DesignToolKind = 'draw' | 'erase' | 'paint' | 'place'

export type DesignDeps = {
  object: () => Object3D | null
  lines: () => LeadLine[]
  /** panel outline and fold lines, for snapping */
  guides: () => { border: LeadLine[]; folds: LeadLine[] }
  pieces: () => { id?: string; outer: Pt[]; color: string | null }[]
  paintColor: () => string | null
  onLine: (p0: Pt, p1: Pt) => void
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

type Draft = { face: number; p0: Pt; end: Pt; kind: SnapKind; clickMode: boolean; downAt: Pt }

const SNAP_PX = 10

export function makeDesignTool(kind: DesignToolKind, deps: DesignDeps): ViewTool {
  let draft: Draft | null = null
  let hover: { face: number; p: Pt; kind: SnapKind } | null = null
  let hoverLine: string | null = null
  let hoverPiece: string | null = null
  let ghost: PlacedShape[] = []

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
    if (hit && (hit.face === draft.face || folds[draft.face]?.has(hit.face))) p = hit.net
    else {
      // off the face (or past a seam): stay on the starting face's plane and stop at its edge
      p = ctx.onFace(draft.face, q)
      if (p && !pointInPolygon(p, o.faces[draft.face].net)) p = clipToPolygon(draft.p0, p, o.faces[draft.face].net)
    }
    if (!p) return null
    if (shift) p = constrainAngle(draft.p0, p)
    return snap(p, ctx, hit?.face ?? draft.face, q)
  }
  const finish = () => {
    if (draft && Math.hypot(draft.end.x - draft.p0.x, draft.end.y - draft.p0.y) > 0.05) deps.onLine(draft.p0, draft.end)
    draft = null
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

  const reachAt = (ctx: ViewCtx, face: number, q: Pt) => ctx.inchPerPx(face, q) * SNAP_PX * 2
  /** Hardware is on top, so it goes before the lines. */
  const eraseHit = (ctx: ViewCtx, q: Pt): string | null => {
    const hit = ctx.hit(q)
    const f = hit && deps.fittingAt(hit.net, ctx.inchPerPx(hit.face, q) * 4)
    ghost = f?.shapes ?? []
    return f ? f.id : lineHit(ctx, q)
  }

  const tool: ViewTool = {
    cursor: () => (kind === 'draw' ? 'crosshair' : kind === 'place' ? 'copy' : kind === 'erase' ? (hoverLine ? 'pointer' : 'default') : hoverPiece ? 'copy' : 'default'),
    down: (p, ctx) => {
      if (p.button !== 0) return false
      if (kind === 'draw') {
        if (draft?.clickMode) {
          const e = endOn(ctx, p.q, p.shift)
          if (e) draft.end = e.p
          finish()
          return true
        }
        const hit = ctx.hit(p.q)
        if (!hit) return false
        const s = snap(hit.net, ctx, hit.face, p.q)
        draft = { face: hit.face, p0: s.p, end: s.p, kind: s.kind, clickMode: false, downAt: p.q }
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
      if (kind === 'draw') {
        if (draft) {
          const e = endOn(ctx, p.q, p.shift)
          if (e) {
            draft.end = e.p
            draft.kind = e.kind
          }
          return true
        }
        const hit = ctx.hit(p.q)
        hover = hit ? { face: hit.face, ...snap(hit.net, ctx, hit.face, p.q) } : null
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
      hoverPiece = hit ? (deps.pieces().find((pc) => pc.id && pointInPolygon(hit.net, pc.outer))?.id ?? null) : null
      return false
    },
    up: (p) => {
      if (kind !== 'draw' || !draft) return false
      const moved = Math.hypot(p.q.x - draft.downAt.x, p.q.y - draft.downAt.y) > 6
      if (moved) finish()
      else draft.clickMode = true
      return true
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
      ghost = []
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
      if (kind === 'draw') {
        if (draft) {
          g.strokeStyle = '#e08a14'
          g.lineWidth = 3 * dpr
          g.lineCap = 'round'
          for (const part of splitByFace(o, { p0: draft.p0, p1: draft.end })) {
            polyline(part.face, part.pts)
            g.stroke()
          }
          dot(draft.face, draft.p0, 'end')
          const ef = splitByFace(o, { p0: draft.p0, p1: draft.end }).pop()?.face ?? draft.face
          dot(ef, draft.end, draft.kind)
        } else if (hover) dot(hover.face, hover.p, hover.kind)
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
