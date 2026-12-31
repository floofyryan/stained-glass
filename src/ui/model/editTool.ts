/**
 * The Model step's tool in the 3D view: Blender-style selecting and editing.
 * Click to select (Shift adds), drag to box-select, Alt-click for a loop;
 * G / R / S move, turn and scale with X / Y / Z to lock an axis and typed
 * numbers for exact values; E, I, Ctrl+B, Ctrl+R, K and the rest edit the mesh.
 */
import { faceTo3D } from '../../geometry/object3d'
import { edgeEnds, edgeKey, edges, faceAsObjectFace, faceCentre, faceVerts, meshBounds, vertexFaces, type EdgeKey } from '../../mesh/mesh'
import {
  bevelEdges, bevelVerts, deleteSel, dissolveEdges, dissolveFaces, dissolveVerts, duplicateFaces, edgeLoop, edgeRing, extrudeEdges, extrudeFaces, fillHole, flipFaces, growVerts,
  crossSection, insetFaces, knifeCut, loopCut, markSeams, mergeVerts, mirrorPartners, moveVerts, noSel, recalcNormals, regionNormal, selectLinked, selFrom, similarFaces, splitFace, triangulateFaces,
  edgesOfVerts, type KnifePoint, type Sel,
} from '../../mesh/ops'
import { rotateAbout, vadd, vdot, vlerp, vmean, vnorm, vscale, vsub } from '../../mesh/v3'
import type { Mesh, Modifier, Pt, V3 } from '../../model/types'
import { evalModifiers } from '../../mesh/modifiers'
import { commitMesh, currentMesh, currentModifiers, repeatLast, runOp, useModel, type EditTool, type OpField, type PopupKind, type SelectMode } from '../../store/model'
import { MIRROR, strokeMirror } from '../viewport/mirrorLine'
import type { PointerInfo, ViewCtx, ViewTool } from '../viewport/types'

type ModalKind = 'grab' | 'rotate' | 'scale' | 'inset' | 'bevel' | 'bevelv'
type Modal = {
  kind: ModalKind
  label: string
  base: Mesh
  /** the mesh before the whole operation (before an extrude, say), for undo and adjusting */
  before: Mesh
  verts: number[]
  pivot: V3
  start: Pt
  axis: 0 | 1 | 2 | null
  /** a fixed direction to move along (extrude: the faces' normal) */
  along: V3 | null
  typed: string
  sel: Sel
  /** drag-style (from the move arrows): ends when the button comes up */
  drag?: boolean
  faces?: string[]
  edges?: EdgeKey[]
  amount: number
  /** for adjust-last on an extrude */
  extrude?: { faces?: string[]; edges?: EdgeKey[] }
  /** proportional editing: how far each other corner is from the moving ones */
  dist?: Map<number, number>
  propUsed?: boolean
}

/** Key hints for the status bar while an operation runs. */
const MODAL_HINTS: [string, string][] = [['Click / Enter', 'confirm'], ['Right-click / Esc', 'cancel'], ['X Y Z', 'lock axis'], ['0–9', 'type a value'], ['Ctrl', 'snap'], ['Shift', 'fine'], ['O', 'proportional'], ['Wheel', 'proportional size']]
const KNIFE_HINTS: [string, string][] = [['Click', 'cut point'], ['Enter', 'finish'], ['Esc', 'cancel']]

/** Smooth falloff: 1 at the moving corners, 0 at the edge of the circle. */
const falloff = (d: number, size: number) => {
  const t = Math.min(1, d / size)
  return 1 - t * t * (3 - 2 * t)
}

const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
/** Shelf tools that start an operation when you drag, and the key that starts it. */
const DRAG_TOOLS: Partial<Record<EditTool, [string, boolean]>> = { move: ['KeyG', false], rotate: ['KeyR', false], scale: ['KeyS', false], extrude: ['KeyE', false], inset: ['KeyI', false], bevel: ['KeyB', true] }
const AXIS_COL = ['#d9534f', '#5aa83a', '#3d7fd6']
const AXIS_NAME = ['X', 'Y', 'Z']
const SEL = '#e08a14'
const fmt = (x: number) => (Math.round(x * 1000) / 1000).toString()

const md = () => useModel.getState()
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))
const working = (): Mesh | null => md().preview ?? currentMesh()

/** Selection for the current mode, completed (verts, edges, faces). */
function setSel(m: Mesh, mode: SelectMode, s: Partial<Sel>) {
  md().set({ sel: selFrom(m, mode, s) })
}

/** Vertices the selection moves. */
export function selVerts(m: Mesh, s: Sel, mode: SelectMode): number[] {
  if (mode === 'face') return [...new Set(m.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))]
  if (mode === 'edge') return [...new Set(s.edges.flatMap(edgeEnds))]
  return s.verts
}

export function pivotOf(m: Mesh, verts: number[]): V3 {
  const p = md().pivot
  if (p === 'cursor') return md().cursor3d
  if (!verts.length) return meshBounds(m).centre
  if (p === 'active') return m.verts[verts[verts.length - 1]]
  return vmean(verts.map((v) => m.verts[v]))
}

/** Can the eye see this face's outside (or is X-ray on)? */
/** Faces hidden with H, as indices into the mesh. */
const hiddenIdx = (m: Mesh | null): Set<number> => {
  const h = md().hidden
  if (!m || !h.length) return new Set()
  const ids = new Set(h)
  return new Set(m.faces.map((f, i) => (ids.has(f.id) ? i : -1)).filter((i) => i >= 0))
}
const visibleFaces = (ctx: ViewCtx) => {
  const m = working()
  const hid = hiddenIdx(m)
  // copies made by modifiers come after the mesh's own faces: never picked
  const n = m ? m.faces.length : ctx.faces.length
  return ctx.faces.map((f, i) => i < n && !hid.has(i) && (f.facing || md().xray))
}

/** The planes the model is being mirrored across: live mirrors, and the Mirror switch while editing. */
function mirrorPlanes(m: Mesh, edit: boolean): { axis: 0 | 1 | 2; at: number }[] {
  const out: { axis: 0 | 1 | 2; at: number }[] = currentModifiers().flatMap((x) => (x.kind === 'mirror' && x.on ? [{ axis: x.axis, at: 0 }] : []))
  if (edit && md().xMirror && m.verts.length) {
    const at = meshBounds(m).centre[0]
    if (!out.some((p) => p.axis === 0 && Math.abs(p.at - at) < 1e-6)) out.push({ axis: 0, at })
  }
  return out
}

/** A see-through sheet a little bigger than the model, and a bright line where it cuts the glass. */
function drawMirrorPlane(g: CanvasRenderingContext2D, ctx: ViewCtx, { axis, at }: { axis: 0 | 1 | 2; at: number }) {
  const pts = ctx.faces.flatMap((f) => f.f.xyz)
  if (!pts.length) return
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])))
  const hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])))
  const room = Math.max(...hi.map((v, k) => v - lo[k])) * 0.14
  const [a, b] = [0, 1, 2].filter((k) => k !== axis)
  const S = (p: V3) => {
    const s = ctx.toScreen(p)
    return { x: s.x * ctx.dpr, y: s.y * ctx.dpr }
  }
  const corner = (x: number, y: number) => {
    const p: V3 = [0, 0, 0]
    p[axis] = at
    p[a] = x ? hi[a] + room : lo[a] - room
    p[b] = y ? hi[b] + room : lo[b] - room
    return S(p)
  }
  g.beginPath()
  for (const q of [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]) g.lineTo(q.x, q.y)
  g.closePath()
  g.fillStyle = `${MIRROR}1f`
  g.fill()
  g.strokeStyle = `${MIRROR}99`
  g.lineWidth = 1.5 * ctx.dpr
  g.stroke()
  for (const f of ctx.faces) for (const seg of crossSection(f.f.xyz, axis, at)) strokeMirror(g, seg.map(S), ctx.dpr, f.facing)
}

/** The shortest chain of corners from a to b along edges (Ctrl+click). */
function vertPath(m: Mesh, a: number, b: number): number[] {
  const n = m.verts.length
  const nb: [number, number][][] = m.verts.map(() => [])
  for (const e of edges(m).values()) {
    const d = Math.hypot(...(vsub(m.verts[e.a], m.verts[e.b]) as [number, number, number]))
    nb[e.a].push([e.b, d])
    nb[e.b].push([e.a, d])
  }
  const dist = new Array(n).fill(Infinity)
  const prev = new Array(n).fill(-1)
  const done = new Array(n).fill(false)
  dist[a] = 0
  for (;;) {
    let u = -1
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i
    if (u < 0 || u === b) break
    done[u] = true
    for (const [w, d] of nb[u]) if (dist[u] + d < dist[w]) (dist[w] = dist[u] + d), (prev[w] = u)
  }
  if (dist[b] === Infinity) return []
  const path = [b]
  while (path[path.length - 1] !== a) path.push(prev[path[path.length - 1]])
  return path.reverse()
}

