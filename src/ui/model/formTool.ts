/**
 * The Model step's tool in the 3D view. Draw on a face, pull it, cut, slice,
 * join, measure; picking anything else and the corner-by-corner tools are
 * passed down to editTool.ts. Steps in progress live in store/session.ts, so
 * the card by the pointer, typing and dragging all change the same settings.
 */
import { findRegion, isClosedCurve, refRegion, segmentsIn, type Region } from '../../features/regions'
import { curvePoints, trimAt } from '../../features/curves'
import { edgeDir } from '../../features/edges'
import { samePlane, to2, to3 } from '../../features/frame'
import { bodyId, bodyIds, bodyName, findEdge, isHiddenBody, refEdge, refFace } from '../../features/refs'
import type { EdgeWay, Feature, FeatureBody, FeatureOf, RegionRef } from '../../features/types'
import { pointInPolygon, polygonsOverlap } from '../../geometry/polygon'
import { edgeAngle, edgeEnds, edges, meshBounds, faceArea, faceCentre, faceLabel, faceVerts } from '../../mesh/mesh'
import { noSel, selFrom } from '../../mesh/ops'
import { newell, vadd, vcross, vdist, vdot, vlerp, vmean, vnorm, vscale, vsub } from '../../mesh/v3'
import type { Frame, Hardware, HardwareKind, Mesh, MeshFace, Pt, Sketch, SketchCurve, V3 } from '../../model/types'
import { fmtIn, parseInches } from '../../model/units'
import { currentMesh, repeatLast, useModel, type EditTool, type Filter, type SelectMode } from '../../store/model'
import { begin, cancel, change, closeCard, confirm, make, typeKey } from '../../store/session'
import { useStore } from '../../store/store'
import type { ViewCtx, ViewTool } from '../viewport/types'
import { doorsOf, HARDWARE, hardwareName, newDoor, onCorner, onEdge, onFace, spotsOf } from '../../hardware/hardware'
import { hardwareMiddles } from '../../hardware/shapes'
import { hideFaces, makeEditTool, revealAll } from './editTool'
import { bevelEdges, combineParts, facesChosen, pickDrawn, makeDoor, pickHardware, remove, resized, resizeWhole, selectBody, swingDoor } from './formOps'
import { commandFor } from './keymap'
import { opById, setGuides } from './operators'
import { drawnRegions, facePlane, ippAt, neatStep, onPlane, openPlane, pickCurve, pickRegion, segDist, snapTo, type Plane, type ShownRegion, type Snap } from './tools/plane'

export type FormToolOpts = {
  /** where the selection's action bar goes (screen px), or null to hide it */
  anchor?: (p: Pt | null) => void
  /** where the card for the step goes */
  card?: (p: Pt) => void
}

const md = () => useModel.getState()
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))
const working = (): Mesh | null => md().preview ?? currentMesh()
const fmt = (x: number) => fmtIn(x, 16)

export const TONE: Record<string, string> = { join: '#3d7fd6', cut: '#d23c3c', intersect: '#8a4fc7', new: '#2c9c4a' }
const PICK = '#e08a14'
const LINE = '#1f6fd0'

type DrawKind = 'line' | 'rect' | 'circle' | 'slice' | 'arc' | 'curve' | 'slot'
const DRAWS: EditTool[] = ['line', 'rect', 'circle', 'slice', 'arc', 'curve', 'slot']
/** Drawn point by point. (An arc and a slot are, until their two ends are set.) */
const POINTWISE: EditTool[] = ['line', 'slice', 'arc', 'curve', 'slot']
const TWO_ENDS: EditTool[] = ['arc', 'slot']
/** What can be done without leaving the face being drawn on. */
const LEAVES: string[] = ['pull', 'move', 'rotate', 'scale', 'border', 'bevel', 'combine', 'slice', 'design', 'add', 'loopcut', 'knife', 'duplicate', 'bevel-verts']
/** Tools where a drag on the model works on what's under the pointer. */
const PRESS: EditTool[] = ['pull', 'inset', 'bevel']

/** What a pointer-led step follows. */
type Lead = {
  kind: 'pull' | 'ridge' | 'edge' | 'border' | 'bevel'
  /** where it starts and which way it goes */
  at: V3
  n: V3
  q0: Pt
  /** the button is down */
  drag: boolean
  moved: boolean
  /** heights to stop level with, and what's there */
  stops: Stop[]
  /** the far side of the shape, going in */
  far: number
}
/** part: another part's face in the way, which the pull would join on to */
type Stop = { d: number; label: string; part?: { body: string; face: MeshFace } }
type Target = { faces: string[]; regions: RegionRef[]; curve: string | null; edges?: string[] }

let sidesUsed = 8
let flatsUsed = 6
let perSpan = 4
let keepUsed: FeatureOf<'slice'>['keep'] = 'seam'
/** The next lines drawn are guides. */
let guides = false
setGuides(() => {
  guides = true
  md().set({ edit: true, tool: 'line', shelfTool: 'line' })
})