/** The shortest chain of faces from a to b across shared edges. */
function facePath(m: Mesh, a: number, b: number): number[] {
  const nb: number[][] = m.faces.map(() => [])
  for (const e of edges(m).values()) if (e.faces.length === 2) nb[e.faces[0]].push(e.faces[1]), nb[e.faces[1]].push(e.faces[0])
  const prev = new Map<number, number>([[a, -1]])
  const queue = [a]
  while (queue.length) {
    const u = queue.shift()!
    if (u === b) break
    for (const w of nb[u]) if (!prev.has(w)) prev.set(w, u), queue.push(w)
  }
  if (!prev.has(b)) return []
  const path = [b]
  while (path[path.length - 1] !== a) path.push(prev.get(path[path.length - 1])!)
  return path.reverse()
}

/** Inches as a fraction, for the measurements drawn in the view. */
function inch(x: number) {
  const s = Math.round(x * 16)
  const w = Math.floor(s / 16)
  let r = s % 16
  if (!r) return `${w}"`
  let d = 16
  while (r % 2 === 0) (r /= 2), (d /= 2)
  return w ? `${w} ${r}/${d}"` : `${r}/${d}"`
}

/** A label on a light pill, drawn in device pixels. */
function pill(g: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number, dark = false) {
  g.font = `${11 * dpr}px system-ui, sans-serif`
  const w = g.measureText(text).width + 8 * dpr
  const h = 16 * dpr
  g.fillStyle = dark ? 'rgba(43,42,40,0.9)' : 'rgba(255,255,255,0.88)'
  g.beginPath()
  g.roundRect(x - w / 2, y - h / 2, w, h, 4 * dpr)
  g.fill()
  g.fillStyle = dark ? '#fff' : '#2b2a28'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, x, y + 0.5 * dpr)
}

export type EditToolOpts = {
  edit: boolean
  /** where the selection's action bar goes (screen px), or null to hide it */
  anchor?: (p: Pt | null) => void
}