export function makeFormTool(opts: FormToolOpts): ViewTool & { exec: (id: string) => boolean; takeBack: () => boolean } {
  let lead: Lead | null = null
  let q: Pt = { x: 0, y: 0 }
  let ctxNow: ViewCtx | null = null
  let queued: { ctrl: boolean; shift: boolean } | null = null
  let press: { q: Pt; what: 'arrow' | 'target' | 'empty' | 'pill'; target?: Target; run?: () => void } | null = null
  let lastClick: { t: number; q: Pt } | null = null
  let hoverRegion: ShownRegion | null = null
  let hoverCurve: Sketch | null = null
  let hoverFace: number | null = null
  let arrow: { a: Pt; b: Pt } | null = null
  // drawing
  let plane: Plane | null = null
  let held: Plane | null = null
  /** the face that was selected when the tool was chosen: it's drawn on until the pointer goes elsewhere */
  let began: { q: Pt; face: string } | null = null
  let snap: Snap | null = null
  let lock: 'u' | 'v' | null = null
  let start: { p: Pt; centred: boolean } | null = null
  let path: Pt[] = []
  let typed = ''
  /** the two ends of the arc or slot being drawn */
  let ends: [Pt, Pt] | null = null
  let sizes: { w?: number; h?: number; dia?: number; bulge?: number } = {}
  /** the last thing drawn on the face, picked when you finish */
  let drew: string | null = null
  /** the arrows that change the whole shape's size, and the drag on one */
  let ends3: { axis: number; end: -1 | 1; at: Pt; dir: Pt }[] = []
  let sizePills: { axis: number; x: number; y: number; w: number }[] = []
  let sizing: { axis: number; end: -1 | 1; q0: Pt; base: Mesh; was: number; now: number; px: Pt; every: boolean } | null = null
  let fitting: { item: Omit<Hardware, 'id'>; mark: V3[] } | null = null
  let trimming: { sketch: Sketch; at: Pt; gone: Pt[] } | null = null
  // measuring and joining
  let marks: Mark[] = []
  let markHover: Mark | null = null
  let firstPart: string | null = null

  const nothing = () => {
    const s = md()
    return !s.sel.verts.length && !s.regions.length && !s.curves.length
  }
  const base = makeEditTool({
    kind: (ctx, m, p) => kindAt(ctx, m, p),
    arrows: () => !lead && (['move', 'rotate', 'scale'].includes(md().tool) || (md().tool === 'select' && (md().selectMode !== 'face' || md().body !== null))),
    quiet: () => !!lead || !!md().session?.live || !!start || !!path.length || ![...PRESS, 'select', 'move', 'rotate', 'scale', 'extrude'].includes(md().tool) || !!hoverRegion || !!hoverCurve,
  })

  /** What a click would pick here: only corners, edges or faces if one was chosen, else whatever is nearest. */
  function kindAt(ctx: ViewCtx, m: Mesh, p: Pt): SelectMode | null {
    const f = md().filter
    if (f === 'body') return 'face'
    if (f !== 'auto') return f
    if (PRESS.includes(md().tool) && (md().tool !== 'pull' || md().sketch)) return md().tool === 'bevel' && base.pickEdge(ctx, m, p, 12) ? 'edge' : 'face'
    const face = base.pickFace(ctx, p)
    // on a face that's small on screen, stay clear of its corners and edges
    let room = 1
    if (face !== null && m.faces[face]) {
      // from its corners: an opening isn't drawn, so it has no outline on screen
      const s = faceVerts(m, m.faces[face]).map(ctx.toScreen)
      const w = Math.max(...s.map((a) => a.x)) - Math.min(...s.map((a) => a.x)), h = Math.max(...s.map((a) => a.y)) - Math.min(...s.map((a) => a.y))
      room = Math.min(1, Math.min(w, h) / 60)
    }
    if (md().tool === 'pull') return base.pickEdge(ctx, m, p, 6 * room) ? 'edge' : 'face'
    if (base.pickVert(ctx, m, p, 8 * room) !== null) return 'vert'
    if (base.pickEdge(ctx, m, p, 6 * room)) return 'edge'
    return 'face'
  }

  // ---- steps that follow the pointer -----------------------------------------

  /** What the push/pull arrow would work on now. */
  function chosen(): Target | null {
    const s = md()
    if (s.body !== null) return null
    if (s.regions.length) return { faces: [], regions: s.regions, curve: null }
    if (s.curves.length === 1) return { faces: [], regions: [], curve: s.curves[0] }
    if (s.selectMode === 'edge' && s.sel.edges.length && !s.points) return { faces: [], regions: [], curve: null, edges: s.sel.edges }
    const faces = facesChosen()
    return faces.length ? { faces, regions: [], curve: null } : null
  }
  function handleOf(m: Mesh, t: Target): { at: V3; n: V3 } | null {
    if (t.edges?.length) {
      const k = t.edges[t.edges.length - 1], E = edges(m)
      if (!E.has(k)) return null
      const [a, b] = edgeEnds(k)
      return { at: vlerp(m.verts[a], m.verts[b], 0.5), n: edgeDir(m, k, 'out', E) }
    }
    if (t.regions.length) {
      const r = findRegion(m, t.regions[t.regions.length - 1])
      return 'error' in r ? null : { at: to3(r.frame, r.at), n: r.frame.n }
    }
    if (t.curve) {
      const s = m.sketches?.find((x) => x.id === t.curve)
      if (!s || isClosedCurve(s.curve) || s.guide) return null
      const seg = segmentsIn(s.frame, s)
      const [a, b] = seg[Math.floor((seg.length - 1) / 2)]
      return { at: to3(s.frame, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), n: s.frame.n }
    }
    const f = m.faces.find((x) => x.id === t.faces[t.faces.length - 1])
    return f ? { at: faceCentre(m, f), n: newell(faceVerts(m, f)) } : null
  }

  function stopsFor(m: Mesh, at: V3, n: V3): Lead['stops'] {
    const seen = new Map<number, string>()
    for (const f of m.faces) {
      const ps = faceVerts(m, f)
      const flat = Math.abs(vdot(newell(ps), n)) > 1 - 1e-6
      for (const p of ps) {
        const d = Math.round(vdot(vsub(p, at), n) * 1e5) / 1e5
        if (Math.abs(d) > 1e-4 && (flat || !seen.has(d))) seen.set(d, flat ? faceLabel(f) : 'corner')
      }
    }
    return [...seen].map(([d, label]) => ({ d, label }))
  }
  /** The nearest face of each other part that's straight ahead of what's being pulled. */
  function partsAhead(m: Mesh, t: Target, at: V3, n: V3): Stop[] {
    const u = vnorm(Math.abs(n[1]) > 0.9 ? vcross(n, [1, 0, 0]) : vcross(n, [0, 1, 0])), v = vcross(n, u)
    const down = (p: V3) => ({ x: vdot(p, u), y: vdot(p, v) })
    const mine = m.faces.filter((f) => t.faces.includes(f.id))
    const shapes = [...mine.map((f) => faceVerts(m, f).map(down)), ...t.regions.flatMap((r) => {
      const x = findRegion(m, r)
      return 'error' in x ? [] : [x.outer.map((p) => down(to3(x.frame, p)))]
    })]
    // drawn on a face: that face's part isn't another one
    const own = new Set(mine.map(bodyId))
    if (t.regions.length) for (const f of m.faces) {
      const ps = faceVerts(m, f)
      if (Math.abs(vdot(newell(ps), n)) > 1 - 1e-6 && Math.abs(vdot(vsub(ps[0], at), n)) < 2e-3 && pointInPolygon(down(at), ps.map(down))) own.add(bodyId(f))
    }
    if (!own.size) return []
    const best = new Map<string, Stop>()
    for (const f of m.faces) {
      const body = bodyId(f), ps = faceVerts(m, f)
      if (own.has(body) || isHiddenBody(m, body) || vdot(newell(ps), n) > -1 + 1e-6) continue
      const d = vdot(vsub(ps[0], at), n)
      if (d < 1e-4 || (best.get(body)?.d ?? Infinity) <= d) continue
      const p2 = ps.map(down)
      // drawn in a little, so parts that would only share an edge don't count
      if (!shapes.some((s) => polygonsOverlap(shrink(s), shrink(p2)))) continue
      best.set(body, { d, label: bodyName(m, body), part: { body, face: f } })
    }
    return [...best.values()]
  }
  const shrink = (ps: Pt[]) => {
    const c = { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length }
    return ps.map((p) => ({ x: c.x + (p.x - c.x) * 0.999, y: c.y + (p.y - c.y) * 0.999 }))
  }

  function startPull(ctx: ViewCtx, t: Target, drag: boolean): boolean {
    const m = currentMesh()
    const h = m && handleOf(m, t)
    if (!m || !h) return false
    const f: FeatureBody = t.edges?.length ? { kind: 'edge', edges: t.edges.map((k) => refEdge(m, k)), d: 0, way: 'out', connect: true } : t.curve ? { kind: 'ridge', sketch: t.curve, d: 0 } : { kind: 'pull', ...(t.faces.length ? { faces: m.faces.filter((x) => t.faces.includes(x.id)).map((x) => refFace(m, x)) } : {}), ...(t.regions.length ? { regions: t.regions } : {}), d: 0, extent: { to: 'distance' }, op: 'auto', seam: false, connect: true }
    if (!begin(f)) return false
    const deep = m.verts.length ? Math.min(...m.verts.map((p) => vdot(vsub(p, h.at), h.n))) : 0
    lead = { kind: t.edges?.length ? 'edge' : t.curve ? 'ridge' : 'pull', ...h, q0: q, drag, moved: false, stops: t.edges?.length ? [] : [...partsAhead(m, t, h.at, h.n), ...stopsFor(m, h.at, h.n)], far: deep }
    ctxNow = ctx
    hints()
    return true
  }
  /** Pull the edge another way: out, up or level. */
  function turnEdge(back: boolean) {
    const s = md().session, L = lead
    if (!L || s?.feature.kind !== 'edge') return
    const f = s.feature, order: EdgeWay[] = ['out', 'up', 'level']
    const k = findEdge(s.base, f.edges[f.edges.length - 1])
    if (!k) return
    const was = L.n
    let way = f.way
    // an upright edge has only one way to go
    do way = order[(order.indexOf(way) + (back ? 2 : 1)) % 3]
    while (way !== f.way && Math.abs(vdot(edgeDir(s.base, k, way), was)) > 1 - 1e-6)
    L.n = edgeDir(s.base, k, way)
    L.stops = way === 'out' ? [] : stopsFor(s.base, L.at, L.n)
    change({ way } as Partial<Feature>)
    if (L.moved) queued = { ctrl: false, shift: false }
  }
  function startWidth(ctx: ViewCtx, kind: 'border' | 'bevel', drag: boolean): boolean {
    const m = currentMesh()
    if (!m) return false
    if (kind === 'border') {
      const fs = m.faces.filter((f) => facesChosen().includes(f.id))
      if (!fs.length || !begin({ kind: 'border', faces: fs.map((f) => refFace(m, f)), w: 0.25 })) return false
    } else if (!bevelEdges()) return false
    const vs = md().sel.verts.map((v) => m.verts[v])
    lead = { kind, at: vs.length ? vmean(vs) : [0, 0, 0], n: [0, 1, 0], q0: q, drag, moved: false, stops: [], far: 0 }
    ctxNow = ctx
    hints()
    return true
  }

  function hints() {
    const f = md().session?.feature
    const h: [string, string][] = [[lead?.drag ? 'Let go' : 'Click / Enter', 'done'], ['0–9', 'type a size'], ['Esc', 'cancel']]
    if (f?.kind === 'pull') h.push(['Tab', 'join / cut / intersect / separate'], ['Point at a face', 'level with it'], ...(f.faces ? ([['Ctrl', 'keep the seam']] as [string, string][]) : []))
    if (f?.kind === 'edge') h.push(['Tab', 'out / up / level'])
    if (f?.kind === 'bevel') h.push(['↑ ↓', `flat sections (${f.flats ?? 1})`])
    h.push(['Shift', 'fine'])
    md().set({ hints: h })
  }

  /** How far along a direction the pointer has gone. */
  const along = (ctx: ViewCtx, L: Lead) => {
    const a = ctx.toScreen(L.at), b = ctx.toScreen(vadd(L.at, L.n))
    const sx = b.x - a.x, sy = b.y - a.y, l2 = sx * sx + sy * sy
    const ipp = ippAt(ctx, L.at)
    const dx = q.x - L.q0.x, dy = q.y - L.q0.y
    return l2 * ipp * ipp > 0.02 ? (dx * sx + dy * sy) / l2 : -dy * ipp
  }

  function follow(ctx: ViewCtx, ctrl: boolean, shift: boolean) {
    const L = lead, s = md().session
    if (!L || !s?.live) return
    if (s.typed?.text) return
    const ipp = ippAt(ctx, L.at)
    if (L.kind === 'border' || L.kind === 'bevel') {
      const step = shift ? 1 / 64 : 1 / 16
      const w = Math.round((Math.hypot(q.x - L.q0.x, q.y - L.q0.y) * ipp * 0.5) / step) * step
      return change((f) => ({ ...f, w: Math.max(0, w) }) as Feature)
    }
    const raw = along(ctx, L)
    const step = shift ? 1 / 64 : neatStep(ipp)
    let d = Math.round(raw / step) * step
    let note: string | undefined
    if (L.kind === 'ridge') return change((f) => ({ ...f, d }) as Feature)
    let extent: FeatureOf<'pull'>['extent'] = { to: 'distance' }
    const f = s.feature as FeatureOf<'pull'>
    // pointing at a face that faces the same way: level with it
    const m = s.base
    const near = shift ? undefined : L.stops.filter((x) => Math.abs(x.d - raw) < ipp * (x.part ? 14 : 7)).sort((a, b) => Number(!!b.part) - Number(!!a.part) || Math.abs(a.d - raw) - Math.abs(b.d - raw))[0]
    if (L.kind === 'edge') return change((g) => ({ ...g, d: near ? near.d : d }) as Feature, near && `level with ${near.label}`)
    if (near) {
      d = near.d
      note = `level with ${near.label}`
    }
    // on to another part: it stops there, and the two become one
    const joins = f.op === 'auto' || f.op === 'join'
    const over = L.moved && !shift && joins && L.stops.some((x) => x.part) ? base.pickFace(ctx, q) : null
    const meets = !joins ? undefined : near?.part ? near : over === null || !m.faces[over] ? undefined : L.stops.find((x) => x.part?.body === bodyId(m.faces[over]))
    const pointed = L.moved && !shift && !meets ? levelFace(ctx, m, L, f) : null
    if (meets?.part) {
      extent = { to: 'face', face: refFace(m, meets.part.face) }
      d = meets.d
      note = undefined
    } else if (pointed) {
      extent = { to: 'face', face: refFace(m, pointed) }
      d = vdot(vsub(faceCentre(m, pointed), L.at), L.n)
      note = `level with ${faceLabel(pointed)}`
    } else if (f.regions?.length && raw < L.far - ipp * 6 && L.far < -1e-3 && (f.op === 'auto' || f.op === 'cut')) {
      extent = { to: 'all' }
      d = L.far - 0.5
      note = 'right through'
    }
    change((g) => ({ ...g, d, extent, seam: ctrl && !!(g as FeatureOf<'pull'>).faces }) as Feature, note)
  }
  /** A face under the pointer, facing the same way as what's being pulled, but at another height. */
  function levelFace(ctx: ViewCtx, m: Mesh, L: Lead, f: FeatureOf<'pull'>) {
    let best: { z: number; i: number } | null = null
    const mine = new Set((f.faces ?? []).map((x) => x.id))
    m.faces.forEach((x, i) => {
      const ps = faceVerts(m, x)
      const n = newell(ps)
      const ring = ps.map((p) => ctx.toScreen(p))
      if (!pointInPolygon(q, ring) || vdot(n, ctx.cam.basis.toEye) < 0.05) return
      const z = Math.max(...ring.map((p) => p.z))
      if (!best || z > best.z) best = { z, i }
    })
    const b = best as { z: number; i: number } | null
    if (!b) return null
    const x = m.faces[b.i], n = newell(faceVerts(m, x))
    if (mine.has(x.id) || Math.abs(vdot(n, L.n)) < 1 - 1e-6) return null
    return Math.abs(vdot(vsub(faceCentre(m, x), L.at), L.n)) > 1e-4 ? x : null
  }
  const flush = () => {
    if (queued && ctxNow) {
      const p = queued
      queued = null
      follow(ctxNow, p.ctrl, p.shift)
    }
  }
  const finish = () => {
    flush()
    lead = null
    const tool = md().tool
    const ok = confirm()
    if (!ok && md().session?.live) cancel()
    if (PRESS.includes(tool) && md().shelfTool !== tool) md().set({ tool: md().shelfTool })
    return ok
  }
  const drop = () => {
    lead = null
    queued = null
    cancel()
  }

  /** Undo with something half done takes that back (a line point by point) and leaves the saved steps alone. */
  const takeBack = (): boolean => {
    if (sizing) endSize(false)
    else if (path.length > 1) {
      if (typed) typed = ''
      else path = path.slice(0, -1)
      md().set({})
    } else if (drawing()) stopDrawing()
    else if (md().session?.live) drop()
    else return base.takeBack()
    return true
  }

  // ---- drawing ----------------------------------------------------------------

  const drawing = () => !!start || !!path.length
  const stopDrawing = () => {
    start = null
    ends = null
    path = []
    typed = ''
    sizes = {}
    lock = null
    snap = null
    if (md().session?.live) cancel()
    md().set({ status: '', hints: [] })
  }
  /** The plane to draw on: the one in use, the one held with Shift, the face under the pointer, or the floor. */
  function planeAt(ctx: ViewCtx, m: Mesh): Plane {
    const mine = md().sketch ? m.faces.findIndex((x) => x.id === md().sketch) : -1
    if (mine >= 0) return facePlane(m, mine)
    if (held) return held
    const on = began && Math.hypot(q.x - began.q.x, q.y - began.q.y) < 3 ? m.faces.findIndex((x) => x.id === began!.face && !x.open) : -1
    if (on >= 0) return facePlane(m, on)
    const f = base.pickFace(ctx, q)
    if (f !== null && ctx.faces[f]?.facing && !m.faces[f].open) return facePlane(m, f)
    for (const r of drawnRegions(m)) {
      const p = onPlane(ctx, r.frame, q)
      if (p && pointInPolygon(p, r.outer)) {
        const s = m.sketches!.find((x) => r.curves.includes(x.id))!
        return { frame: s.frame, on: null, label: 'drawing' }
      }
    }
    return openPlane(ctx)
  }
  /** Started at the foot of a wall, and the pointer has gone out over the floor: the floor. */
  function footOf(ctx: ViewCtx, at: V3): Plane | null {
    const floor = openPlane(ctx)
    if (!plane?.on || Math.abs(at[1]) > 1e-6 || floor.frame.n[1] < 0.9 || Math.abs(plane.frame.n[1]) > 0.7) return null
    const p = onPlane(ctx, plane.frame, q)
    // below the wall, not just past the side or the top of it
    return p && to3(plane.frame, p)[1] < -ippAt(ctx, at) * 4 ? floor : null
  }
  /** Started on an edge or corner two faces share: draw on the one the pointer goes to. */
  function changeFace(ctx: ViewCtx, m: Mesh) {
    const from = start?.p ?? (path.length === 1 ? path[0] : null)
    if (held || ends || md().sketch || !plane || !from || sizes.w !== undefined || sizes.h !== undefined) return
    const at = to3(plane.frame, from)
    const i = base.pickFace(ctx, q)
    const next = i !== null && ctx.faces[i]?.facing && !m.faces[i].open && m.faces[i].id !== plane.on?.id ? facePlane(m, i) : footOf(ctx, at)
    if (!next) return
    const p = to2(next.frame, at)
    if (vdist(to3(next.frame, p), at) > 1e-6 || (next.on && !onRim(m, p, next))) return
    plane = next
    if (start) {
      start = { ...start, p }
      change((f) => (f.kind === 'sketch' ? { ...f, on: next.on, sketch: { ...f.sketch, frame: next.frame } } : f))
    } else path = [p]
  }
  function aim(ctx: ViewCtx, m: Mesh, free: boolean) {
    if (!drawing()) plane = planeAt(ctx, m)
    else changeFace(ctx, m)
    if (!plane) return
    const from = path[path.length - 1] ?? start?.p ?? null
    snap = snapTo(ctx, m, plane.frame, q, { from: POINTWISE.includes(md().tool) && !start ? from : null, own: path, lock: lock && from ? lock : null, free })
  }
  const sketchOf = (curve: SketchCurve): FeatureBody => ({ kind: 'sketch', on: plane!.on, sketch: { name: 'Drawing', frame: plane!.frame, curve, ...(guides ? { guide: true } : {}) } })

  /** The rectangle or circle for where the pointer is, keeping any sizes typed. */
  function shapeNow(centred: boolean): SketchCurve {
    const a = start!.p, p = snap?.p ?? a
    if (ends) {
      const [e, f] = ends
      const l = Math.hypot(f.x - e.x, f.y - e.y)
      // how far the pointer is off the line between the ends, + to its left
      const off = ((f.x - e.x) * (p.y - e.y) - (f.y - e.y) * (p.x - e.x)) / l
      if (md().tool === 'slot') return { kind: 'slot', a: e, b: f, w: sizes.w ?? Math.max(1e-3, Math.abs(off) * 2), sides: flatsUsed }
      return { kind: 'arc', a: e, b: f, bulge: sizes.bulge !== undefined ? (off < 0 ? -1 : 1) * Math.abs(sizes.bulge) : off, sides: flatsUsed }
    }
    if (md().tool === 'circle') return { kind: 'poly', x: a.x, y: a.y, r: (sizes.dia ?? 0) / 2 || Math.max(1e-3, Math.hypot(p.x - a.x, p.y - a.y)), sides: sidesUsed, turn: sidesUsed % 2 ? 90 : 180 / sidesUsed }
    const k = centred ? 2 : 1
    const dx = p.x - a.x, dy = p.y - a.y
    const w = sizes.w ?? Math.max(1e-3, Math.abs(dx) * k), h = sizes.h ?? Math.max(1e-3, Math.abs(dy) * k)
    return centred ? { kind: 'rect', x: a.x, y: a.y, w, h } : { kind: 'rect', x: a.x + (dx < 0 ? -w : w) / 2, y: a.y + (dy < 0 ? -h : h) / 2, w, h }
  }
  const reshape = (ctrl: boolean) => {
    if (!start || !md().session?.live) return
    const curve = shapeNow(start.centred !== ctrl)
    change((f) => (f.kind === 'sketch' ? { ...f, sketch: { ...f.sketch, curve } } : f), snap?.label)
  }
  function beginShape(p: Pt, centred: boolean) {
    start = { p, centred }
    begin(sketchOf(shapeNow(centred)))
    md().set({ hints: md().tool === 'rect' ? [['Click / Enter', 'done'], ['6 Tab 4', 'type sizes'], ['Ctrl', centred ? 'from a corner' : 'from the middle'], ['Esc', 'cancel']] : [['Click / Enter', 'done'], ['0–9', 'type the width'], ['↑ ↓', `sides (${sidesUsed})`], ['Esc', 'cancel']] })
  }
  function beginEnds(a: Pt, b: Pt) {
    ends = [a, b]
    path = []
    typed = ''
    lock = null
    start = { p: a, centred: false }
    begin(sketchOf(shapeNow(false)))
    md().set({ hints: [['Click / Enter', 'done'], ['0–9', md().tool === 'arc' ? 'type how high' : 'type the width'], ['↑ ↓', `flat sections (${flatsUsed})`], ['Esc', 'cancel']] })
  }
  function endShape() {
    const f = md().session?.feature
    const small = f?.kind === 'sketch' && ((f.sketch.curve.kind === 'rect' && (f.sketch.curve.w < 0.02 || f.sketch.curve.h < 0.02)) || (f.sketch.curve.kind === 'poly' && f.sketch.curve.r < 0.02) || (f.sketch.curve.kind === 'slot' && f.sketch.curve.w < 0.02))
    const wasGuide = guides
    const ok = !small && confirm()
    start = null
    ends = null
    sizes = {}
    lock = null
    held = null
    if (!ok) return cancel()
    guides = false
    pickDrawing(wasGuide)
  }
  /** Turn to a face and stay on it: everything drawn until Finish goes there. */
  function enterSketch(id: string) {
    leaveTool()
    closeCard()
    drew = null
    md().set({ sketch: id, sel: noSel(), body: null, filter: 'auto' })
    pickTool('rect')
  }
  /** Back to the shape, with what was drawn last ready to pull. */
  function finishSketch() {
    if (path.length > 1 && ['line', 'curve'].includes(md().tool)) endLine(false)
    if (drawing()) stopDrawing()
    guides = false
    trimming = null
    const left = nothing()
    closeCard()
    md().set({ sketch: null, tool: 'select', shelfTool: 'select', hints: [], status: '' })
    if (left && drew) pickDrawing(false, drew)
    drew = null
  }
  /** After drawing: the new area is picked, ready to pull. While you're drawing on a face, the tool stays in hand. */
  function pickDrawing(guide: boolean, key = md().session?.feature.key) {
    const m = currentMesh()
    if (!m || !key || !m.sketches?.some((x) => x.id === key && !x.used)) return
    if (md().sketch) {
      if (!guide) drew = key
      return md().set({ sel: noSel(), body: null, hints: [], status: '' })
    }
    pickDrawn([key])
    md().set({ tool: 'select', shelfTool: 'select', hints: [] })
  }

  function addPoint(m: Mesh, p: Pt) {
    const first = path[0], last = path[path.length - 1]
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1e-4) return TWO_ENDS.includes(md().tool) ? undefined : endLine(false)
    if (TWO_ENDS.includes(md().tool)) {
      if (last) beginEnds(last, p)
      else path = [p]
      return
    }
    if (md().tool === 'slice') {
      if (!last) {
        path = [p]
        return
      }
      return endSlice(last, p)
    }
    if (path.length > 2 && Math.hypot(p.x - first.x, p.y - first.y) < 1e-4) return endLine(true)
    path = [...path, p]
    typed = ''
    lock = null
    // a line from one edge of a face to another is finished: it divides the face
    if (md().tool === 'line' && path.length > 1 && plane?.on && onRim(m, path[0]) && onRim(m, p)) return endLine(false)
  }
  const onRim = (m: Mesh, p: Pt, pl = plane) => {
    const face = m.faces.find((f) => f.id === pl?.on?.id)
    if (!face || !pl) return false
    const at = to3(pl.frame, p)
    const ps = faceVerts(m, face)
    return ps.some((a, i) => Math.abs(vdist(a, at) + vdist(at, ps[(i + 1) % ps.length]) - vdist(a, ps[(i + 1) % ps.length])) < 1e-5)
  }
  function endLine(closed: boolean) {
    const pts = path
    path = []
    typed = ''
    lock = null
    held = null
    md().set({ hints: [] })
    if (pts.length < 2 || TWO_ENDS.includes(md().tool)) return
    const wasGuide = guides
    if (make(sketchOf(md().tool === 'curve' ? { kind: 'curve', pts, closed, sides: perSpan } : { kind: 'path', pts, closed }))) {
      guides = false
      pickDrawing(wasGuide)
    }
  }
  function endSlice(a: Pt, b: Pt) {
    const f = plane!.frame
    const A = to3(f, a), B = to3(f, b)
    path = []
    lock = null
    held = null
    const n = vnorm(vcross(vsub(B, A), f.n))
    const m = currentMesh()
    const id = m && plane!.on ? m.faces.find((x) => x.id === plane!.on!.id) : null
    if (make({ kind: 'slice', o: A, n, keep: keepUsed, open: false, body: id ? bodyId(id) : null })) md().set({ tool: 'select', shelfTool: 'select', hints: [] })
  }
  /** The next point of a line when a length has been typed. */
  const typedPoint = (): Pt | null => {
    const v = parseInches(typed)
    const a = path[path.length - 1]
    if (v === null || !a || !snap) return null
    const d = { x: snap.p.x - a.x, y: snap.p.y - a.y }
    const l = Math.hypot(d.x, d.y)
    return l < 1e-9 ? { x: a.x + v, y: a.y } : { x: a.x + (d.x / l) * v, y: a.y + (d.y / l) * v }
  }

  function drawKey(e: React.KeyboardEvent, ctx: ViewCtx, m: Mesh): boolean {
    const k = e.code
    const t = md().tool as DrawKind
    if (k === 'Escape') {
      if (drawing()) stopDrawing()
      else {
        guides = false
        held = null
        md().set({ tool: 'select', shelfTool: 'select', hints: [], status: '' })
      }
      return true
    }
    if (/^Arrow/.test(k) && (drawing() || held)) {
      if (t === 'circle' && start && (k === 'ArrowUp' || k === 'ArrowDown')) {
        sidesUsed = Math.max(3, Math.min(64, sidesUsed + (k === 'ArrowUp' ? 1 : -1)))
        reshape(false)
        return true
      }
      if (ends && (k === 'ArrowUp' || k === 'ArrowDown')) {
        flatsUsed = Math.max(1, Math.min(32, flatsUsed + (k === 'ArrowUp' ? 1 : -1)))
        reshape(false)
        return true
      }
      const to = k === 'ArrowLeft' || k === 'ArrowRight' ? 'u' : 'v'
      lock = lock === to ? null : to
      aim(ctx, m, false)
      return true
    }
    const digit = /^(Digit|Numpad)[0-9]$/.test(k) || ((k === 'Period' || k === 'NumpadDecimal') && drawing())
    if (POINTWISE.includes(t) && !start) {
      if (!path.length || e.ctrlKey || e.metaKey) return false
      if (k === 'Enter' || k === 'NumpadEnter') {
        const p = typedPoint()
        if (p) addPoint(m, p)
        else endLine(false)
        return true
      }
      if (digit) typed += k.startsWith('Digit') || /^Numpad[0-9]$/.test(k) ? k.slice(-1) : '.'
      else if (k === 'Slash' || k === 'NumpadDivide') typed += '/'
      else if (k === 'Space' && typed) typed += ' '
      else if (k === 'Backspace') {
        if (typed) typed = typed.slice(0, -1)
        else path = path.slice(0, -1)
      } else return false
      return true
    }
    // sizes typed before the first click: put it in the middle of the face or floor
    if (digit && !start && !e.shiftKey && !e.ctrlKey) {
      plane = planeAt(ctx, m)
      snap = { p: { x: 1, y: 1 } }
      beginShape({ x: 0, y: 0 }, true)
    }
    if (!start) return false
    if (k === 'Enter' || k === 'NumpadEnter' || k === 'Tab' || digit || ['Slash', 'Backspace', 'Space', 'KeyM', 'KeyC', 'NumpadDivide'].includes(k)) {
      const s0 = md().session
      if ((k === 'Enter' || k === 'NumpadEnter') && !s0?.typed?.text) return endShape(), true
      if (k === 'Enter' || k === 'NumpadEnter') {
        // take what's typed, then finish
        typeKey({ code: 'Tab', key: 'Tab', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false })
        noteSizes()
        endShape()
        return true
      }
      if (typeKey(e)) {
        noteSizes()
        return true
      }
    }
    return false
  }
  /** Sizes that were typed stay put while the pointer moves. */
  function noteSizes() {
    const s = md().session
    if (s?.feature.kind !== 'sketch' || !start) return
    const c = s.feature.sketch.curve
    const now = shapeNow(start.centred)
    if (c.kind === 'rect' && now.kind === 'rect') {
      if (Math.abs(c.w - now.w) > 1e-9) sizes.w = c.w
      if (Math.abs(c.h - now.h) > 1e-9) sizes.h = c.h
    } else if (c.kind === 'poly' && now.kind === 'poly') {
      if (Math.abs(c.r - now.r) > 1e-9) sizes.dia = c.r * 2
      sidesUsed = c.sides
    } else if (c.kind === 'arc' && now.kind === 'arc') {
      if (Math.abs(Math.abs(c.bulge) - Math.abs(now.bulge)) > 1e-9) sizes.bulge = c.bulge
      flatsUsed = c.sides
    } else if (c.kind === 'slot' && now.kind === 'slot') {
      if (Math.abs(c.w - now.w) > 1e-9) sizes.w = c.w
      flatsUsed = c.sides
    }
    reshape(false)
  }

  // ---- measuring ----------------------------------------------------------------

  type Mark = { p: V3; label: string; face?: number; edge?: string }
  function markAt(ctx: ViewCtx, m: Mesh): Mark | null {
    const v = base.pickVert(ctx, m, q, 10)
    if (v !== null) return { p: m.verts[v], label: 'corner' }
    const e = base.pickEdge(ctx, m, q, 8)
    if (e) {
      const [a, b] = edgeEnds(e.key)
      const t = Math.abs(e.t - 0.5) < 0.08 ? 0.5 : e.t
      return { p: vlerp(m.verts[a], m.verts[b], t), label: t === 0.5 ? 'midpoint' : 'on edge', edge: e.key }
    }
    const f = base.pickFace(ctx, q)
    const h = ctx.hit(q)
    return f !== null && h ? { p: h.xyz, label: faceLabel(m.faces[f]), face: f } : null
  }
  /** What two marks measure, in words. */
  function measured(m: Mesh, a: Mark, b: Mark): string {
    if (a.face !== undefined && b.face !== undefined && a.face !== b.face && m.faces[a.face] && m.faces[b.face]) {
      const n1 = newell(faceVerts(m, m.faces[a.face])), n2 = newell(faceVerts(m, m.faces[b.face]))
      const c = Math.max(-1, Math.min(1, vdot(n1, n2)))
      if (Math.abs(c) > 1 - 1e-6) return `${fmt(Math.abs(vdot(vsub(faceCentre(m, m.faces[b.face]), faceCentre(m, m.faces[a.face])), n1)))} apart`
      return `${Math.round((180 - (Math.acos(c) * 180) / Math.PI) * 10) / 10}° between the glass`
    }
    const d = vsub(b.p, a.p)
    return `${fmt(vdist(a.p, b.p))}  (across ${fmt(Math.abs(d[0]))}, up ${fmt(Math.abs(d[1]))}, deep ${fmt(Math.abs(d[2]))})`
  }

  // ---- commands -------------------------------------------------------------------

  const pickTool = (t: EditTool) => {
    if (drawing()) stopDrawing()
    if (lead) drop()
    marks = []
    firstPart = null
    held = null
    plane = null
    const on = facesChosen()
    began = DRAWS.includes(t) && on.length === 1 && md().body === null ? { q, face: on[0] } : null
    closeCard()
    md().set({ tool: t, shelfTool: t, status: '', popup: null })
  }
  const setFilter = (f: Filter) => {
    const s = md()
    const next = s.filter === f ? 'auto' : f
    const m = working()
    if (m && next !== 'auto') {
      const mode: SelectMode = next === 'body' ? 'face' : next
      if (next === 'body') {
        const on = m.faces.find((x) => s.sel.faces.includes(x.id))
        s.set({ filter: next })
        if (on) selectBody(bodyId(on))
        return
      }
      const vs = new Set(s.sel.verts)
      s.set({ filter: next, selectMode: mode, sel: selFrom(m, mode, mode === 'vert' ? { verts: s.sel.verts } : mode === 'edge' ? { edges: [...edges(m).keys()].filter((k) => edgeEnds(k).every((v) => vs.has(v))) } : { faces: m.faces.filter((x) => x.loop.every((v) => vs.has(v))).map((x) => x.id) }) })
    } else s.set({ filter: next })
  }

  function exec(id: string): boolean {
    // going on to something else keeps the line drawn so far
    if (path.length > 1 && ['line', 'curve'].includes(md().tool) && !['undo', 'redo', 'fit', 'frame', 'front', 'side', 'top', 'ortho', 'xray', 'views'].includes(id)) endLine(false)
    const m = currentMesh()
    const ctx = ctxNow
    if (!m || !ctx) return false
    if (md().sketch && LEAVES.includes(id) && !(id === 'rotate' && nothing())) finishSketch()
    const s = md()
    const move = (code: string): boolean => {
      closeCard()
      if (nothing()) {
        const ids = bodyIds(m)
        if (ids.length !== 1) return toast('Click a part first (double-click for the whole of it).'), true
        selectBody(ids[0])
      }
      if (md().regions.length || md().curves.length) return toast('To move a drawing, change its position on its card: click it, then Edit.'), true
      return base.start(code, ctx)
    }
    switch (id) {
      case 'sketch': {
        if (s.sketch) return finishSketch(), true
        const on = m.faces.filter((f) => facesChosen().includes(f.id) && !f.open)
        if (on.length === 1 && s.body === null) return enterSketch(on[0].id), true
        if (!m.faces.some((f) => !f.open)) return exec('rect')
        pickTool('sketch')
        return true
      }
      case 'sketch-done':
        finishSketch()
        return true
      case 'line': case 'rect': case 'circle': case 'slice': case 'measure': case 'arc': case 'curve': case 'slot': case 'trim':
        guides = false
        pickTool(id)
        return true
      case 'pull': {
        const t = chosen()
        if (t && (t.curve || t.regions.length || t.faces.length || t.edges?.length)) {
          if (startPull(ctx, t, false)) return true
        }
        if (s.selectMode === 'edge' && s.sel.edges.length && s.points) return base.start('KeyE', ctx)
        pickTool('pull')
        return true
      }
      case 'border':
        if (facesChosen().length && startWidth(ctx, 'border', false)) return true
        pickTool('inset')
        return true
      case 'bevel':
        if (s.sel.edges.length && startWidth(ctx, 'bevel', false)) return true
        pickTool('bevel')
        return true
      case 'move': return move('KeyG')
      case 'rotate':
        if (nothing()) return exec('rect')
        return move('KeyR')
      case 'scale': return move('KeyS')
      case 'combine': {
        const n = bodyIds(m).length
        if (n === 2 && s.body !== null) return combineParts('join', s.body), true
        if (n < 2) return combineParts('join'), true
        pickTool('combine')
        firstPart = s.body
        return true
      }
      case 'delete':
        if (!remove()) opById('delete').run()
        return true
      case 'filter-vert': case 'filter-edge': case 'filter-face': case 'filter-body':
        setFilter(id.slice(7) as Filter)
        return true
      case 'xray': s.set({ xray: !s.xray }); return true
      case 'hide': hideFaces(true); return true
      case 'hide-others': hideFaces(false); return true
      case 'reveal': revealAll(); return true
      case 'panel': s.set({ panelOpen: !s.panelOpen }); return true
      case 'shelf': s.set({ shelfOpen: !s.shelfOpen }); return true
      case 'design': return leaveTool(), s.set({ edit: false, popup: null }), true
      case 'add': s.set({ popup: { kind: 'add', x: q.x, y: q.y } }); return true
      case 'context': s.set({ popup: { kind: 'context', x: q.x, y: q.y } }); return true
      case 'views': s.set({ popup: { kind: 'pie-view', x: q.x, y: q.y } }); return true
      case 'shade': s.set({ popup: { kind: 'pie-shade', x: q.x, y: q.y } }); return true
      case 'snap': s.set({ popup: { kind: 'pie-snap', x: q.x, y: q.y } }); return true
      case 'search': s.set({ searchOpen: true }); return true
      case 'help': s.set({ helpOpen: true }); return true
      case 'repeat': repeatStep(); return true
      case 'prop': s.set({ prop: !s.prop }); return true
      case 'loopcut': s.set({ tool: 'loopcut' }); return true
      case 'knife': return base.start('KeyK', ctx)
      case 'duplicate': return base.start('KeyD', ctx, { shift: true })
      case 'bevel-verts': return base.start('KeyB', ctx, { ctrl: true, shift: true })
      case 'seam': {
        const on = s.sel.edges.length && s.sel.edges.every((k) => (m.seams ?? []).includes(k))
        opById(on ? 'unseam' : 'seam').run()
        return true
      }
      case 'frame': case 'fit': case 'front': case 'side': case 'top': case 'ortho': case 'undo': case 'redo': return false
    }
    if (id === 'door-swing') {
      const all = doorsOf(m), d = all.find((x) => x.h.id === s.hw || s.sel.faces.includes(x.face)) ?? (all.length === 1 ? all[0] : null)
      if (d) swingDoor(d.h.id)
      else toast(all.length ? 'Pick the lid or door first.' : 'Nothing opens yet. Click a piece of glass and press “Make it a lid” or “Make it a door”.')
      return true
    }
    if (id.startsWith('hw-')) return startHardware(ctx, m, id.slice(3) as HardwareKind), true
    const o = opById(id)
    if (!o) return false
    o.run()
    return true
  }
  /** F4: the last step's settings again on what's selected now. */
  function repeatStep() {
    const st = useStore.getState()
    const last = [...st.steps.slice(0, st.cursor)].reverse().find((x) => x.edit?.kind === 'feature' || x.kind === 'object')
    const m = currentMesh()
    if (!m || last?.edit?.kind !== 'feature') return repeatLast()
    const f = last.edit.feature
    const t = chosen()
    if (f.kind === 'edge' && t?.edges?.length) return void make({ ...f, edges: t.edges.map((k) => refEdge(m, k)) })
    if (f.kind === 'pull' && t && !t.curve && !t.edges?.length) return void make({ ...f, faces: t.faces.length ? m.faces.filter((x) => t.faces.includes(x.id)).map((x) => refFace(m, x)) : undefined, regions: t.regions.length ? t.regions : undefined })
    if (f.kind === 'border' && t?.faces.length) return void make({ ...f, faces: m.faces.filter((x) => t.faces.includes(x.id)).map((x) => refFace(m, x)) })
    if (f.kind === 'bevel' && bevelEdges()) {
      change((g) => ({ ...g, w: f.w, flats: f.flats }) as Feature)
      return void confirm()
    }
    if (f.kind === 'move' && md().body !== null) return void make({ ...f, body: md().body })
    toast(`Select something to repeat “${last.label}” on.`)
  }
  function leaveTool() {
    fitting = null
    trimming = null
    if (lead) drop()
    if (drawing()) stopDrawing()
    guides = false
    md().set({ session: null, preview: null, tool: 'select', shelfTool: 'select' })
  }

  // ---- picking ------------------------------------------------------------------------

  const hover = (ctx: ViewCtx, m: Mesh) => {
    hoverRegion = null
    hoverCurve = null
    hoverFace = base.pickFace(ctx, q)
    const t = md().tool
    if (!['select', 'pull'].includes(t) || !['auto', 'face'].includes(md().filter)) return
    const hit = ctx.hit(q)?.xyz ?? null
    if (md().filter === 'auto') hoverCurve = pickCurve(ctx, m, q, hit)
    if (hoverCurve && (t === 'pull' && isClosedCurve(hoverCurve.curve))) hoverCurve = null
    // corners of the shape itself win over a drawing near them
    if (hoverCurve && base.pickVert(ctx, m, q, 6) !== null) hoverCurve = null
    if (!hoverCurve) hoverRegion = pickRegion(ctx, m, q, hit)
    if (hoverRegion && t === 'select' && md().filter === 'auto' && base.pickVert(ctx, m, q, 7) !== null) hoverRegion = null
  }
  /** What a press with a shape tool works on. */
  const targetAt = (): Target | null => {
    const m = currentMesh()
    if (!m) return null
    if (hoverCurve && !hoverCurve.guide) return { faces: [], regions: [], curve: hoverCurve.id }
    if (hoverRegion) {
      const ref = refRegion(hoverRegion, m.sketches!)
      const s = md().regions
      return { faces: [], regions: s.some((r) => sameRegion(m, r, hoverRegion!)) ? s : [ref], curve: null }
    }
    if (md().tool === 'pull' && kindAt(ctxNow!, m, q) === 'edge') {
      const k = base.pickEdge(ctxNow!, m, q, 6)?.key
      if (k) return { faces: [], regions: [], curve: null, edges: md().selectMode === 'edge' && md().sel.edges.includes(k) ? md().sel.edges : [k] }
    }
    if (hoverFace === null || !m.faces[hoverFace]) return null
    const id = m.faces[hoverFace].id
    return { faces: facesChosen().includes(id) && md().body === null ? facesChosen() : [id], regions: [], curve: null }
  }
  const sameRegion = (m: Mesh, r: RegionRef, x: Region) => {
    const f = findRegion(m, r)
    return !('error' in f) && samePlane(f.frame, x.frame) && Math.hypot(f.at.x - x.at.x, f.at.y - x.at.y) < 1e-3 && Math.abs(f.area - x.area) < 1e-3
  }
  const take = (m: Mesh, t: Target) => {
    if (t.curve) md().set({ sel: noSel(), curves: [t.curve], regions: [], body: null })
    else if (t.regions.length) md().set({ sel: noSel(), regions: t.regions, curves: [], body: null })
    else if (t.edges?.length) md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: t.edges }), regions: [], curves: [], body: null })
    else md().set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: t.faces }) })
  }

  // ---- hardware --------------------------------------------------------------------

  const newHardware = (kind: HardwareKind, on: Pick<Hardware, 'at' | 'face' | 'p' | 't'>): Omit<Hardware, 'id'> => ({ kind, ...on, size: HARDWARE[kind].size, finish: finishUsed(), count: kind === 'hinge' ? 2 : 1, length: 6, ...(kind === 'foot' ? { all: true } : {}) })
  /** the metal of the last one put on */
  const finishUsed = () => currentMesh()?.hardware?.slice(-1)[0]?.finish ?? 'brass'
  /** The glass a piece on an edge or corner belongs to: the face pointed at if it's one of them. */
  const holder = (ctx: ViewCtx, m: Mesh, faces: number[]): MeshFace | null => {
    const glass = faces.filter((i) => !m.faces[i].open)
    // a latch goes on the side, not the lid
    const level = (x: number) => Math.abs(newell(faceVerts(m, m.faces[x]))[1])
    if (['clasp', 'lock'].includes(md().hwKind) && glass.length > 1 && Math.abs(level(glass[0]) - level(glass[1])) > 0.05) return m.faces[level(glass[0]) < level(glass[1]) ? glass[0] : glass[1]]
    const i = glass.find((x) => x === base.pickFace(ctx, q)) ?? glass.find((x) => ctx.faces[x]?.facing) ?? glass[0]
    return i === undefined ? null : m.faces[i]
  }
  // ---- the whole shape's size ---------------------------------------------------

  /** The size arrow under the pointer. */
  const endAt = () => ends3.find((e) => Math.hypot(q.x - e.at.x, q.y - e.at.y) < 11)
  function startSize(ctx: ViewCtx, e: (typeof ends3)[number]) {
    const m = currentMesh()!
    const b = meshBounds(m)
    const a = [...b.centre] as V3, z = [...b.centre] as V3
    a[e.axis] = b.min[e.axis]
    z[e.axis] = b.max[e.axis]
    const A = ctx.toScreen(a), Z = ctx.toScreen(z), was = b.max[e.axis] - b.min[e.axis]
    // how far on screen an inch that way is
    sizing = { axis: e.axis, end: e.end, q0: q, base: m, was, now: was, px: { x: ((Z.x - A.x) / was) * e.end, y: ((Z.y - A.y) / was) * e.end }, every: false }
    md().set({ hints: [['Drag', 'change the size'], ['Shift', 'all sizes together'], ['Ctrl', 'finer'], ['Esc', 'cancel']], sel: noSel(), body: null })
  }
  function followSize(shift: boolean, ctrl: boolean) {
    if (!sizing) return
    const { px, q0, was } = sizing
    const d = ((q.x - q0.x) * px.x + (q.y - q0.y) * px.y) / (px.x ** 2 + px.y ** 2)
    const step = ctrl ? 1 / 16 : 1 / 4
    const now = Math.abs(d) < step / 2 ? was : Math.max(0.25, Math.round((was + d) / step) * step)
    if (now === sizing.now && shift === sizing.every) return
    sizing.now = now
    sizing.every = shift
    md().set({ preview: now === was ? null : resized(sizing.base, sizing.axis, now, sizing.end, shift) })
  }
  function endSize(keep: boolean) {
    const s = sizing
    sizing = null
    md().set({ preview: null, hints: [], status: '' })
    if (s && keep && s.now !== s.was) resizeWhole(s.axis, s.now, s.end, s.every)
  }
  /** Width, height and depth beside the shape, with an arrow at each end to drag. */
  function drawSizes(g: CanvasRenderingContext2D, ctx: ViewCtx, m: Mesh) {
    ends3 = []
    sizePills = []
    const b = meshBounds(m), dpr = ctx.dpr
    const mid = ctx.toScreen(b.centre)
    for (const axis of [0, 1, 2]) {
      const [j, k] = [0, 1, 2].filter((i) => i !== axis)
      if (b.max[axis] - b.min[axis] < 1e-6) continue
      // of the four edges of its box that run this way, the one furthest down (or to the right, for the height)
      const all = [0, 1, 2, 3].map((c) => {
        const at = (v: number) => { const p: V3 = [0, 0, 0]; p[axis] = v; p[j] = c & 1 ? b.max[j] : b.min[j]; p[k] = c & 2 ? b.max[k] : b.min[k]; return ctx.toScreen(p) }
        return [at(b.min[axis]), at(b.max[axis])] as const
      })
      const score = ([p, r]: (typeof all)[number]) => (axis === 1 ? p.x + r.x + (p.y + r.y) * 0.01 : p.y + r.y)
      const [p, r] = all.reduce((x, y) => (score(y) > score(x) + 1e-6 ? y : x))
      const L = Math.hypot(r.x - p.x, r.y - p.y)
      // end-on from here: there's nothing to drag along
      if (L < 34) continue
      const d = { x: (r.x - p.x) / L, y: (r.y - p.y) / L }
      let n = { x: -d.y, y: d.x }
      if ((p.x + r.x) / 2 * n.x + (p.y + r.y) / 2 * n.y < mid.x * n.x + mid.y * n.y) n = { x: -n.x, y: -n.y }
      const out = 24, A = { x: p.x + n.x * out, y: p.y + n.y * out }, Z = { x: r.x + n.x * out, y: r.y + n.y * out }
      const busy = sizing?.axis === axis
      const line = (a: Pt, z: Pt, col: string, w: number) => {
        g.strokeStyle = col
        g.lineWidth = w * dpr
        g.beginPath()
        g.moveTo(a.x * dpr, a.y * dpr)
        g.lineTo(z.x * dpr, z.y * dpr)
        g.stroke()
      }
      for (const [c, e] of [[p, A], [r, Z]] as const) line({ x: c.x + n.x * 6, y: c.y + n.y * 6 }, e, 'rgba(60,90,130,0.35)', 1)
      line(A, Z, busy ? LINE : 'rgba(31,111,208,0.55)', busy ? 2 : 1.3)
      for (const end of [-1, 1] as const) {
        // the bottom stays on the floor
        if (axis === 1 && end < 0) continue
        const at = end < 0 ? A : Z, u = { x: d.x * end, y: d.y * end }
        const e = { axis, end, at: { x: at.x + u.x * 2, y: at.y + u.y * 2 }, dir: u }
        ends3.push(e)
        const hot = (busy && sizing!.end === end) || (!sizing && Math.hypot(q.x - e.at.x, q.y - e.at.y) < 11)
        const s = hot ? 10 : 8
        g.beginPath()
        g.moveTo((at.x + u.x * s) * dpr, (at.y + u.y * s) * dpr)
        g.lineTo((at.x - u.x * 3 - u.y * s * 0.75) * dpr, (at.y - u.y * 3 + u.x * s * 0.75) * dpr)
        g.lineTo((at.x - u.x * 3 + u.y * s * 0.75) * dpr, (at.y - u.y * 3 - u.x * s * 0.75) * dpr)
        g.closePath()
        g.lineWidth = 3 * dpr
        g.strokeStyle = '#fff'
        g.stroke()
        g.fillStyle = hot ? '#3d9bff' : LINE
        g.fill()
      }
      const x = (A.x + Z.x) / 2, y = (A.y + Z.y) / 2, text = fmt(b.max[axis] - b.min[axis])
      tag(g, text, x * dpr, y * dpr, dpr)
      sizePills.push({ axis, x, y, w: g.measureText(text).width / dpr + 14 })
    }
  }

  /** Where the piece being placed would go. */
  function aimHardware(ctx: ViewCtx, m: Mesh) {
    fitting = null
    const kind = md().hwKind, where = HARDWARE[kind].where
    if (where.includes('corner')) {
      const v = base.pickVert(ctx, m, q, where.length > 1 ? 14 : 40)
      const f = v === null ? null : holder(ctx, m, m.faces.flatMap((x, i) => (x.loop.includes(v) ? [i] : [])))
      if (f) return void (fitting = { item: newHardware(kind, onCorner(m, f, v!)), mark: [m.verts[v!]] })
    }
    if (where.includes('edge')) {
      const e = base.pickEdge(ctx, m, q, 26)
      const f = e && holder(ctx, m, edges(m).get(e.key)!.faces)
      if (!e || !f) return
      const t = Math.abs(e.t - 0.5) < 0.1 ? 0.5 : Math.round(e.t * 20) / 20
      fitting = { item: newHardware(kind, onEdge(m, f, e.key, t)), mark: edgeEnds(e.key).map((v) => m.verts[v]) }
    } else if (where.includes('face')) {
      const i = base.pickFace(ctx, q)
      if (i === null || !m.faces[i] || m.faces[i].open) return
      if (kind === 'door') return void (fitting = { item: newDoor(m, m.faces[i], finishUsed()), mark: faceVerts(m, m.faces[i]) })
      plane = facePlane(m, i)
      const s = snapTo(ctx, m, plane.frame, q, {})
      if (s) fitting = { item: newHardware(kind, onFace(m, m.faces[i], to3(plane.frame, s.p))), mark: faceVerts(m, m.faces[i]) }
    }
  }
  function putHardware(items: Omit<Hardware, 'id'>[]) {
    const keys = items.flatMap((item) => (make({ kind: 'hardware', item }) ? [md().session!.feature.key] : []))
    fitting = null
    md().set({ tool: 'select', shelfTool: 'select', hints: [], status: '', session: null })
    if (keys.length) pickHardware(keys[keys.length - 1])
    if (keys.length && items[0].kind === 'door') swingDoor(keys[0])
  }
  /** Put it on the edges, corners or face selected, or wait for a click. */
  function startHardware(ctx: ViewCtx, m: Mesh, kind: HardwareKind) {
    const s = md(), where = HARDWARE[kind].where
    md().set({ hwKind: kind })
    if (kind === 'door') {
      if (makeDoor(finishUsed())) return
      pickTool('hardware')
      return md().set({ hints: [['Click', 'the piece of glass that opens'], ['Esc', 'stop']] })
    }
    const on = (f: MeshFace | null, get: (f: MeshFace) => Pick<Hardware, 'at' | 'face' | 'p' | 't'>) => (f ? [newHardware(kind, get(f))] : [])
    let items: Omit<Hardware, 'id'>[] = []
    if (s.selectMode === 'edge' && where.includes('edge')) items = s.sel.edges.flatMap((k) => on(holder(ctx, m, edges(m).get(k)?.faces ?? []), (f) => onEdge(m, f, k, 0.5)))
    else if (s.selectMode === 'vert' && where.includes('corner')) items = s.sel.verts.flatMap((v) => on(holder(ctx, m, m.faces.flatMap((x, i) => (x.loop.includes(v) ? [i] : []))), (f) => onCorner(m, f, v)))
    else if (where.includes('face') && s.body === null) items = m.faces.filter((f) => facesChosen().includes(f.id) && !f.open).map((f) => newHardware(kind, { ...onFace(m, f, [0, 0, 0]), p: { x: 0, y: 0 } }))
    if (items.length > 1) items = items.map((x) => ({ ...x, all: undefined }))
    if (items.length && !s.sketch) return putHardware(items)
    pickTool('hardware')
    md().set({ hints: [['Click', where.map((x) => (x === 'edge' ? 'an edge' : x === 'corner' ? 'a corner' : 'a face')).join(' or ')], ['Esc', 'stop']] })
  }
  /** The piece of hardware under the pointer. */
  const hardwareAt = (ctx: ViewCtx, m: Mesh): Hardware | null => {
    let best: Hardware | null = null
    let bd = 16
    for (const h of m.hardware ?? []) for (const p of hardwareMiddles(m, h)) {
      const s = ctx.toScreen(p)
      const d = Math.hypot(s.x - q.x, s.y - q.y)
      const hit = ctx.hit(s)
      // not through the glass in front of it
      if (d < bd && (!hit || ctx.cam.depth(p).z > ctx.cam.depth(hit.xyz).z - 0.1)) (bd = d), (best = h)
    }
    return best
  }

  /** The part of a drawing that trimming would take from under the pointer. */
  const aimTrim = (ctx: ViewCtx, m: Mesh) => {
    trimming = null
    const sk = pickCurve(ctx, m, q, md().sketch ? null : (ctx.hit(q)?.xyz ?? null), 12)
    const at = sk && onPlane(ctx, sk.frame, q)
    if (sk && at) trimming = { sketch: sk, at, gone: trimAt(m, sk, at).gone }
  }

  const tool: ViewTool = {
    cursor: () => {
      const t = md().tool
      if (lead) return 'ns-resize'
      const e3 = sizing ? ends3.find((x) => x.axis === sizing!.axis) : endAt()
      if (e3) return Math.abs(e3.dir.x) > 2 * Math.abs(e3.dir.y) ? 'ew-resize' : Math.abs(e3.dir.y) > 2 * Math.abs(e3.dir.x) ? 'ns-resize' : e3.dir.x * e3.dir.y > 0 ? 'nwse-resize' : 'nesw-resize'
      if (DRAWS.includes(t) || t === 'measure') return 'crosshair'
      if (t === 'sketch' || t === 'trim' || t === 'hardware') return 'pointer'
      if (arrow && segDist(q, arrow.a, arrow.b) < 9) return 'ns-resize'
      if (PRESS.includes(t) || t === 'combine') return 'pointer'
      return base.cursor?.() ?? 'default'
    },
    focusFace: () => {
      const m = working()
      const id = md().sketch ?? (plane?.on?.id && DRAWS.includes(md().tool) ? plane.on.id : facesChosen()[0])
      const i = m && id ? m.faces.findIndex((f) => f.id === id) : -1
      return i >= 0 ? i : null
    },
    focusPlane: () => {
      const m = currentMesh()
      if (DRAWS.includes(md().tool) && plane) return plane.frame
      const r = md().regions[0]
      const x = m && r ? findRegion(m, r) : null
      if (x && !('error' in x)) return x.frame
      const s = m?.sketches?.find((y) => y.id === md().curves[0])
      return s?.frame ?? null
    },
    focus: () => base.focus?.() ?? null,
    wheel: (e, ctx) => base.wheel?.(e, ctx) ?? false,
    click: (p, ctx) => {
      if (p.button === 2) {
        if (drawing()) return endLine(false), true
        const m = working()
        // right-click on something not selected picks it first
        if (m && nothing()) {
          hover(ctx, m)
          const t = md().tool === 'select' ? targetAt() : null
          if (t) take(m, t)
        }
        md().set({ popup: { kind: 'context', x: p.q.x, y: p.q.y } })
        return true
      }
      return base.click?.(p, ctx) ?? false
    },
    down: (p, ctx) => {
      q = p.q
      ctxNow = ctx
      const m = working()
      if (!m) return false
      const t = md().tool
      if (lead) {
        if (p.button === 2) drop()
        else if (p.button === 0) {
          const again = lastClick && performance.now() - lastClick.t < 380 && Math.hypot(q.x - lastClick.q.x, q.y - lastClick.q.y) < 6 && !lead.moved
          // double-click: the same distance as last time
          if (again && lead.kind === 'pull') {
            const d = md().lastPull
            if (d === null) return drop(), toast('Double-click repeats the last distance, once you’ve pulled something.'), true
            queued = null
            change((f) => ({ ...f, d, extent: { to: 'distance' } }) as Feature)
          }
          finish()
        } else return false
        return true
      }
      if (base.busy()) return base.down?.(p, ctx) ?? false
      if (sizing) return endSize(false), true
      if (p.button === 0 && !p.alt) {
        const e = endAt()
        if (e) return closeCard(), startSize(ctx, e), true
        const s = sizePills.find((x) => Math.abs(q.x - x.x) < x.w / 2 && Math.abs(q.y - x.y) < 10)
        if (s) {
          press = { q, what: 'pill', run: () => md().set({ popup: { kind: 'size', x: s.x, y: s.y, axis: s.axis } }) }
          return true
        }
      }
      if (p.button === 2 && start) return stopDrawing(), true
      if (p.button !== 0 || p.alt) return p.button === 2 && p.shift ? (base.down?.(p, ctx) ?? false) : false
      // a length on the selection: type a new one
      if (t === 'select' || t === 'pull') {
        const pill = base.pills().find((x) => Math.abs(q.x - x.x) < x.w / 2 && Math.abs(q.y - x.y) < x.h / 2)
        if (pill && !md().session?.live) {
          press = { q, what: 'pill', run: () => md().set({ popup: { kind: 'length', x: pill.x, y: pill.y, edge: pill.edge } }) }
          return true
        }
      }
      if (t === 'hardware') {
        aimHardware(ctx, m)
        if (fitting) putHardware([(fitting as NonNullable<typeof fitting>).item])
        else toast(`Click ${HARDWARE[md().hwKind].where.map((x) => (x === 'edge' ? 'an edge' : x === 'corner' ? 'a corner' : 'a face')).join(' or ')} with glass.`)
        return true
      }
      if (t === 'sketch') {
        const f = base.pickFace(ctx, q)
        if (f === null || !m.faces[f] || m.faces[f].open) return toast('Click a face with glass to draw on it. To draw on the floor, choose a drawing tool instead.'), true
        enterSketch(m.faces[f].id)
        return true
      }
      if (t === 'trim') {
        aimTrim(ctx, m)
        if (!trimming) return toast('Click a line you’ve drawn.'), true
        const hit = trimming as NonNullable<typeof trimming>
        trimming = null
        if (make({ kind: 'trim', sketch: hit.sketch.id, at: hit.at })) {
          if (md().sketch) drew = md().session!.feature.key
          md().set({ session: null, sel: noSel(), body: null })
        }
        return true
      }
      if (DRAWS.includes(t)) {
        aim(ctx, m, false)
        if (!snap || !plane) return toast('That plane is edge-on from here: turn the view a little.'), true
        if (POINTWISE.includes(t) && !start) {
          if (!path.length) closeCard()
          const dbl = lastClick && performance.now() - lastClick.t < 350 && Math.hypot(q.x - lastClick.q.x, q.y - lastClick.q.y) < 5
          lastClick = { t: performance.now(), q }
          if (dbl && path.length && !TWO_ENDS.includes(t)) endLine(false)
          else addPoint(m, typedPoint() ?? snap.p)
          press = path.length === 1 ? { q, what: 'empty' } : null
          if (path.length) md().set({ hints: TWO_ENDS.includes(t) ? [['Click', 'the other end'], ['0–9 Enter', 'type a length'], ['← → ↑ ↓', 'keep straight'], ['Esc', 'cancel']] : t === 'slice' ? [['Click', 'where the cut goes to'], ['← → ↑ ↓', 'keep straight'], ['Esc', 'cancel']] : [['Click', 'next point'], ['0–9 Enter', 'type a length'], ['← → ↑ ↓', 'keep straight'], ['First point', 'close it'], ['Enter', 'stop here'], ['Backspace', 'back a point']] })
        } else if (!start) {
          closeCard()
          beginShape(snap.p, snap.label === 'centre' && t === 'rect')
          press = { q, what: 'empty' }
        } else endShape()
        return true
      }
      if (t === 'measure') {
        const k = markAt(ctx, m)
        if (k) marks = marks.length === 2 ? [k] : [...marks, k]
        else marks = []
        md().set({ status: marks.length === 2 ? measured(m, marks[0], marks[1]) : '' })
        return true
      }
      if (t === 'combine') {
        const f = base.pickFace(ctx, q)
        if (f === null) return true
        const id = bodyId(m.faces[f])
        if (firstPart === null || firstPart === id) {
          firstPart = id
          selectBody(id)
        } else {
          combineParts('join', firstPart, id)
          firstPart = null
          md().set({ tool: 'select', shelfTool: 'select' })
        }
        return true
      }
      if (t === 'select' && !md().sketch) {
        const h = hardwareAt(ctx, m)
        if (h) return pickHardware(h.id), true
        if (md().hw) md().set({ hw: null })
      }
      if (md().session && !md().session!.live) closeCard()
      hover(ctx, m)
      if (arrow && segDist(q, arrow.a, arrow.b) < 9 && chosen()) {
        press = { q, what: 'arrow', target: chosen()! }
        return true
      }
      if (PRESS.includes(t)) {
        const target = t === 'pull' ? targetAt() : null
        if (t === 'pull' && target) {
          take(m, target)
          press = { q, what: 'target', target }
          return true
        }
        if (t !== 'pull') {
          if (t === 'bevel') {
            const e = base.pickEdge(ctx, m, q, 12)
            const s = md(), had = s.selectMode === 'edge' ? s.sel.edges : []
            if (e) {
              const on = had.includes(e.key)
              if (p.shift) s.set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: on ? had.filter((k) => k !== e.key) : [...had, e.key] }) })
              else if (!on) s.set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: [e.key] }) })
            } else {
              // a face: every edge round it
              const f = base.pickFace(ctx, q)
              if (f === null || m.faces[f].open) return false
              if (s.selectMode !== 'face' || !s.sel.faces.includes(m.faces[f].id)) s.set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: p.shift && s.selectMode === 'face' ? [...s.sel.faces, m.faces[f].id] : [m.faces[f].id] }) })
            }
          } else {
            const f = targetAt()?.faces
            if (!f?.length) return false
            take(m, { faces: f, regions: [], curve: null })
          }
          press = { q, what: 'target' }
          return true
        }
        press = { q, what: 'empty' }
        return md().nav === 'mouse' && p.e.pointerType !== 'touch'
      }
      if (hoverRegion || hoverCurve) {
        press = { q, what: 'target', target: targetAt() ?? undefined }
        return true
      }
      // on a trackpad or a touch screen, dragging from empty space turns the view
      if (t === 'select' && hoverFace === null && !p.ctrl && !p.shift && (md().nav === 'trackpad' || p.e.pointerType === 'touch') && kindAt(ctx, m, q) === 'face') return false
      // pick whatever is nearest: the point tools work on that kind
      if (t !== 'cursor') {
        const s = md()
        const onSel = s.selectMode === 'face' && hoverFace !== null && !!m.faces[hoverFace] && s.sel.faces.includes(m.faces[hoverFace].id)
        const kind = kindAt(ctx, m, q)
        const dragging = ['move', 'rotate', 'scale', 'extrude'].includes(t)
        if (s.filter === 'body' && hoverFace !== null && !(dragging && onSel)) selectBody(bodyId(m.faces[hoverFace]))
        else if (kind && kind !== s.selectMode && !(dragging && onSel) && !(p.shift && s.sel.verts.length)) s.set({ selectMode: kind, sel: noSel() })
        if (s.regions.length || s.curves.length) s.set({ regions: [], curves: [] })
      }
      press = { q, what: 'empty' }
      return base.down?.(p, ctx) ?? false
    },
    move: (p, ctx, dragging) => {
      q = p.q
      ctxNow = ctx
      const m = working()
      if (!m) return false
      const t = md().tool
      if (lead) {
        if (Math.hypot(q.x - lead.q0.x, q.y - lead.q0.y) > 3) lead.moved = true
        if (lead.moved) queued = { ctrl: p.ctrl, shift: p.shift }
        return true
      }
      if (base.busy()) return base.move?.(p, ctx, dragging) ?? false
      if (sizing) return followSize(p.shift, p.ctrl), true
      if (DRAWS.includes(t)) {
        // Shift holds the plane you're on
        if (!drawing()) held = p.shift ? (held ?? plane) : null
        aim(ctx, m, false)
        if (start) reshape(p.ctrl)
        md().set({ status: snap?.label ? `${snap.label}` : '' })
        return true
      }
      if (t === 'trim') {
        aimTrim(ctx, m)
        return true
      }
      if (t === 'hardware') {
        aimHardware(ctx, m)
        return !dragging
      }
      if (t === 'measure') {
        markHover = markAt(ctx, m)
        return !dragging
      }
      if (dragging && press?.what === 'pill') return true
      if (dragging && press && press.what !== 'empty') {
        if (Math.hypot(q.x - press.q.x, q.y - press.q.y) > 4) {
          const at = q
          q = press.q
          const { target, what } = press
          press = null
          if (t === 'pull' || what === 'arrow') target && startPull(ctx, target, true)
          else if (t === 'inset' || t === 'bevel') startWidth(ctx, t === 'inset' ? 'border' : 'bevel', true)
          q = at
          const L = lead as Lead | null
          if (L) {
            L.moved = true
            queued = { ctrl: p.ctrl, shift: p.shift }
          }
        }
        return true
      }
      if (!dragging) hover(ctx, m)
      const took = base.move?.(p, ctx, dragging) ?? false
      return dragging ? took : true
    },
    up: (p, ctx) => {
      q = p.q
      const m = working()
      if (lead) {
        if (lead.drag) {
          queued = { ctrl: p.ctrl, shift: p.shift }
          finish()
        }
        press = null
        return true
      }
      if (base.busy()) return base.up?.(p, ctx) ?? false
      if (sizing) return endSize(true), true
      const was = press
      press = null
      if (DRAWS.includes(md().tool)) {
        // drawn with a drag instead of two clicks
        if (was && m && Math.hypot(q.x - was.q.x, q.y - was.q.y) > 8) {
          aim(ctx, m, false)
          if (start) endShape()
          else if (path.length === 1 && snap) addPoint(m, snap.p)
        }
        return true
      }
      if (!was || !m) return true
      const twice = lastClick && performance.now() - lastClick.t < 380 && Math.hypot(q.x - lastClick.q.x, q.y - lastClick.q.y) < 6
      lastClick = { t: performance.now(), q }
      if (was.what === 'pill') return was.run!(), true
      if (was.what !== 'empty') {
        const t = md().tool
        if (was.what === 'arrow') return true
        if (t === 'pull' && was.target) startPull(ctx, was.target, false)
        else if (t === 'inset' || t === 'bevel') p.shift || startWidth(ctx, t === 'inset' ? 'border' : 'bevel', false)
        else if (was.target) {
          // select: Shift adds or takes away areas
          const T = was.target
          if (p.shift && T.regions.length) {
            const s = md()
            const on = s.regions.filter((r) => !sameRegion(m, r, hoverRegion!))
            md().set({ sel: noSel(), curves: [], regions: on.length < s.regions.length ? on : [...on, refRegion(hoverRegion!, m.sketches!)] })
          } else if (p.shift && T.curve) {
            const c = md().curves
            md().set({ sel: noSel(), regions: [], curves: c.includes(T.curve) ? c.filter((x) => x !== T.curve) : [...c, T.curve] })
          } else take(m, T.regions.length ? { ...T, regions: [refRegion(hoverRegion!, m.sketches!)] } : T)
        }
        return true
      }
      // double-click a face: the whole part
      if (twice && md().tool === 'select' && hoverFace !== null && m.faces[hoverFace] && !p.shift) {
        base.up?.(p, ctx)
        selectBody(bodyId(m.faces[hoverFace]))
        return true
      }
      if (md().filter === 'body' && Math.hypot(q.x - was.q.x, q.y - was.q.y) < 4) {
        base.up?.(p, ctx)
        selectBody(hoverFace !== null && m.faces[hoverFace] ? bodyId(m.faces[hoverFace]) : null)
        return true
      }
      return base.up?.(p, ctx) ?? false
    },
    key: (e, ctx) => {
      ctxNow = ctx
      const k = e.code
      const m = working()
      if (!m) return false
      if (k === 'KeyZ' && (e.ctrlKey || e.metaKey)) return !e.shiftKey && takeBack()
      if (k === 'ShiftLeft' || k === 'ShiftRight' || k === 'ControlLeft' || k === 'ControlRight') return false
      if (lead) {
        const s = md().session
        if (k === 'Escape') return drop(), true
        if ((k === 'Enter' || k === 'NumpadEnter') && !s?.typed?.text) return finish(), true
        if (k === 'Tab' && s?.feature.kind === 'pull') {
          flush()
          const now = s.feature.op === 'auto' ? (s.out?.op ?? 'join') : s.feature.op
          const order = ['join', 'cut', 'intersect', 'new'] as const
          change({ op: order[(order.indexOf(now) + (e.shiftKey ? 3 : 1)) % 4] } as Partial<Feature>)
          return true
        }
        if (k === 'Tab' && s?.feature.kind === 'edge') {
          flush()
          turnEdge(e.shiftKey)
          return true
        }
        if (s?.feature.kind === 'bevel' && (k === 'ArrowUp' || k === 'ArrowDown')) {
          flush()
          change({ flats: Math.max(1, Math.min(8, (s.feature.flats ?? 1) + (k === 'ArrowUp' ? 1 : -1))) } as Partial<Feature>)
          hints()
          return true
        }
        if (typeKey(e)) {
          queued = null
          if (!md().session?.live) lead = null
        }
        return true
      }
      if (sizing) return k === 'Escape' && endSize(false), true
      if (base.busy()) return base.key?.(e, ctx) ?? false
      if (DRAWS.includes(md().tool) && drawKey(e, ctx, m)) return true
      if (k === 'Escape') {
        const s = md()
        if (s.session || s.hw) closeCard(), s.set({ hw: null })
        else if (marks.length) (marks = []), s.set({ status: '' })
        else if (!nothing()) s.set({ sel: noSel() })
        else if (s.tool !== 'select') pickTool('select')
        else if (s.sketch) finishSketch()
        else if (s.filter !== 'auto') s.set({ filter: 'auto' })
        else return false
        firstPart = null
        return true
      }
      const id = commandFor(e)
      return id ? exec(id) : false
    },
    leave: () => {
      base.leave?.()
      hoverRegion = null
      hoverCurve = null
      hoverFace = null
      markHover = null
    },
    draw: (g, ctx) => {
      ctxNow = ctx
      flush()
      const m = working()
      if (!m) return
      const dpr = ctx.dpr
      const S = (p: V3) => {
        const s = ctx.toScreen(p)
        return { x: s.x * dpr, y: s.y * dpr }
      }
      const poly = (ps: V3[], close = true) => {
        ps.forEach((p, i) => {
          const s = S(p)
          if (i) g.lineTo(s.x, s.y)
          else g.moveTo(s.x, s.y)
        })
        if (close) g.closePath()
      }
      const stroke = (ps: V3[], col: string, w: number, dash?: number[], close = false) => {
        g.beginPath()
        poly(ps, close)
        g.strokeStyle = col
        g.lineWidth = w * dpr
        g.setLineDash(dash ? dash.map((x) => x * dpr) : [])
        g.stroke()
        g.setLineDash([])
      }
      const fillRegion = (r: Region, col: string) => {
        g.beginPath()
        for (const l of [r.outer, ...r.holes]) poly(l.map((p) => to3(r.frame, p)))
        g.fillStyle = col
        g.fill('evenodd')
      }
      const seen = (f: Frame) => md().xray || !facingAway(ctx, f)
      const s = md()
      const t = s.tool
      const session = s.session
      // on a face being drawn on: a grid, and everything else steps back
      const page = s.sketch ? m.faces.findIndex((x) => x.id === s.sketch) : -1
      if (page >= 0 && seen(facePlane(m, page).frame)) {
        const F = facePlane(m, page).frame
        const ring = faceVerts(m, m.faces[page])
        g.beginPath()
        g.rect(0, 0, ctx.w * dpr, ctx.h * dpr)
        poly(ring)
        g.fillStyle = 'rgba(248,246,241,0.62)'
        g.fill('evenodd')
        g.save()
        g.beginPath()
        poly(ring)
        g.clip()
        const p2 = ring.map((p) => to2(F, p))
        const X = Math.max(...p2.map((p) => Math.abs(p.x))), Y = Math.max(...p2.map((p) => Math.abs(p.y)))
        const px = 1 / ippAt(ctx, F.o)
        const every = [0.25, 0.5, 1, 2, 6, 12].find((x) => x * px > 14) ?? 24
        for (let i = -Math.floor(X / every); i <= X / every; i++) stroke([to3(F, { x: i * every, y: -Y }), to3(F, { x: i * every, y: Y })], i ? 'rgba(40,70,110,0.16)' : 'rgba(40,70,110,0.42)', 1)
        for (let i = -Math.floor(Y / every); i <= Y / every; i++) stroke([to3(F, { x: -X, y: i * every }), to3(F, { x: X, y: i * every })], i ? 'rgba(40,70,110,0.16)' : 'rgba(40,70,110,0.42)', 1)
        g.restore()
        stroke(ring, LINE, 2.4, undefined, true)
      }
      // choosing a face to draw on
      if (t === 'sketch' && hoverFace !== null && m.faces[hoverFace] && !m.faces[hoverFace].open) {
        g.beginPath()
        poly(faceVerts(m, m.faces[hoverFace]))
        g.fillStyle = 'rgba(61,127,214,0.3)'
        g.fill()
        stroke(faceVerts(m, m.faces[hoverFace]), LINE, 3, undefined, true)
      }
      // the floor, when there's nothing on it or you're drawing on it
      const floor = !m.faces.length || (DRAWS.includes(t) && plane && !plane.on && Math.abs(plane.frame.n[1]) > 0.9)
      if (floor) {
        const lift = plane && !plane.on && DRAWS.includes(t) ? plane.frame.o[1] : 0
        const R = Math.min(60, Math.max(6, Math.ceil(ctx.frame.radius)))
        const every = R > 24 ? 6 : 1
        for (let i = -R; i <= R; i += every) {
          const main = i === 0
          stroke([[i, lift, -R], [i, lift, R]], main ? 'rgba(61,127,214,0.45)' : 'rgba(90,85,75,0.16)', main ? 1.4 : 1)
          stroke([[-R, lift, i], [R, lift, i]], main ? 'rgba(217,83,79,0.45)' : 'rgba(90,85,75,0.16)', main ? 1.4 : 1)
        }
      }
      base.draw?.(g, ctx)
      ends3 = []
      sizePills = []
      // with a card open there's something else to look at
      if (sizing || (t === 'select' && m.faces.length && !lead && !session && !s.sketch && !s.hw && !s.points && !s.popup && nothing() && !press && !base.busy() && !Object.values(s.ajar).some((x) => x > 0))) drawSizes(g, ctx, m)

      // drawings
      if (hoverRegion && drawnRegions(m).includes(hoverRegion) && seen(hoverRegion.frame) && !lead && !session?.live) fillRegion(hoverRegion, 'rgba(61,127,214,0.28)')
      for (const r of drawnRegions(m)) if (seen(r.frame)) fillRegion(r, 'rgba(61,127,214,0.07)')
      if (!lead) for (const r of s.regions) {
        const x = findRegion(m, r)
        if (!('error' in x)) fillRegion(x, 'rgba(224,138,20,0.38)')
      }
      for (const sk of m.sketches ?? []) {
        if (sk.used || !seen(sk.frame)) continue
        const on = s.curves.includes(sk.id), hot = hoverCurve?.id === sk.id
        for (const [a, b] of segmentsIn(sk.frame, sk)) stroke([to3(sk.frame, a), to3(sk.frame, b)], on ? PICK : hot ? '#3d9bff' : sk.guide ? 'rgba(138,79,199,0.8)' : LINE, on || hot ? 3.2 : 2, sk.guide ? [7, 5] : undefined)
      }

      if (t === 'hardware' && fitting) {
        const { item, mark } = fitting
        if (mark.length === 1) dot(g, S(mark[0]), 7 * dpr, PICK)
        else stroke(mark, PICK, 4, undefined, mark.length > 2)
        for (const p of spotsOf(m, { ...item, id: '' }) ?? []) dot(g, S(p.o), 5 * dpr, PICK)
        tag(g, hardwareName({ ...item, id: '' }), (q.x + 14) * dpr, (q.y + 24) * dpr, dpr, true)
      }
      if (t === 'trim' && trimming) {
        const { gone, sketch } = trimming
        stroke(gone.map((p) => to3(sketch.frame, p)), TONE.cut, 4)
      }

      // the step in progress: what's being taken away is outlined
      if (session?.live && session.out?.tools && session.out.op) {
        const col = TONE[session.out.op]
        for (const x of session.out.tools) for (const e of edges(x.mesh).values()) {
          if (e.faces.length === 2 && vdot(newell(faceVerts(x.mesh, x.mesh.faces[e.faces[0]])), newell(faceVerts(x.mesh, x.mesh.faces[e.faces[1]]))) > 1 - 1e-6) continue
          stroke([x.mesh.verts[e.a], x.mesh.verts[e.b]], col, 1.6, session.out.op === 'cut' ? [5, 4] : undefined)
        }
      }

      // the arrow to push and pull with
      arrow = null
      const pick = !lead && !session?.live && !drawing() && ['select', 'pull'].includes(t) ? chosen() : null
      const saved = currentMesh()
      const h = pick && saved ? handleOf(saved, pick) : null
      if (h || (lead && ['pull', 'ridge', 'edge'].includes(lead.kind))) {
        const L = lead as Lead | null
        const f = session?.feature
        const d = L && f && 'd' in f && typeof f.d === 'number' ? f.d : 0
        const from = L ? vadd(L.at, vscale(L.n, d)) : h!.at
        const n = L ? L.n : h!.n
        const a = ctx.toScreen(from), b = ctx.toScreen(vadd(from, n))
        let dx = b.x - a.x, dy = b.y - a.y
        const l = Math.hypot(dx, dy) * ippAt(ctx, from)
        const len = l < 0.12 ? 34 : 34 + 30 * Math.min(1, l)
        const u = Math.hypot(dx, dy)
        if (u < 1e-6 || l < 0.05) (dx = 0), (dy = -1)
        else (dx /= u), (dy /= u)
        const tip = { x: a.x + dx * len, y: a.y + dy * len }
        if (!L) arrow = { a, b: { x: tip.x + dx * 8, y: tip.y + dy * 8 } }
        const hot = !!L || (arrow && segDist(q, arrow.a, arrow.b) < 9)
        const col = L && session?.out?.op ? TONE[session.out.op] : hot ? '#f0a030' : PICK
        g.lineCap = 'round'
        for (const [w, c] of [[7, 'rgba(255,255,255,0.9)'], [3.6, col]] as const) {
          g.strokeStyle = c
          g.fillStyle = c
          g.lineWidth = w * dpr
          g.beginPath()
          g.moveTo(a.x * dpr, a.y * dpr)
          g.lineTo(tip.x * dpr, tip.y * dpr)
          g.stroke()
          g.lineWidth = (w - 3.4) * dpr
          g.beginPath()
          g.moveTo((tip.x + dx * 11) * dpr, (tip.y + dy * 11) * dpr)
          g.lineTo((tip.x - dy * 7) * dpr, (tip.y + dx * 7) * dpr)
          g.lineTo((tip.x + dy * 7) * dpr, (tip.y - dx * 7) * dpr)
          g.closePath()
          g.fill()
          g.stroke()
        }
        g.lineCap = 'butt'
        if (L && Math.abs(d) > 1e-6) stroke([L.at, from], col, 1.5, [4, 4])
      }

      // drawing: the plane, the points so far and what the pointer is lined up with
      if (DRAWS.includes(t) && plane) {
        const face = plane.on && m.faces.find((x) => x.id === plane!.on!.id)
        if (face) stroke(faceVerts(m, face), LINE, 2, undefined, true)
        const F = plane.frame
        const next = typedPoint() ?? snap?.p
        if (path.length) {
          const drawn = [...path, ...(next ? [next] : [])]
          stroke((t === 'curve' ? curvePoints({ kind: 'curve', pts: drawn, closed: false, sides: perSpan }) : drawn).map((p) => to3(F, p)), t === 'slice' ? TONE.cut : guides ? '#8a4fc7' : LINE, 2.4, t === 'slice' || guides ? [7, 5] : undefined)
          for (const p of path) dot(g, S(to3(F, p)), 3.6 * dpr, LINE)
          if (next) {
            const last = path[path.length - 1]
            const mid = S(to3(F, { x: (last.x + next.x) / 2, y: (last.y + next.y) / 2 }))
            tag(g, typed || fmt(Math.hypot(next.x - last.x, next.y - last.y)), mid.x, mid.y - 14 * dpr, dpr)
          }
        }
        if (snap?.guide && !typed) stroke(snap.guide.map((p) => to3(F, p)), '#c23fae', 1.2, [3, 3])
        if (snap) {
          const c = S(to3(F, next ?? snap.p))
          dot(g, c, 4.4 * dpr, snap.label ? '#c23fae' : LINE)
          if (snap.label && !start) tag(g, snap.label, c.x + 10 * dpr, c.y + 20 * dpr, dpr, true)
        }
        if (start && session?.feature.kind === 'sketch') {
          const c = session.feature.sketch.curve
          if (c.kind === 'rect') {
            const top = S(to3(F, { x: c.x, y: c.y + c.h / 2 })), side = S(to3(F, { x: c.x + c.w / 2, y: c.y }))
            tag(g, fmt(c.w), top.x, top.y - 12 * dpr, dpr)
            tag(g, fmt(c.h), side.x + 24 * dpr, side.y, dpr)
          } else if (c.kind === 'poly') {
            const at = S(to3(F, { x: c.x, y: c.y }))
            tag(g, `${fmt(c.r * 2)} · ${c.sides} sides`, at.x, at.y, dpr)
          } else if (c.kind === 'arc' || c.kind === 'slot') {
            const at = S(to3(F, { x: (c.a.x + c.b.x) / 2, y: (c.a.y + c.b.y) / 2 }))
            tag(g, c.kind === 'arc' ? `${fmt(Math.abs(c.bulge))} high` : `${fmt(c.w)} wide`, at.x, at.y, dpr)
          }
        }
      }

      // measuring
      if (t === 'measure') {
        const all = [...marks, ...(marks.length < 2 && markHover ? [markHover] : [])]
        for (const x of all) {
          if (x.face !== undefined && m.faces[x.face]) stroke(faceVerts(m, m.faces[x.face]), '#c23fae', 2, undefined, true)
          else dot(g, S(x.p), 4.4 * dpr, '#c23fae')
        }
        if (all.length === 1) {
          const c = S(all[0].p)
          const one = all[0].edge ? `${all[0].label} · edge ${fmt(edgeLength(m, all[0].edge))}${edgeAngle(m, all[0].edge) === null ? '' : ` · glass meets at ${edgeAngle(m, all[0].edge)}°`}` : all[0].face !== undefined && m.faces[all[0].face] ? `${all[0].label} · ${Math.round(faceArea(m, m.faces[all[0].face]) * 100) / 100} sq in` : all[0].label
          tag(g, one, c.x, c.y - 16 * dpr, dpr)
        }
        if (all.length === 2) {
          stroke([all[0].p, all[1].p], '#c23fae', 1.8, [5, 3])
          const c = S(vlerp(all[0].p, all[1].p, 0.5))
          tag(g, measured(m, all[0], all[1]), c.x, c.y - 14 * dpr, dpr)
        }
      }

      // the action bar above the selection, and the card
      const idle = !lead && !session?.live && !drawing() && !press && !base.busy() && ['select', 'pull', 'move', 'rotate', 'scale', 'extrude', 'bevel'].includes(t)
      if (opts.anchor) {
        let pts: { x: number; y: number }[] = []
        if (idle && saved) {
          if (s.regions.length) pts = s.regions.flatMap((r) => {
            const x = findRegion(saved, r)
            return 'error' in x ? [] : x.outer.map((p) => ctx.toScreen(to3(x.frame, p)))
          })
          else if (s.curves.length) pts = (saved.sketches ?? []).filter((x) => s.curves.includes(x.id)).flatMap((x) => segmentsIn(x.frame, x).flatMap((seg) => seg.map((p) => ctx.toScreen(to3(x.frame, p)))))
          else pts = s.sel.verts.filter((v) => saved.verts[v]).map((v) => ctx.toScreen(saved.verts[v]))
          if (arrow && pts.length) pts.push(arrow.b as { x: number; y: number })
        }
        if (pts.length) {
          const x = pts.reduce((a, p) => a + p.x, 0) / pts.length
          const y = Math.min(...pts.map((p) => p.y))
          opts.anchor(x > 0 && x < ctx.w && y > -40 && y < ctx.h + 40 ? { x, y } : null)
        } else opts.anchor(null)
      }
      if (session?.live) opts.card?.(q)
    },
  }
  return { ...tool, exec, takeBack }
}