export function makeEditTool(opts: EditToolOpts): ViewTool {
  let modal: Modal | null = null
  let box: { a: Pt; b: Pt; mode: 'set' | 'add' | 'sub' } | null = null
  let downAt: { q: Pt; shift: boolean; ctrl: boolean; arrow: number | null; tweak: boolean } | null = null
  let lastQ: Pt = { x: 0, y: 0 }
  let knife: { pts: { kp: KnifePoint; pos: V3 }[]; hover: { kp: KnifePoint; pos: V3 } | null } = { pts: [], hover: null }
  let loopHover: EdgeKey | null = null
  let arrowsAt: { axis: number; a: Pt; b: Pt }[] = []
  const edit = opts.edit
  /** what the pointer is over, shown before you click */
  let hover: { vert: number } | { edge: EdgeKey } | { face: number } | null = null
  let lastClick: { t: number; q: Pt } | null = null

  const mode = () => (edit ? md().selectMode : 'vert')
  /** In object mode everything is selected. */
  const activeVerts = (m: Mesh) => (edit ? selVerts(m, md().sel, md().selectMode) : m.verts.map((_, i) => i))

  // ---- picking ------------------------------------------------------------
  const pickVert = (ctx: ViewCtx, m: Mesh, q: Pt, r = 12): number | null => {
    const vis = visibleFaces(ctx)
    const vf = vertexFaces(m)
    let best: number | null = null
    let bd = r
    m.verts.forEach((p, i) => {
      if (!vf[i].some((fi) => vis[fi])) return
      const s = ctx.toScreen(p)
      const d = Math.hypot(s.x - q.x, s.y - q.y)
      if (d < bd) (bd = d), (best = i)
    })
    return best
  }
  const pickEdge = (ctx: ViewCtx, m: Mesh, q: Pt, r = 9): { key: EdgeKey; t: number } | null => {
    const vis = visibleFaces(ctx)
    let best: { key: EdgeKey; t: number } | null = null
    let bd = r
    for (const [k, e] of edges(m)) {
      if (!e.faces.some((fi) => vis[fi])) continue
      const a = ctx.toScreen(m.verts[e.a]), b = ctx.toScreen(m.verts[e.b])
      const dx = b.x - a.x, dy = b.y - a.y
      const l2 = dx * dx + dy * dy || 1
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2))
      const d = Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y)
      if (d < bd) (bd = d), (best = { key: k, t })
    }
    return best
  }
  const pickFace = (ctx: ViewCtx, q: Pt): number | null => {
    const f = ctx.hit(q)?.face ?? null
    const m = working()
    return f === null || !m || f >= m.faces.length || hiddenIdx(m).has(f) ? null : f
  }

  // ---- modal operations -----------------------------------------------------
  const inchPerPx = (ctx: ViewCtx, p: V3) => ctx.dpr / (ctx.cam.scale * ctx.cam.depth(p).k)

  /** Move the selected corners, and with proportional editing on, the ones near them part of the way. */
  const applyMove = (M: Modal, fn: (p: V3) => V3): Mesh => {
    let mesh = moveVerts(M.base, M.verts, fn)
    // a mirror modifier with clipping: corners on the mirror plane stay on it
    const clips = edit ? currentModifiers().filter((x) => x.kind === 'mirror' && x.on && x.clip) : []
    if (clips.length) {
      const verts = mesh.verts.slice()
      for (const c of clips) {
        const ax = (c as { axis: 0 | 2 }).axis
        for (const v of M.verts) if (Math.abs(M.base.verts[v][ax]) < 1e-4) verts[v] = verts[v].map((x, k) => (k === ax ? 0 : x)) as V3
      }
      mesh = { ...mesh, verts }
    }
    M.propUsed = false
    // not for an extrude or a duplicate: new geometry moves alone
    if (!edit || !md().prop || M.base !== M.before || (M.kind !== 'grab' && M.kind !== 'rotate' && M.kind !== 'scale')) return mesh
    if (!M.dist) {
      const moving = M.verts.map((v) => M.base.verts[v])
      const set = new Set(M.verts)
      M.dist = new Map()
      M.base.verts.forEach((p, i) => {
        if (set.has(i)) return
        let d = Infinity
        for (const q of moving) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]))
        M.dist!.set(i, d)
      })
    }
    const size = md().propSize
    const verts = mesh.verts.slice()
    for (const [i, d] of M.dist) {
      if (d >= size) continue
      const w = falloff(d, size)
      const p = M.base.verts[i]
      verts[i] = vlerp(p, fn(p), w)
      M.propUsed = true
    }
    return { ...mesh, verts }
  }

  const startModal = (ctx: ViewCtx, kind: ModalKind, label: string, base: Mesh, verts: number[], extra: Partial<Modal> = {}) => {
    if (!verts.length && kind !== 'inset' && kind !== 'bevel' && kind !== 'bevelv') {
      toast('Select something first.')
      return
    }
    let pivot = extra.pivot ?? pivotOf(base, verts)
    // the whole object turns and scales about the middle of its live copies, so they stay joined
    if (!edit && !extra.pivot && md().pivot !== 'cursor') {
      for (const x of currentModifiers()) {
        if (!x.on) continue
        if (x.kind === 'radial') pivot = [0, pivot[1], 0]
        if (x.kind === 'mirror') pivot = pivot.map((c, k) => (k === x.axis ? 0 : c)) as V3
      }
    }
    modal = { kind, label, base, before: extra.before ?? base, verts, pivot, start: lastQ, axis: null, along: null, typed: '', sel: md().sel, amount: 0, ...extra }
    update(ctx, lastQ, false, false)
  }

  /** The mesh for the modal at a pointer position. */
  const compute = (ctx: ViewCtx, q: Pt, ctrl: boolean, shift: boolean): { mesh: Mesh; status: string } => {
    const M = modal!
    const typed = M.typed !== '' && M.typed !== '-' && M.typed !== '.' ? parseFloat(M.typed) : null
    const pc = ctx.toScreen(M.pivot)
    const fine = shift ? 0.1 : 1
    const dir = M.along ?? (M.axis !== null ? AXES[M.axis] : null)
    if (M.kind === 'grab') {
      const ipp = inchPerPx(ctx, M.pivot)
      let delta: V3
      if (typed !== null) delta = vscale(dir ?? AXES[0], typed)
      else {
        const dx = (q.x - M.start.x) * fine, dy = (q.y - M.start.y) * fine
        if (dir) {
          const a = ctx.toScreen(M.pivot), b = ctx.toScreen(vadd(M.pivot, dir))
          const sx = b.x - a.x, sy = b.y - a.y
          const l2 = sx * sx + sy * sy
          const t = l2 > 4 ? (dx * sx + dy * sy) / l2 : -dy * ipp
          delta = vscale(dir, t)
        } else delta = vadd(vscale(ctx.cam.basis.right, dx * ipp), vscale(ctx.cam.basis.up, -dy * ipp))
        if (md().snap === 'vertex') {
          const moving = new Set(M.verts)
          const vf = vertexFaces(M.base)
          const vis = visibleFaces(ctx)
          let best: V3 | null = null
          let bd = 16
          M.base.verts.forEach((p, i) => {
            if (moving.has(i) || !vf[i].some((fi) => vis[fi])) return
            const s = ctx.toScreen(p)
            const d = Math.hypot(s.x - q.x, s.y - q.y)
            if (d < bd) (bd = d), (best = p)
          })
          if (best) {
            const to = vsub(best, M.pivot)
            delta = dir ? vscale(dir, vdot(to, dir)) : to
          }
        }
        if (ctrl || md().snap === 'increment') {
          const g = shift ? 1 / 64 : 1 / 16
          delta = delta.map((x) => Math.round(x / g) * g) as V3
        }
      }
      M.amount = dir ? vdot(delta, dir) : 0
      const partners = md().xMirror ? mirrorPartners(M.base, meshBounds(M.base).centre[0]) : null
      const moving = new Set(M.verts)
      let mesh = applyMove(M, (p) => vadd(p, delta))
      if (partners) {
        const mirrored: V3 = [-delta[0], delta[1], delta[2]]
        const others = M.verts.map((v) => partners[v]).filter((w) => w >= 0 && !moving.has(w))
        mesh = moveVerts(mesh, others, (p) => vadd(p, mirrored))
      }
      const what = M.along ? `distance ${fmt(M.amount)}"` : M.axis !== null ? `${AXIS_NAME[M.axis]} ${fmt(M.amount)}"` : `x ${fmt(delta[0])}  y ${fmt(delta[1])}  z ${fmt(delta[2])}`
      M.amount = M.along || M.axis !== null ? M.amount : 0
      ;(M as Modal & { delta?: V3 }).delta = delta
      return { mesh, status: `${M.label}: ${what}${M.typed ? `  [${M.typed}]` : ''}` }
    }
    if (M.kind === 'rotate') {
      const axis = dir ?? ctx.cam.basis.toEye
      let ang: number
      if (typed !== null) ang = (typed * Math.PI) / 180
      else {
        const a0 = Math.atan2(M.start.y - pc.y, M.start.x - pc.x)
        const a1 = Math.atan2(q.y - pc.y, q.x - pc.x)
        ang = -(a1 - a0) * fine
        if (dir && vdot(dir, ctx.cam.basis.toEye) < 0) ang = -ang
        if (ctrl || md().snap === 'increment') {
          const g = ((shift ? 1 : 15) * Math.PI) / 180
          ang = Math.round(ang / g) * g
        }
      }
      M.amount = (ang * 180) / Math.PI
      return { mesh: applyMove(M, (p) => rotateAbout(p, M.pivot, axis, ang)), status: `${M.label}${M.axis !== null ? ` about ${AXIS_NAME[M.axis]}` : ''}: ${fmt(M.amount)}°${M.typed ? `  [${M.typed}]` : ''}` }
    }
    if (M.kind === 'scale') {
      let f: number
      if (typed !== null) f = typed
      else {
        const d0 = Math.hypot(M.start.x - pc.x, M.start.y - pc.y) || 1
        f = 1 + (Math.hypot(q.x - pc.x, q.y - pc.y) / d0 - 1) * fine
        if (ctrl || md().snap === 'increment') f = Math.round(f / (shift ? 0.01 : 0.1)) * (shift ? 0.01 : 0.1)
      }
      M.amount = f
      const mesh = applyMove(M, (p) => {
        const d = vsub(p, M.pivot)
        if (!dir) return vadd(M.pivot, vscale(d, f))
        return vadd(p, vscale(dir, vdot(d, dir) * (f - 1)))
      })
      return { mesh, status: `${M.label}${M.axis !== null ? ` along ${AXIS_NAME[M.axis]}` : ''}: ×${fmt(f)}${M.typed ? `  [${M.typed}]` : ''}` }
    }
    // inset / bevel: how far the pointer has moved
    const ipp = inchPerPx(ctx, M.pivot)
    let amt = typed ?? Math.hypot(q.x - M.start.x, q.y - M.start.y) * ipp * 0.5 * fine
    if (typed === null && (ctrl || md().snap === 'increment')) amt = Math.round(amt * 16) / 16
    M.amount = amt
    const r = M.kind === 'inset' ? insetFaces(M.base, M.faces ?? [], amt) : M.kind === 'bevel' ? bevelEdges(M.base, M.edges ?? [], amt) : bevelVerts(M.base, M.verts, amt)
    ;(M as Modal & { result?: Sel }).result = r.sel
    return { mesh: r.mesh, status: `${M.label}: ${fmt(amt)}"${M.typed ? `  [${M.typed}]` : ''}` }
  }

  const update = (ctx: ViewCtx, q: Pt, ctrl: boolean, shift: boolean) => {
    if (!modal) return
    const r = compute(ctx, q, ctrl, shift)
    const prop = edit && md().prop && modal.base === modal.before && (modal.kind === 'grab' || modal.kind === 'rotate' || modal.kind === 'scale')
    md().set({ preview: r.mesh, status: r.status + (prop ? `  · proportional ${fmt(md().propSize)}"` : ''), hints: MODAL_HINTS })
  }

  const confirm = () => {
    if (!modal) return
    const M = modal
    modal = null
    const mesh = md().preview
    md().set({ preview: null, status: '', hints: [] })
    if (!mesh) return
    const id = commitMesh(mesh, M.label)
    if (!id) return
    let sel = M.sel
    const result = (M as Modal & { result?: Sel }).result
    if (result) sel = result
    // adjust last: the numbers this operation can be re-run with
    const delta = (M as Modal & { delta?: V3 }).delta ?? [0, 0, 0]
    let fields: OpField[] = []
    let params: Record<string, number> = {}
    let run: ((m: Mesh, p: Record<string, number>) => { mesh: Mesh; sel: Sel }) | null = null
    const verts = M.verts, pivot = M.pivot, axis = M.axis, along = M.along
    if (M.extrude?.faces && along) {
      const faces = M.extrude.faces
      fields = [{ key: 'distance', label: 'Distance', step: 1 / 16, unit: 'in' }]
      params = { distance: M.amount }
      run = (m, p) => extrudeFaces(m, faces, vscale(along, p.distance))
    } else if (M.kind === 'grab') {
      fields = [{ key: 'x', label: 'Move X', step: 1 / 16, unit: 'in' }, { key: 'y', label: 'Move Y', step: 1 / 16, unit: 'in' }, { key: 'z', label: 'Move Z', step: 1 / 16, unit: 'in' }]
      params = { x: delta[0], y: delta[1], z: delta[2] }
      const base = M.base
      const sameBase = base === M.before
      if (sameBase) run = (m, p) => ({ mesh: moveVerts(m, verts, (q) => vadd(q, [p.x, p.y, p.z])), sel })
    } else if (M.kind === 'rotate') {
      fields = [{ key: 'angle', label: 'Angle', step: 1, unit: '°' }]
      params = { angle: M.amount }
      const ax = axis !== null ? AXES[axis] : null
      if (ax) run = (m, p) => ({ mesh: moveVerts(m, verts, (q) => rotateAbout(q, pivot, ax, (p.angle * Math.PI) / 180)), sel })
    } else if (M.kind === 'scale') {
      fields = [{ key: 'factor', label: 'Scale', step: 0.05, unit: '×', min: 0 }]
      params = { factor: M.amount }
      const ax = axis !== null ? AXES[axis] : null
      run = (m, p) => ({ mesh: moveVerts(m, verts, (q) => {
        const d = vsub(q, pivot)
        return ax ? vadd(q, vscale(ax, vdot(d, ax) * (p.factor - 1))) : vadd(pivot, vscale(d, p.factor))
      }), sel })
    } else if (M.kind === 'inset') {
      const faces = M.faces ?? []
      fields = [{ key: 'thickness', label: 'Border width', step: 1 / 16, unit: 'in', min: 0 }]
      params = { thickness: M.amount }
      run = (m, p) => insetFaces(m, faces, p.thickness)
    } else if (M.kind === 'bevel' || M.kind === 'bevelv') {
      const es = M.edges ?? [], vs = M.verts
      fields = [{ key: 'width', label: 'Width', step: 1 / 16, unit: 'in', min: 0 }]
      params = { width: M.amount }
      run = M.kind === 'bevel' ? (m, p) => bevelEdges(m, es, p.width) : (m, p) => bevelVerts(m, vs, p.width)
    }
    // with proportional editing the numbers alone can't redo it
    if (M.propUsed) run = null
    md().set({ sel, lastOp: run ? { label: M.label, before: M.before, params, fields, run, stepId: id } : null })
  }
  const cancel = () => {
    modal = null
    md().set({ preview: null, status: '', hints: [] })
  }
  /** Back to the shelf's tool after a one-off one (Ctrl+R, K). */
  const backToShelf = () => {
    md().set({ tool: md().shelfTool })
  }

  // ---- operations started from keys -----------------------------------------
  const opKey = (e: React.KeyboardEvent, ctx: ViewCtx): boolean => {
    const m = working()
    if (!m) return false
    const k = e.code
    const ctrl = e.ctrlKey || e.metaKey
    const sm = mode()
    const s = md().sel
    if (k === 'KeyG' && !ctrl) {
      startModal(ctx, 'grab', edit ? 'Move' : 'Move object', m, activeVerts(m))
      return true
    }
    if (k === 'KeyR' && !ctrl) {
      startModal(ctx, 'rotate', edit ? 'Rotate' : 'Rotate object', m, activeVerts(m))
      return true
    }
    if (k === 'KeyS' && !ctrl) {
      startModal(ctx, 'scale', edit ? 'Scale' : 'Scale object', m, activeVerts(m))
      return true
    }
    if (!edit) return false
    if (k === 'KeyE' && !ctrl) {
      if (sm === 'face' && s.faces.length) {
        const r = extrudeFaces(m, s.faces, [0, 0, 0])
        const idx = r.mesh.faces.map((f, i) => (s.faces.includes(f.id) ? i : -1)).filter((i) => i >= 0)
        const n = regionNormal(r.mesh, idx)
        md().set({ sel: r.sel })
        startModal(ctx, 'grab', 'Extrude', r.mesh, selVerts(r.mesh, r.sel, 'face'), { along: n, before: m, extrude: { faces: s.faces } })
      } else {
        const es = sm === 'edge' ? s.edges : edgesOfVerts(m, s.verts)
        const r = extrudeEdges(m, es, [0, 0, 0])
        if (r.note) return toast(r.note), true
        md().set({ sel: selFrom(r.mesh, sm, sm === 'edge' ? { edges: r.sel.edges } : { verts: r.sel.verts }) })
        startModal(ctx, 'grab', 'Extrude', r.mesh, r.sel.verts, { before: m })
      }
      return true
    }
    if (k === 'KeyI' && !ctrl) {
      if (!s.faces.length) return toast('Select faces to inset.'), true
      startModal(ctx, 'inset', 'Inset', m, selVerts(m, s, 'face'), { faces: s.faces })
      return true
    }
    if (k === 'KeyB' && ctrl) {
      if (e.shiftKey || sm === 'vert') startModal(ctx, 'bevelv', 'Bevel corners', m, s.verts)
      else {
        if (!s.edges.length) return toast('Select edges to bevel.'), true
        startModal(ctx, 'bevel', 'Bevel edges', m, selVerts(m, s, 'edge'), { edges: s.edges })
      }
      return true
    }
    if (k === 'KeyR' && ctrl) {
      md().set({ tool: 'loopcut' })
      return true
    }
    if (k === 'KeyK') {
      md().set({ tool: 'knife' })
      knife = { pts: [], hover: null }
      return true
    }
    if (k === 'KeyD' && e.shiftKey) {
      if (!s.faces.length) return toast('Select faces to duplicate.'), true
      const r = duplicateFaces(m, s.faces)
      md().set({ sel: r.sel })
      startModal(ctx, 'grab', 'Duplicate', r.mesh, selVerts(r.mesh, r.sel, 'face'), { before: m })
      return true
    }
    if (k === 'KeyF' && !ctrl) {
      runOp('Fill', (mm, ss) => fillHole(mm, ss.verts))
      return true
    }
    if (k === 'KeyM') {
      runOp('Merge', (mm, ss) => mergeVerts(mm, ss.verts))
      return true
    }
    if (k === 'KeyJ') {
      runOp('Connect corners', (mm, ss) => {
        if (ss.verts.length !== 2) return { mesh: mm, sel: ss, note: 'Select two corners of the same face to connect.' }
        const f = mm.faces.find((x) => ss.verts.every((v) => x.loop.includes(v)))
        if (!f) return { mesh: mm, sel: ss, note: 'Those corners aren’t on the same face.' }
        return splitFace(mm, f.id, ss.verts[0], ss.verts[1])
      })
      return true
    }
    if (k === 'KeyX' || k === 'Delete') {
      runOp('Delete', (mm, ss) => deleteSel(mm, sm, ss))
      return true
    }
    if (k === 'KeyN' && e.altKey) {
      runOp('Flip faces', (mm, ss) => flipFaces(mm, ss.faces))
      return true
    }
    if (k === 'KeyN' && e.shiftKey) {
      runOp('Recalculate normals', (mm) => recalcNormals(mm))
      return true
    }
    if (k === 'KeyE' && ctrl) {
      const all = s.edges.length && s.edges.every((x) => (m.seams ?? []).includes(x))
      runOp(all ? 'Clear seams' : 'Mark seams', (mm, ss) => ({ mesh: markSeams(mm, ss.edges, !all), sel: ss }))
      return true
    }
    if (k === 'KeyT' && ctrl) {
      runOp('Triangulate', (mm, ss) => triangulateFaces(mm, ss.faces))
      return true
    }
    return false
  }

  /** Selection keys (no mesh change). */
  const selKey = (e: React.KeyboardEvent, ctx: ViewCtx): boolean => {
    const m = working()
    if (!m || !edit) return false
    const k = e.code
    const ctrl = e.ctrlKey || e.metaKey
    const sm = mode()
    const s = md().sel
    if (k === 'KeyA' && !ctrl) {
      if (e.altKey) md().set({ sel: noSel() })
      else {
        const hid = hiddenIdx(m)
        const fs = m.faces.filter((_, i) => !hid.has(i))
        const vs = [...new Set(fs.flatMap((f) => f.loop))]
        setSel(m, sm, { verts: vs, edges: edgesOfVerts(m, vs), faces: fs.map((f) => f.id) })
      }
      return true
    }
    if (k === 'KeyI' && ctrl) {
      if (sm === 'face') setSel(m, sm, { faces: m.faces.map((f) => f.id).filter((id) => !s.faces.includes(id)) })
      else if (sm === 'edge') setSel(m, sm, { edges: [...edges(m).keys()].filter((x) => !s.edges.includes(x)) })
      else setSel(m, sm, { verts: m.verts.map((_, i) => i).filter((i) => !s.verts.includes(i)) })
      return true
    }
    if (k === 'KeyL') {
      let start = s.verts
      if (!ctrl) {
        const f = pickFace(ctx, lastQ)
        const v = pickVert(ctx, m, lastQ, 20)
        start = v !== null ? [v] : f !== null ? m.faces[f].loop : []
        if (e.shiftKey) start = [...start]
      }
      if (!start.length) return true
      const vs = selectLinked(m, start)
      const add = !ctrl ? s.verts : []
      setSel(m, sm, { verts: [...new Set([...add, ...vs])], faces: [...new Set([...s.faces, ...m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id)])], edges: [...new Set([...s.edges, ...edgesOfVerts(m, vs)])] })
      return true
    }
    if ((k === 'Equal' || k === 'NumpadAdd') && ctrl) {
      const vs = growVerts(m, s.verts, true)
      setSel(m, sm, { verts: vs, edges: edgesOfVerts(m, vs), faces: m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id) })
      return true
    }
    if ((k === 'Minus' || k === 'NumpadSubtract') && ctrl) {
      const vs = growVerts(m, s.verts, false)
      setSel(m, sm, { verts: vs, edges: edgesOfVerts(m, vs), faces: m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id) })
      return true
    }
    if (k === 'KeyG' && e.shiftKey) {
      if (!s.faces.length) return toast('Select a face to find ones like it.'), true
      setSel(m, 'face', { faces: similarFaces(m, s.faces) })
      md().set({ selectMode: 'face' })
      return true
    }
    if ((k === 'Digit1' || k === 'Digit2' || k === 'Digit3') && !ctrl && !e.altKey) {
      const nm: SelectMode = k === 'Digit1' ? 'vert' : k === 'Digit2' ? 'edge' : 'face'
      // keep what's selected, seen the new way
      const vs = selVerts(m, s, sm)
      md().set({ selectMode: nm, sel: nm === 'vert' ? selFrom(m, 'vert', { verts: vs }) : nm === 'edge' ? selFrom(m, 'edge', { edges: edgesOfVerts(m, vs) }) : selFrom(m, 'face', { faces: m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id) }) })
      return true
    }
    if (k === 'KeyZ' && e.altKey) {
      md().set({ xray: !md().xray })
      return true
    }
    return false
  }

  // ---- knife and loop cut -----------------------------------------------
  const knifeHover = (ctx: ViewCtx, m: Mesh, q: Pt): { kp: KnifePoint; pos: V3 } | null => {
    const v = pickVert(ctx, m, q, 10)
    if (v !== null) return { kp: { vert: v }, pos: m.verts[v] }
    const e = pickEdge(ctx, m, q, 10)
    if (!e) return null
    const [a, b] = edgeEnds(e.key)
    // the screen fraction is near enough the true one for a short edge; snap to the middle when close
    let t = e.t
    if (Math.abs(t - 0.5) < 0.06) t = 0.5
    return { kp: { edge: e.key, t }, pos: vlerp(m.verts[a], m.verts[b], t) }
  }
  const knifeClick = (ctx: ViewCtx, q: Pt) => {
    const m = working()
    if (!m) return
    const h = knifeHover(ctx, m, q)
    if (!h) return
    const prev = knife.pts[knife.pts.length - 1]
    if (!prev) {
      knife.pts.push(h)
      md().set({ status: 'Knife: now click a point on another edge of the same face', hints: KNIFE_HINTS })
      return
    }
    // a face that has both points on its edge
    const onFace = (f: Mesh['faces'][number], kp: KnifePoint) => ('vert' in kp ? f.loop.includes(kp.vert) : f.loop.some((a, j) => edgeKey(a, f.loop[(j + 1) % f.loop.length]) === kp.edge))
    const face = m.faces.find((f) => onFace(f, prev.kp) && onFace(f, h.kp))
    if (!face) {
      toast('The knife cuts across one face at a time: pick a point on an edge of the same face.')
      return
    }
    const r = knifeCut(m, face.id, prev.kp, h.kp)
    if (r.note) return toast(r.note)
    md().set({ preview: r.mesh, status: 'Knife: click points on the edges of each face in turn · Enter to finish · Esc to cancel', hints: KNIFE_HINTS })
    knife.pts = [{ kp: { vert: r.verts[1] }, pos: r.mesh.verts[r.verts[1]] }]
  }
  const knifeEnd = (keep: boolean) => {
    const p = md().preview
    md().set({ tool: md().shelfTool === 'knife' ? 'knife' : md().shelfTool, preview: null, status: '', hints: [] })
    knife = { pts: [], hover: null }
    if (keep && p) commitMesh(p, 'Knife')
  }

  // ---- the tool ------------------------------------------------------------
  const tool: ViewTool = {
    cursor: () => {
      if (modal) return modal.kind === 'grab' ? 'move' : 'crosshair'
      const t = md().tool
      return t === 'knife' || t === 'cursor' ? 'crosshair' : t === 'loopcut' ? 'cell' : t === 'select' ? 'default' : 'move'
    },
    click: (p, ctx) => {
      if (p.button === 2) {
        md().set({ popup: { kind: 'context', x: p.q.x, y: p.q.y } })
        return true
      }
      if (p.alt) return altClick(p, ctx)
      // object mode: double-click a face to start editing it
      if (!edit && p.button === 0) {
        const now = performance.now()
        const f = pickFace(ctx, p.q)
        const m = working()
        if (f !== null && m && lastClick && now - lastClick.t < 400 && Math.hypot(p.q.x - lastClick.q.x, p.q.y - lastClick.q.y) < 6) {
          lastClick = null
          md().set({ edit: true, selectMode: 'face', sel: selFrom(m, 'face', { faces: [m.faces[f].id] }), tool: md().shelfTool })
          return true
        }
        lastClick = { t: now, q: p.q }
      }
      return false
    },
    wheel: (e, ctx) => {
      if (!modal || !md().prop || !edit) return false
      md().set({ propSize: Math.max(0.1, Math.min(200, md().propSize * Math.exp(e.deltaY * 0.002))) })
      update(ctx, lastQ, e.ctrlKey, e.shiftKey)
      return true
    },
    focus: () => {
      const m = working()
      if (!m) return null
      const vs = activeVerts(m)
      return vs.length ? vmean(vs.map((v) => m.verts[v])) : null
    },
    down: (p, ctx) => {
      lastQ = p.q
      if (modal) {
        if (p.button === 2) cancel()
        else if (!modal.drag) confirm()
        return true
      }
      if (p.button === 2 && p.shift) {
        // Shift + right-click: put the 3D cursor on the surface
        const h = ctx.hit(p.q)
        if (h) md().set({ cursor3d: h.xyz })
        return true
      }
      if (p.button !== 0 || p.alt) return false
      const t = md().tool
      if (t === 'knife') {
        knifeClick(ctx, p.q)
        return true
      }
      if (t === 'loopcut') {
        const m = working()
        if (m && loopHover) {
          const key = loopHover
          runOp('Loop cut', (mm) => loopCut(mm, key, 1, 0.5), {
            params: { cuts: 1, slide: 0.5 },
            fields: [{ key: 'cuts', label: 'Cuts', step: 1, min: 1, max: 20, unit: '' }, { key: 'slide', label: 'Slide', step: 0.05, min: 0.02, max: 0.98, unit: '' }],
            run: (mm, pr) => loopCut(mm, key, pr.cuts, pr.slide),
          })
          md().set({ selectMode: 'edge' })
          backToShelf()
        }
        return true
      }
      if (t === 'cursor') {
        const h = ctx.hit(p.q)
        if (h) md().set({ cursor3d: h.xyz })
        return true
      }
      // the move arrows
      const arrow = arrowsAt.findIndex((a) => segDist(p.q, a.a, a.b) < 8)
      // a shelf tool that acts on a drag: press on something and drag (unselected? it's selected first, as Blender's tweak)
      let tweak = false
      if (arrow < 0 && DRAG_TOOLS[t]) {
        const m = working()
        if (m && !edit) tweak = ctx.hit(p.q) !== null
        else if (m) {
          const sm = mode()
          const s = md().sel
          if (sm === 'vert') {
            const v = pickVert(ctx, m, p.q)
            if (v !== null) {
              tweak = true
              if (!s.verts.includes(v)) setSel(m, sm, { verts: p.shift ? [...s.verts, v] : [v] })
            } else tweak = s.verts.length > 0 && ctx.hit(p.q) !== null
          } else if (sm === 'edge') {
            const e = pickEdge(ctx, m, p.q)
            if (e) {
              tweak = true
              if (!s.edges.includes(e.key)) setSel(m, sm, { edges: p.shift ? [...s.edges, e.key] : [e.key] })
            } else tweak = s.edges.length > 0 && ctx.hit(p.q) !== null
          } else {
            const f = pickFace(ctx, p.q)
            if (f !== null) {
              tweak = true
              const id = m.faces[f].id
              if (!s.faces.includes(id)) setSel(m, sm, { faces: p.shift ? [...s.faces, id] : [id] })
            }
          }
        }
      }
      downAt = { q: p.q, shift: p.shift, ctrl: p.ctrl, arrow: arrow >= 0 ? arrowsAt[arrow].axis : null, tweak }
      if (!edit && arrow < 0 && !tweak) {
        downAt = null
        return false
      }
      return true
    },
    move: (p, ctx, dragging) => {
      lastQ = p.q
      const m = working()
      if (modal) {
        update(ctx, p.q, p.ctrl, p.shift)
        return true
      }
      if (md().tool === 'knife' && m) {
        knife.hover = knifeHover(ctx, m, p.q)
        return true
      }
      if (md().tool === 'loopcut' && m) {
        const e = pickEdge(ctx, m, p.q, 14)
        loopHover = e && edgeRing(m, e.key).faces.length ? e.key : null
        return true
      }
      if (!dragging && edit && m && ['select', 'move', 'rotate', 'scale', 'extrude', 'inset', 'bevel'].includes(md().tool)) {
        const sm = mode()
        if (sm === 'vert') {
          const v = pickVert(ctx, m, p.q)
          hover = v === null ? null : { vert: v }
        } else if (sm === 'edge') {
          const e = pickEdge(ctx, m, p.q)
          hover = e ? { edge: e.key } : null
        } else {
          const f = pickFace(ctx, p.q)
          hover = f === null ? null : { face: f }
        }
      } else if (!dragging) hover = null
      if (!dragging || !downAt || !m) return false
      hover = null
      if (downAt.arrow !== null) {
        if (Math.hypot(p.q.x - downAt.q.x, p.q.y - downAt.q.y) > 3) {
          const ax = downAt.arrow as 0 | 1 | 2
          lastQ = downAt.q
          startModal(ctx, 'grab', edit ? 'Move' : 'Move object', m, activeVerts(m), { drag: true, axis: ax })
          downAt = null
          update(ctx, p.q, p.ctrl, p.shift)
        }
        return true
      }
      if (downAt.tweak) {
        if (Math.hypot(p.q.x - downAt.q.x, p.q.y - downAt.q.y) > 4) {
          const [code, ctrl] = DRAG_TOOLS[md().tool]!
          lastQ = downAt.q
          downAt = null
          opKey({ code, ctrlKey: ctrl, shiftKey: false, altKey: false, metaKey: false, preventDefault() {} } as unknown as React.KeyboardEvent, ctx)
          const started = modal as Modal | null
          if (started) {
            started.drag = true
            update(ctx, p.q, p.ctrl, p.shift)
          }
        }
        return true
      }
      if (!edit) return false
      if (!box && Math.hypot(p.q.x - downAt.q.x, p.q.y - downAt.q.y) > 4) box = { a: downAt.q, b: p.q, mode: downAt.shift ? 'add' : downAt.ctrl ? 'sub' : 'set' }
      if (box) box.b = p.q
      return true
    },
    up: (p, ctx) => {
      lastQ = p.q
      if (modal?.drag) {
        confirm()
        return true
      }
      const m = working()
      if (box && m) {
        const x0 = Math.min(box.a.x, box.b.x), x1 = Math.max(box.a.x, box.b.x), y0 = Math.min(box.a.y, box.b.y), y1 = Math.max(box.a.y, box.b.y)
        const inside = (q: { x: number; y: number }) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1
        const vis = visibleFaces(ctx)
        const vf = vertexFaces(m)
        const vin = m.verts.map((v, i) => vf[i].some((fi) => vis[fi]) && inside(ctx.toScreen(v)))
        const sm = mode()
        const s = md().sel
        const combine = <T,>(cur: T[], hit: T[]) => (box!.mode === 'add' ? [...new Set([...cur, ...hit])] : box!.mode === 'sub' ? cur.filter((x) => !hit.includes(x)) : hit)
        if (sm === 'vert') setSel(m, sm, { verts: combine(s.verts, m.verts.map((_, i) => i).filter((i) => vin[i])) })
        else if (sm === 'edge') setSel(m, sm, { edges: combine(s.edges, [...edges(m).keys()].filter((k) => edgeEnds(k).every((v) => vin[v]))) })
        else setSel(m, sm, { faces: combine(s.faces, m.faces.filter((f, fi) => vis[fi] && inside(ctx.toScreen(faceCentre(m, f)))).map((f) => f.id)) })
        box = null
        downAt = null
        return true
      }
      const d = downAt
      downAt = null
      if (!d || !m || !edit) return !!d
      // a click: pick under the pointer
      const sm = mode()
      const s = md().sel
      // Ctrl+click: the shortest way from the last thing selected to this one
      if (d.ctrl) {
        if (sm === 'face') {
          const f = pickFace(ctx, p.q)
          const last = s.faces.length ? m.faces.findIndex((x) => x.id === s.faces[s.faces.length - 1]) : -1
          if (f !== null && last >= 0) {
            const ids = facePath(m, last, f).map((i) => m.faces[i].id)
            setSel(m, sm, { faces: [...s.faces.filter((x) => !ids.includes(x)), ...ids] })
            return true
          }
        } else {
          const to = sm === 'vert' ? pickVert(ctx, m, p.q) : (() => {
            const e = pickEdge(ctx, m, p.q)
            return e ? edgeEnds(e.key)[e.t < 0.5 ? 0 : 1] : null
          })()
          const from = sm === 'vert' ? s.verts[s.verts.length - 1] : s.edges.length ? edgeEnds(s.edges[s.edges.length - 1])[1] : undefined
          if (to !== null && from !== undefined) {
            const path = vertPath(m, from, to)
            if (sm === 'vert') setSel(m, sm, { verts: [...s.verts.filter((v) => !path.includes(v)), ...path] })
            else {
              const ks = path.slice(1).map((v, i) => edgeKey(path[i], v))
              setSel(m, sm, { edges: [...s.edges.filter((k) => !ks.includes(k)), ...ks] })
            }
            return true
          }
        }
      }
      const toggle = <T,>(cur: T[], x: T | null) => (x === null ? (d.shift ? cur : []) : d.shift ? (cur.includes(x) ? cur.filter((y) => y !== x) : [...cur, x]) : [x])
      if (sm === 'vert') setSel(m, sm, { verts: toggle(s.verts, pickVert(ctx, m, p.q)) })
      else if (sm === 'edge') setSel(m, sm, { edges: toggle(s.edges, pickEdge(ctx, m, p.q)?.key ?? null) })
      else {
        const f = pickFace(ctx, p.q)
        setSel(m, sm, { faces: toggle(s.faces, f === null ? null : m.faces[f].id) })
      }
      return true
    },
    key: (e, ctx) => {
      const k = e.code
      if (modal) {
        const M = modal
        if (k === 'Escape' || (k === 'KeyZ' && (e.ctrlKey || e.metaKey))) cancel()
        else if (k === 'Enter' || k === 'NumpadEnter' || k === 'Space') confirm()
        else if ((k === 'KeyX' || k === 'KeyY' || k === 'KeyZ') && !M.along) {
          const ax = (k === 'KeyX' ? 0 : k === 'KeyY' ? 1 : 2) as 0 | 1 | 2
          M.axis = M.axis === ax ? null : ax
        } else if (/^(Digit|Numpad)[0-9]$/.test(k)) M.typed += k.slice(-1)
        else if (k === 'Period' || k === 'NumpadDecimal') M.typed += M.typed.includes('.') ? '' : '.'
        else if (k === 'Minus' || k === 'NumpadSubtract') M.typed = M.typed.startsWith('-') ? M.typed.slice(1) : '-' + M.typed
        else if (k === 'Backspace') M.typed = M.typed.slice(0, -1)
        else if (k === 'Slash') M.typed += '/'
        else if (k === 'KeyO') md().set({ prop: !md().prop })
        else if (k === 'PageUp' || k === 'PageDown') md().set({ propSize: Math.max(0.1, Math.min(200, md().propSize * (k === 'PageUp' ? 1.25 : 0.8))) })
        else return true
        update(ctx, lastQ, e.ctrlKey, e.shiftKey)
        return true
      }
      if (md().tool === 'knife') {
        if (k === 'Enter' || k === 'NumpadEnter' || k === 'Space') return knifeEnd(true), true
        if (k === 'Escape') {
          // nothing cut yet and the knife is the shelf's tool: put it down
          if (!knife.pts.length && !md().preview && md().shelfTool === 'knife') md().set({ tool: 'select', shelfTool: 'select', status: '', hints: [] })
          else knifeEnd(false)
          return true
        }
      }
      if (md().tool === 'loopcut' && k === 'Escape') {
        // Esc leaves a one-off loop cut; a second Esc (or the first, if it's the shelf's tool) goes back to selecting
        md().set(md().shelfTool === 'loopcut' ? { tool: 'select', shelfTool: 'select' } : { tool: md().shelfTool })
        loopHover = null
        return true
      }
      if (k === 'Tab' && !e.ctrlKey && !e.altKey) {
        md().set({ edit: !md().edit, tool: md().shelfTool, popup: null })
        return true
      }
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
      const open = (kind: PopupKind) => md().set({ popup: { kind, x: lastQ.x, y: lastQ.y } })
      if (k === 'KeyA' && e.shiftKey && !e.ctrlKey) return open('add'), true
      if (k === 'KeyS' && e.shiftKey && !e.ctrlKey) return open('pie-snap'), true
      if (k === 'Backquote') return open('pie-view'), true
      if (k === 'KeyZ' && plain) return open('pie-shade'), true
      if (k === 'KeyW' && plain && edit) return open('context'), true
      if (k === 'KeyN' && plain) return md().set({ panelOpen: !md().panelOpen }), true
      if (k === 'KeyT' && plain) return md().set({ shelfOpen: !md().shelfOpen }), true
      if (k === 'KeyO' && plain && edit) return md().set({ prop: !md().prop }), true
      if (k === 'F9') return md().set({ redoOpen: true, redoPing: Date.now() }), true
      if (k === 'KeyR' && e.shiftKey && !e.ctrlKey) return repeatLast(), true
      if (k === 'KeyH' && edit && !e.ctrlKey) {
        if (e.altKey) revealAll()
        else hideFaces(!e.shiftKey)
        return true
      }
      if (selKey(e, ctx)) return true
      if (opKey(e, ctx)) return true
      if (k === 'Escape' && edit && md().sel.verts.length) {
        md().set({ sel: noSel() })
        return true
      }
      return false
    },
    leave: () => {
      knife.hover = null
      loopHover = null
      hover = null
    },
    draw: (g, ctx) => {
      const m = working()
      if (!m) return
      const dpr = ctx.dpr
      const S = (p: V3) => {
        const s = ctx.toScreen(p)
        return { x: s.x * dpr, y: s.y * dpr }
      }
      // while something moves, it mirrors about where it started
      for (const pl of mirrorPlanes(modal?.base ?? m, edit)) drawMirrorPlane(g, ctx, pl)
      const vis = visibleFaces(ctx)
      const vf = vertexFaces(m)
      const s = md().sel
      const sm = mode()
      const hid = hiddenIdx(m)
      if (edit) {
        // selected faces
        const fsel = new Set(s.faces)
        m.faces.forEach((f, fi) => {
          if (!fsel.has(f.id) || hid.has(fi)) return
          g.beginPath()
          f.loop.forEach((v, k) => {
            const q = S(m.verts[v])
            if (k) g.lineTo(q.x, q.y)
            else g.moveTo(q.x, q.y)
          })
          g.closePath()
          g.fillStyle = vis[fi] ? 'rgba(224,138,20,0.32)' : 'rgba(224,138,20,0.12)'
          g.fill()
        })
        // edges
        const esel = new Set(s.edges)
        const seams = new Set(m.seams ?? [])
        for (const [k, e] of edges(m)) {
          if (hid.size && e.faces.every((fi) => hid.has(fi))) continue
          const front = e.faces.some((fi) => vis[fi])
          const a = S(m.verts[e.a]), b = S(m.verts[e.b])
          g.beginPath()
          g.moveTo(a.x, a.y)
          g.lineTo(b.x, b.y)
          const on = esel.has(k) && (sm !== 'vert' || (s.verts.includes(e.a) && s.verts.includes(e.b)))
          g.strokeStyle = on ? SEL : seams.has(k) ? '#d23c3c' : front ? 'rgba(20,20,20,0.85)' : 'rgba(20,20,20,0.22)'
          g.lineWidth = (on ? 2.6 : seams.has(k) ? 2.6 : 1.3) * dpr
          if (!front) g.setLineDash([4 * dpr, 4 * dpr])
          g.stroke()
          g.setLineDash([])
        }
        // corners
        if (sm === 'vert') {
          const vsel = new Set(s.verts)
          m.verts.forEach((p, i) => {
            const front = vf[i].some((fi) => vis[fi])
            if (hid.size && vf[i].length && vf[i].every((fi) => hid.has(fi))) return
            if (!front && !vsel.has(i)) return
            const q = S(p)
            g.beginPath()
            g.arc(q.x, q.y, (vsel.has(i) ? 4.2 : 3.2) * dpr, 0, Math.PI * 2)
            g.fillStyle = vsel.has(i) ? SEL : '#1d1d1d'
            g.fill()
          })
        }
      }
      if (edit && hover && !modal) {
        g.strokeStyle = '#3d7fd6'
        g.fillStyle = 'rgba(61,127,214,0.16)'
        g.lineWidth = 2.2 * dpr
        if ('face' in hover && m.faces[hover.face]) {
          g.beginPath()
          m.faces[hover.face].loop.forEach((v, k) => {
            const q = S(m.verts[v])
            if (k) g.lineTo(q.x, q.y)
            else g.moveTo(q.x, q.y)
          })
          g.closePath()
          g.fill()
          g.stroke()
        } else if ('edge' in hover) {
          const [a, b] = edgeEnds(hover.edge).map((v) => S(m.verts[v]))
          if (a && b) {
            g.lineWidth = 3.5 * dpr
            g.beginPath()
            g.moveTo(a.x, a.y)
            g.lineTo(b.x, b.y)
            g.stroke()
          }
        } else if ('vert' in hover && m.verts[hover.vert]) {
          const q = S(m.verts[hover.vert])
          g.beginPath()
          g.arc(q.x, q.y, 7 * dpr, 0, Math.PI * 2)
          g.stroke()
        }
      }
      // measurements: the lengths of the selected edges (or of the selected faces' edges)
      if (edit && md().measure) {
        let ks: EdgeKey[] = []
        if (sm === 'face') {
          const fs = m.faces.filter((f) => s.faces.includes(f.id))
          if (fs.length <= 4) ks = [...new Set(fs.flatMap((f) => f.loop.map((v, i) => edgeKey(v, f.loop[(i + 1) % f.loop.length]))))]
        } else if (sm === 'edge') ks = s.edges
        else ks = edgesOfVerts(m, s.verts)
        if (ks.length <= 24)
          for (const k of ks) {
            const [a, b] = edgeEnds(k)
            if (!m.verts[a] || !m.verts[b]) continue
            const mid = S(vlerp(m.verts[a], m.verts[b], 0.5))
            pill(g, inch(Math.hypot(...(vsub(m.verts[a], m.verts[b]) as [number, number, number]))), mid.x, mid.y, dpr)
          }
      }
      // the value of an operation in progress, by the pointer
      if (modal && md().status) {
        const t = md().status.replace(/\s+·.*$/, '')
        g.font = `${11 * dpr}px system-ui, sans-serif`
        const w = g.measureText(t).width
        pill(g, t, (lastQ.x + 18) * dpr + w / 2 + 4 * dpr, (lastQ.y + 22) * dpr, dpr, true)
      }
      // where the selection's action bar sits: just above the selection
      if (opts.anchor) {
        const vs = edit && !modal && !box && !downAt && md().tool !== 'knife' && md().tool !== 'loopcut' ? selVerts(m, s, sm) : []
        if (vs.length) {
          const qs = vs.map((v) => ctx.toScreen(m.verts[v]))
          const x = qs.reduce((a, q) => a + q.x, 0) / qs.length
          const y = Math.min(...qs.map((q) => q.y))
          opts.anchor(x > 0 && x < ctx.w && y > 0 && y < ctx.h + 40 ? { x, y } : null)
        } else opts.anchor(null)
      }
      // the 3D cursor
      {
        const c = S(md().cursor3d)
        g.strokeStyle = '#d9534f'
        g.lineWidth = 1.5 * dpr
        g.setLineDash([3 * dpr, 3 * dpr])
        g.beginPath()
        g.arc(c.x, c.y, 8 * dpr, 0, Math.PI * 2)
        g.stroke()
        g.setLineDash([])
      }
      // the move arrows at the selection
      arrowsAt = []
      const verts = activeVerts(m)
      if (!modal && ['select', 'move', 'rotate', 'scale'].includes(md().tool) && verts.length) {
        const pv = pivotOf(m, verts)
        const p0 = ctx.toScreen(pv)
        AXES.forEach((ax, i) => {
          // a fixed length on screen
          const p1 = ctx.toScreen(vadd(pv, ax))
          const dx = p1.x - p0.x, dy = p1.y - p0.y
          const l = Math.hypot(dx, dy)
          if (l < 3) return
          const b = { x: p0.x + (dx / l) * 55, y: p0.y + (dy / l) * 55 }
          arrowsAt.push({ axis: i, a: { x: p0.x + (dx / l) * 12, y: p0.y + (dy / l) * 12 }, b })
          g.strokeStyle = AXIS_COL[i]
          g.lineWidth = 2.5 * dpr
          g.beginPath()
          g.moveTo(p0.x * dpr, p0.y * dpr)
          g.lineTo(b.x * dpr, b.y * dpr)
          g.stroke()
          g.beginPath()
          const ux = dx / l, uy = dy / l
          g.moveTo((b.x + ux * 9) * dpr, (b.y + uy * 9) * dpr)
          g.lineTo((b.x - uy * 5) * dpr, (b.y + ux * 5) * dpr)
          g.lineTo((b.x + uy * 5) * dpr, (b.y - ux * 5) * dpr)
          g.closePath()
          g.fillStyle = AXIS_COL[i]
          g.fill()
        })
      }
      // a locked axis while moving
      const M = modal as Modal | null
      if (M && (M.axis !== null || M.along)) {
        const dir = M.along ?? AXES[M.axis!]
        const a = S(vadd(M.pivot, vscale(dir, -1000))), b = S(vadd(M.pivot, vscale(dir, 1000)))
        g.strokeStyle = M.along ? '#e08a14' : AXIS_COL[M.axis!]
        g.lineWidth = 1.5 * dpr
        g.beginPath()
        g.moveTo(a.x, a.y)
        g.lineTo(b.x, b.y)
        g.stroke()
      }
      // proportional editing: how far the pull reaches
      if (M && edit && md().prop && M.base === M.before && (M.kind === 'grab' || M.kind === 'rotate' || M.kind === 'scale')) {
        const c = S(M.pivot)
        const r = (md().propSize / inchPerPx(ctx, M.pivot)) * dpr
        g.strokeStyle = 'rgba(40,40,40,0.55)'
        g.lineWidth = 1.2 * dpr
        g.setLineDash([6 * dpr, 4 * dpr])
        g.beginPath()
        g.arc(c.x, c.y, r, 0, Math.PI * 2)
        g.stroke()
        g.setLineDash([])
      }
      // box select
      if (box) {
        g.strokeStyle = '#3d7fd6'
        g.fillStyle = 'rgba(61,127,214,0.1)'
        g.lineWidth = dpr
        g.setLineDash([4 * dpr, 3 * dpr])
        const x = Math.min(box.a.x, box.b.x) * dpr, y = Math.min(box.a.y, box.b.y) * dpr
        g.fillRect(x, y, Math.abs(box.b.x - box.a.x) * dpr, Math.abs(box.b.y - box.a.y) * dpr)
        g.strokeRect(x, y, Math.abs(box.b.x - box.a.x) * dpr, Math.abs(box.b.y - box.a.y) * dpr)
        g.setLineDash([])
      }
      // knife
      if (md().tool === 'knife') {
        const last = knife.pts[knife.pts.length - 1]
        if (last && knife.hover) {
          const a = S(last.pos), b = S(knife.hover.pos)
          g.strokeStyle = '#2c9c4a'
          g.lineWidth = 2 * dpr
          g.setLineDash([5 * dpr, 4 * dpr])
          g.beginPath()
          g.moveTo(a.x, a.y)
          g.lineTo(b.x, b.y)
          g.stroke()
          g.setLineDash([])
        }
        for (const pt of [...knife.pts, ...(knife.hover ? [knife.hover] : [])]) {
          const q = S(pt.pos)
          g.beginPath()
          g.arc(q.x, q.y, 4.5 * dpr, 0, Math.PI * 2)
          g.fillStyle = '#2c9c4a'
          g.fill()
        }
      }
      // loop cut preview
      if (md().tool === 'loopcut' && loopHover) {
        const r = edgeRing(m, loopHover)
        const mids = r.ring.map(([u, v]) => S(vlerp(m.verts[u], m.verts[v], 0.5)))
        g.strokeStyle = '#e6c619'
        g.lineWidth = 2.5 * dpr
        g.beginPath()
        mids.forEach((q, k) => (k ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)))
        if (r.closed) g.closePath()
        g.stroke()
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

/** The mesh's faces as the 3D view shows them in edit mode, with bent ones washed red. */
export function meshDisplay(m: Mesh, tol = 1 / 32, hidden: string[] = [], mods: Modifier[] = []) {
  const hid = new Set(hidden)
  // a hidden face is squashed to a point, so it isn't drawn (the faces keep their places for picking)
  const faces = m.faces.map((f) => {
    const of = faceAsObjectFace(m, f)
    if (!hid.has(f.id)) return of
    const c = vmean(of.xyz)
    return { ...of, net: of.net.map(() => of.net[0]), xyz: of.xyz.map(() => c) }
  })
  // copies made by live modifiers, shown pale after the mesh's own faces
  const ids = new Set(m.faces.map((f) => f.id))
  const ev = mods.some((x) => x.on) ? evalModifiers(m, mods) : null
  const ghosts = ev ? ev.faces.filter((f) => !ids.has(f.id)).map((f) => faceAsObjectFace(ev, f)) : []
  const tints = [...m.faces.map((f) => {
    const ps = faceVerts(m, f)
    const n = vnorm(regionNormalOf(ps))
    const c = vmean(ps)
    return ps.some((p) => Math.abs(vdot(vsub(p, c), n)) > tol) ? '#d23c3c' : null
  }), ...ghosts.map(() => '#9db4d6')]
  return { faces: [...faces, ...ghosts], tints }
}
function regionNormalOf(ps: V3[]): V3 {
  let n: V3 = [0, 0, 0]
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i], b = ps[(i + 1) % ps.length]
    n = vadd(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
  }
  return n
}

export { dissolveEdges, dissolveFaces, dissolveVerts, edgeLoop, faceTo3D }

/** Used by the view's click (no drag) with Alt held. */
export function altClick(p: PointerInfo, ctx: ViewCtx): boolean {
  const m = working()
  if (!m || !useModel.getState().edit) return false
  // nearest edge
  let best: EdgeKey | null = null
  let bd = 12
  const vis = visibleFaces(ctx)
  for (const [k, e] of edges(m)) {
    if (!e.faces.some((fi) => vis[fi])) continue
    const a = ctx.toScreen(m.verts[e.a]), b = ctx.toScreen(m.verts[e.b])
    const d = segDist(p.q, a, b)
    if (d < bd) (bd = d), (best = k)
  }
  if (!best) return false
  const sm = md().selectMode
  const s = md().sel
  if (p.ctrl || sm === 'face') {
    const r = edgeRing(m, best)
    if (sm === 'face') {
      const ids = r.faces.map((fi) => m.faces[fi].id)
      setSel(m, 'face', { faces: p.shift ? [...new Set([...s.faces, ...ids])] : ids })
    } else {
      const ks = r.ring.map(([u, v]) => edgeKey(u, v))
      setSel(m, 'edge', { edges: p.shift ? [...new Set([...s.edges, ...ks])] : ks })
      md().set({ selectMode: 'edge' })
    }
    return true
  }
  const loop = edgeLoop(m, best)
  if (sm === 'edge') setSel(m, 'edge', { edges: p.shift ? [...new Set([...s.edges, ...loop])] : loop })
  else {
    const vs = [...new Set(loop.flatMap(edgeEnds))]
    setSel(m, 'vert', { verts: p.shift ? [...new Set([...s.verts, ...vs])] : vs })
  }
  return true
}

/** H: hide the selected faces (Shift+H: everything else). */
export function hideFaces(selected = true) {
  const m = currentMesh()
  if (!m) return
  const st = useModel.getState()
  const sel = new Set(st.sel.faces)
  const ids = selected ? [...sel] : m.faces.map((f) => f.id).filter((id) => !sel.has(id))
  if (!ids.length) return toast(selected ? 'Select faces to hide (in Faces mode, or select all their corners).' : 'Select the faces to keep.')
  const hidden = [...new Set([...st.hidden, ...ids])]
  st.set({ hidden, sel: selected ? noSel() : st.sel })
}

/** Alt+H: show every hidden face again, selected. */
export function revealAll() {
  const m = currentMesh()
  const st = useModel.getState()
  if (!m || !st.hidden.length) return
  const ids = st.hidden.filter((id) => m.faces.some((f) => f.id === id))
  st.set({ hidden: [], sel: selFrom(m, 'face', { faces: ids }), selectMode: st.selectMode === 'face' ? 'face' : st.selectMode })
}