const edgeLength = (m: Mesh, k: string) => {
  const [a, b] = edgeEnds(k)
  return m.verts[a] && m.verts[b] ? vdist(m.verts[a], m.verts[b]) : 0
}
/** Is a plane turned away from the eye? */
function facingAway(ctx: ViewCtx, f: Frame) {
  const a = ctx.toScreen(f.o), b = ctx.toScreen(vadd(f.o, f.u)), c = ctx.toScreen(vadd(f.o, f.v))
  // on screen y runs down, so an area facing us runs clockwise
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0 && Math.abs(f.n[1]) < 0.999
}
function dot(g: CanvasRenderingContext2D, p: Pt, r: number, col: string) {
  g.beginPath()
  g.arc(p.x, p.y, r, 0, Math.PI * 2)
  g.fillStyle = '#fff'
  g.fill()
  g.lineWidth = r * 0.5
  g.strokeStyle = col
  g.stroke()
}
function tag(g: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number, left = false) {
  g.font = `600 ${11 * dpr}px system-ui, sans-serif`
  const w = g.measureText(text).width + 10 * dpr, h = 18 * dpr
  const x0 = left ? x : x - w / 2
  g.fillStyle = 'rgba(43,42,40,0.92)'
  g.beginPath()
  g.roundRect(x0, y - h / 2, w, h, 4 * dpr)
  g.fill()
  g.fillStyle = '#fff'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, x0 + w / 2, y + 0.5 * dpr)
}
