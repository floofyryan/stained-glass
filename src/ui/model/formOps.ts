/**
 * Commands that make a step from what's selected. The tool in the view handles
 * the ones that follow the pointer; the rest run at once and show their card.
 */
import { featureName } from '../../features/describe'
import { bodyId, bodyIds, bodyName, refEdge, refFace } from '../../features/refs'
import { curvePoints, isClosedCurve, mirrorCurve } from '../../features/curves'
import { facesInPlane, findRegion, refRegion, segmentsIn } from '../../features/regions'
import { faceFrame, to2, to3 } from '../../features/frame'
import { pointInPolygon } from '../../geometry/polygon'
import { drawnRegions } from './tools/plane'
import type { FeatureBody, RegionRef } from '../../features/types'
import { doorsOf, newDoor } from '../../hardware/hardware'
import { basisIdx } from '../../geometry/object3d'
import { edgeEnds, edges, faceVerts, meshBounds } from '../../mesh/mesh'
import { edgesOfVerts, moveVerts, resizeMesh, noSel, selFrom } from '../../mesh/ops'
import { newell, vadd, vdist, vdot, vnorm, vscale, vsub } from '../../mesh/v3'
import type { HardwareFinish, LeadLine, Mesh, Pt, Sketch, SketchCurve, V3 } from '../../model/types'
import { commitMesh, currentMesh, runOp, useModel } from '../../store/model'
import { begin, make, openStep } from '../../store/session'
import { newLineId, useStore } from '../../store/store'

const md = () => useModel.getState()
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))

let handler: ((id: string) => boolean) | null = null
/** The view's tool takes commands that follow the pointer. */
export const setCommander = (fn: ((id: string) => boolean) | null) => void (handler = fn)
/** Run a command by its id, as its key would. */
export function command(id: string) {
  document.querySelector<HTMLCanvasElement>('.model-viewport .viewer3d-canvas')?.focus()
  if (!md().edit) md().set({ edit: true })
  handler?.(id)
}

export const selectedFaces = (m: Mesh) => m.faces.filter((f) => md().sel.faces.includes(f.id))

/** The faces a pull works on: only when faces, not edges or corners, are what's selected. */
export const facesChosen = () => (md().selectMode === 'face' ? md().sel.faces : [])

/** Pick a piece of hardware and show its card. */
export function pickHardware(id: string) {
  const step = useStore.getState().steps.find((x) => x.edit?.kind === 'feature' && x.edit.feature.key === id)
  md().set({ sel: noSel(), body: null, session: null })
  if (step) openStep(step.id)
  md().set({ hw: id })
}

/** Swing a lid or door open, or shut. */
export function swingDoor(id: string) {
  const from = md().ajar[id] ?? 0, to = from > 50 ? 0 : 105
  const t0 = performance.now()
  if (md().sel.verts.length) pickHardware(id)
  const step = () => {
    const t = Math.min(1, (performance.now() - t0) / 420), k = t * t * (3 - 2 * t)
    md().set({ ajar: { ...md().ajar, [id]: from + (to - from) * k } })
    if (t < 1) requestAnimationFrame(step)
  }
  step()
}
/** Make the piece of glass picked open: hinges on one side, a clasp on the other. An area drawn on a face is cut out first. */
export function makeDoor(finish: HardwareFinish): boolean {
  const s = md()
  let m = currentMesh()
  if (!m) return false
  let face = s.selectMode === 'face' && s.body === null && s.sel.faces.length === 1 ? m.faces.find((f) => f.id === s.sel.faces[0]) : undefined
  if (s.regions.length === 1) {
    const r = findRegion(m, s.regions[0])
    if ('error' in r) return toast(r.error), true
    const at = to3(r.frame, r.at)
    const under = (x: Mesh) => x.faces.find((f) => {
      const fr = faceFrame(x, f)
      return vdot(fr.n, r.frame.n) > 1 - 1e-6 && Math.abs(vdot(vsub(at, fr.o), fr.n)) < 2e-3 && pointInPolygon(to2(fr, at), faceVerts(x, f).map((p) => to2(fr, p)))
    })
    const whole = under(m)
    if (!whole || whole.open) return toast('Draw the door on a face with glass.'), true
    if (!make({ kind: 'imprint', regions: s.regions, sketches: [], as: 'cut' })) return true
    m = currentMesh()!
    face = under(m)
  }
  if (!face) return false
  if (face.open) return toast('There’s no glass there. Put the glass back first.'), true
  const had = doorsOf(m).find((d) => d.face === face!.id)
  if (had) return pickHardware(had.h.id), true
  if (!make({ kind: 'hardware', item: newDoor(m, face, finish) })) return true
  const id = md().session!.feature.key
  pickHardware(id)
  swingDoor(id)
  return true
}

export function selectBody(id: string | null) {
  const m = currentMesh()
  if (!m || id === null) return md().set({ sel: noSel(), body: null })
  md().set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: m.faces.filter((f) => bodyId(f) === id).map((f) => f.id) }), body: id })
}

/** Lines or areas picked, as the drawings they come from. */
const drawings = () => [...new Set([...md().curves, ...md().regions.flatMap((r) => r.curves)])].filter((c) => c !== 'edge')

/** Select drawings: the area inside each closed one, ready to pull, or the lines. */
export function pickDrawn(keys: string[]) {
  const m = currentMesh()
  if (!m) return
  const regions: RegionRef[] = [], curves: string[] = []
  for (const key of keys) {
    const s = m.sketches?.find((x) => x.id === key)
    if (!s) continue
    const ring = isClosedCurve(s.curve) && !s.guide ? curvePoints(s.curve) : []
    const mine = drawnRegions(m).filter((r) => r.curves.includes(key) && pointInPolygon(to2(s.frame, to3(r.frame, r.at)), ring)).sort((a, b) => a.area - b.area)
    if (mine.length) regions.push(refRegion(mine[0], m.sketches!))
    else curves.push(key)
  }
  md().set({ sel: noSel(), body: null, regions, curves: regions.length ? [] : curves })
}
const picked = () => {
  const ids = drawings()
  const list = (currentMesh()?.sketches ?? []).filter((s) => ids.includes(s.id))
  if (!list.length) toast('Pick something you’ve drawn first.')
  return list
}
/** The face a drawing lies on, if it was drawn from its middle. */
const faceUnder = (m: Mesh, s: Sketch) => {
  const i = facesInPlane(m, s.frame).find((i) => vdist(faceFrame(m, m.faces[i]).o, s.frame.o) < 1e-3)
  return i === undefined ? null : refFace(m, m.faces[i])
}
const redraw = (s: Sketch, curve: SketchCurve) => {
  const ok = make({ kind: 'sketch', on: faceUnder(currentMesh()!, s), sketch: { name: s.name, frame: s.frame, curve, ...(s.guide ? { guide: true } : {}) } })
  return ok ? md().session!.feature.key : null
}
/** The same outline inside itself (or a line beside itself); the card changes how far. */
export function offsetDrawing() {
  const list = picked()
  const keys = list.map((s) => {
    const ps = curvePoints(s.curve)
    const size = Math.min(...(['x', 'y'] as const).map((k) => Math.max(...ps.map((p) => p[k])) - Math.min(...ps.map((p) => p[k]))))
    const d = isClosedCurve(s.curve) ? -Math.min(0.5, Math.max(1 / 16, Math.round(size) / 8)) : 0.5
    return redraw(s, { kind: 'offset', of: s.curve, d })
  }).filter((k): k is string => !!k)
  if (keys.length) pickDrawn(keys)
}
export function mirrorDrawing(way: 'x' | 'y') {
  const list = picked()
  const keys = list.map((s) => {
    const curve = mirrorCurve(s.curve, way)
    const a = curvePoints(s.curve), b = curvePoints(curve)
    if (b.every((p) => a.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-3))) return toast('That already looks the same both ways: it’s on the middle of the face.'), null
    return redraw(s, curve)
  }).filter((k): k is string => !!k)
  if (keys.length) md().set({ session: null }), pickDrawn([...list.map((s) => s.id), ...keys])
}

export function glassCut() {
  const s = md()
  if (!s.regions.length && !s.curves.length) return toast('Pick a line or an area you’ve drawn on a face.')
  make({ kind: 'imprint', regions: s.regions, sketches: s.curves, as: 'cut' })
}
export function opening() {
  const s = md()
  if (!s.regions.length) return toast('Pick a closed area drawn on a face.')
  make({ kind: 'imprint', regions: s.regions, sketches: [], as: 'opening' })
}
export function noGlass(open: boolean) {
  const m = currentMesh()
  if (!m) return
  const fs = selectedFaces(m)
  if (!fs.length) return toast('Select faces first.')
  make({ kind: 'open', faces: fs.map((f) => refFace(m, f)), open })
}

/** Drawn lines become lead lines on the glass, without cutting the model's faces. */
export function toLead() {
  const m = currentMesh()
  const o = useStore.getState().project.shape?.object
  const ids = drawings()
  const sk = (m?.sketches ?? []).filter((s) => ids.includes(s.id))
  if (!m || !o || !sk.length) return toast('Pick a line you’ve drawn on a face.')
  const lines: LeadLine[] = []
  for (const of of o.faces) {
    const face = m.faces.find((f) => f.id === of.id)
    if (!face) continue
    const fr = faceFrame(m, face)
    for (const s of sk) {
      if (vdot(s.frame.n, fr.n) < 1 - 1e-6 || Math.abs(vdot(vsub(s.frame.o, fr.o), fr.n)) > 2e-3) continue
      const [i, j, k] = basisIdx(of.net)
      const [A, B, C] = [of.xyz[i], of.xyz[j], of.xyz[k]]
      const e = vsub(B, A), g = vsub(C, A)
      const net = (p: V3): Pt => {
        const d = vsub(p, A)
        const ee = vdot(e, e), eg = vdot(e, g), gg = vdot(g, g), de = vdot(d, e), dg = vdot(d, g)
        const den = ee * gg - eg * eg
        const a = (de * gg - dg * eg) / den, b = (dg * ee - de * eg) / den
        const [P, Q, R] = [of.net[i], of.net[j], of.net[k]]
        return { x: P.x + a * (Q.x - P.x) + b * (R.x - P.x), y: P.y + a * (Q.y - P.y) + b * (R.y - P.y) }
      }
      for (const [a, b] of segmentsIn(fr, s)) for (const [p, q] of insideOf(faceVerts(m, face).map((x) => ({ x: vdot(vsub(x, fr.o), fr.u), y: vdot(vsub(x, fr.o), fr.v) })), a, b)) lines.push({ id: newLineId(), p0: net(to3(fr, p)), p1: net(to3(fr, q)) })
    }
  }
  if (!lines.length) return toast('That drawing isn’t on a face, so it can’t be lead.')
  useStore.getState().addLines(lines)
  make({ kind: 'erase', sketches: ids })
  md().set({ session: null })
  toast(`${lines.length} lead line${lines.length === 1 ? '' : 's'} added. See them under Design.`)
}
/** The parts of a line inside a face. */
function insideOf(poly: Pt[], a: Pt, b: Pt): [Pt, Pt][] {
  const ts = [0, 1]
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const d = { x: b.x - a.x, y: b.y - a.y }, e = { x: q.x - p.x, y: q.y - p.y }
    const den = d.x * e.y - d.y * e.x
    if (Math.abs(den) < 1e-12) return
    const t = ((p.x - a.x) * e.y - (p.y - a.y) * e.x) / den, s = ((p.x - a.x) * d.y - (p.y - a.y) * d.x) / den
    if (t > 0 && t < 1 && s > -1e-9 && s < 1 + 1e-9) ts.push(t)
  })
  ts.sort((x, y) => x - y)
  const at = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  const out: [Pt, Pt][] = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-6) continue
    const mid = at((ts[i] + ts[i + 1]) / 2)
    let odd = false
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) if (poly[k].y > mid.y !== poly[j].y > mid.y && mid.x < ((poly[j].x - poly[k].x) * (mid.y - poly[k].y)) / (poly[j].y - poly[k].y) + poly[k].x) odd = !odd
    if (odd) out.push([at(ts[i]), at(ts[i + 1])])
  }
  return out
}

export function loft() {
  const r = md().regions
  if (r.length !== 2) return toast('Pick two drawn areas (Shift-click the second). To draw above something, set the drawing’s Height on its card.')
  make({ kind: 'loft', a: r[0], b: r[1], op: 'auto' })
}
export function revolve() {
  const r = md().regions
  if (r.length !== 1) return toast('Pick one drawn area: half of the outline of a turned shape. Look from the front to draw upright.')
  make({ kind: 'revolve', region: r[0], axis: 'left', sides: 8, op: 'auto' })
}

/** The step to repeat: the one whose card is open, or the one that made the selected faces; null for the whole model. */
function sourceStep(): string | null {
  const st = useStore.getState()
  const done = st.steps.slice(0, st.cursor).filter((s) => s.edit?.kind === 'feature' && ['pull', 'shape', 'loft', 'revolve', 'bevel'].includes(s.edit.feature.kind) && !s.problem)
  const keyOf = (s: (typeof done)[number]) => (s.edit?.kind === 'feature' ? s.edit.feature.key : '')
  const card = md().session
  if (card && !card.live && done.some((s) => keyOf(s) === card.feature.key)) return card.feature.key
  const ids = facesChosen()
  if (md().body !== null || !ids.length) return null
  const hit = done.map(keyOf).filter((k) => ids.every((id) => id.startsWith(`${k}.`) || id.startsWith(`${k}g`)))
  return hit[hit.length - 1] ?? null
}
export function repeat(how: 'row' | 'round' | 'mirror') {
  const of = sourceStep()
  const src = of && useStore.getState().steps.find((s) => s.edit?.kind === 'feature' && s.edit.feature.key === of)
  const m = currentMesh()
  if (!m?.faces.length) return toast('There is nothing to repeat yet.')
  const drawnOnWall = src && src.edit?.kind === 'feature' && src.edit.feature.kind === 'pull' && !!src.edit.feature.regions?.length
  // with several parts, only the one picked is copied, not what it sits on
  const s = md()
  const face = m.faces.find((x) => s.sel.faces.includes(x.id))
  const part = !of && bodyIds(m).length > 1 ? (s.body ?? (s.selectMode === 'face' && face ? bodyId(face) : undefined)) : undefined
  // far enough apart that the copies clear each other
  let spacing = part !== undefined ? 1 : 0
  if (of) {
    const own = m.faces.filter((x) => x.id.startsWith(`${of}.`)).flatMap((x) => faceVerts(m, x))
    const made = src && src.edit?.kind === 'feature' ? src.edit.feature : null
    const sk = made?.kind === 'pull' ? m.sketches?.find((x) => x.id === made.regions?.[0]?.sketch) : undefined
    const at = own.map((p) => (drawnOnWall && sk ? vdot(p, sk.frame.u) : p[0]))
    spacing = at.length ? Math.max(2, Math.ceil((Math.max(...at) - Math.min(...at) + 1) * 4 - 1e-6) / 4) : 2
  }
  const f: FeatureBody = { kind: 'repeat', of, how, axis: how === 'round' ? 1 : how === 'row' && drawnOnWall ? 'u' : 0, count: how === 'round' ? 4 : how === 'mirror' ? 2 : 3, gap: spacing, roll: false, ...(part !== undefined ? { part } : {}) }
  if (make(f) && of) toast(`Repeating: ${src && src.edit?.kind === 'feature' ? featureName(src.edit.feature) : 'that step'}. Change how on the card.`)
}

/** Delete: faces lose their glass, drawings go, a whole part goes; corners and edges are merged away. Returns false if it's for the point tools. */
export function remove(): boolean {
  const s = md()
  const m = currentMesh()
  if (!m) return true
  if (s.hw) {
    make({ kind: 'unhardware', ids: [s.hw] })
    md().set({ session: null, hw: null })
  } else if (s.regions.length || s.curves.length) {
    make({ kind: 'erase', sketches: drawings() })
    md().set({ session: null })
  } else if (s.body !== null) make({ kind: 'remove', body: s.body }) && md().set({ session: null })
  else if (facesChosen().length && !s.points) noGlass(true)
  else return false
  return true
}

export function bevelEdges(): boolean {
  const m = currentMesh()
  const s = md().sel
  if (!m) return false
  const E = edges(m)
  // a face's own edges, but not lines inside a flat area
  const ks = (md().selectMode === 'face' ? edgesOfVerts(m, m.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop)) : s.edges).filter((k) => {
    const e = E.get(k)
    return e?.faces.length === 2 && vdot(newell(faceVerts(m, m.faces[e.faces[0]])), newell(faceVerts(m, m.faces[e.faces[1]]))) < 1 - 1e-6
  })
  if (!ks.length) {
    toast('There is no corner here to bevel: pick an edge where two faces meet at an angle.')
    return false
  }
  return begin({ kind: 'bevel', edges: ks.map((k) => refEdge(m, k)), w: 0.25 })
}

export function combineParts(op: 'join' | 'cut' | 'intersect', target?: string, tool?: string) {
  const m = currentMesh()
  if (!m) return
  const ids = bodyIds(m)
  if (ids.length < 2) return toast('There is only one part. Shapes that touch are joined as you add them; choose Separate part on the card to keep one apart.')
  const a = target ?? md().body ?? ids[0]
  const b = tool ?? ids.find((x) => x !== a)!
  make({ kind: 'combine', target: a, tools: [b], op, keep: false })
}
export const partName = (id: string) => bodyName(currentMesh()!, id)

/** Give an edge a new length. end: which end moves; both share it. */
export function setLength(key: string, len: number, end: 'a' | 'b' | 'both') {
  const m = currentMesh()
  if (!m) return
  const [a, b] = edgeEnds(key)
  const L = vdist(m.verts[a], m.verts[b])
  if (!(len > 0.01) || Math.abs(len - L) < 1e-6) return
  const dir = vnorm(vsub(m.verts[b], m.verts[a]))
  const grow = len - L
  // the flat face across each end, if there is one, is pulled so everything stays flat
  const cap = (v: number, n: V3) => m.faces.find((f) => f.loop.includes(v) && vdot(newell(faceVerts(m, f)), n) > 1 - 1e-6)
  const ends: [number, V3, number][] = end === 'a' ? [[a, vscale(dir, -1), grow]] : end === 'b' ? [[b, dir, grow]] : [[a, vscale(dir, -1), grow / 2], [b, dir, grow / 2]]
  const caps = ends.map(([v, n]) => cap(v, n))
  if (caps.every((c) => c)) {
    make({ kind: 'pull', faces: caps.map((c) => refFace(m, c!)), d: ends[0][2], extent: { to: 'distance' }, op: 'auto', seam: false })
    return
  }
  // otherwise the corners at that end move together with any level with them
  let out = m
  for (const [v, n, d] of ends) {
    const h = vdot(m.verts[v], n)
    const top = Math.max(...m.verts.map((p) => vdot(p, n)))
    const vs = Math.abs(h - top) < 1e-4 ? m.verts.map((p, i) => (Math.abs(vdot(p, n) - h) < 1e-4 ? i : -1)).filter((i) => i >= 0) : [v]
    out = moveVerts(out, vs, (p) => vadd(p, vscale(n, d)))
  }
  commitMesh(out, 'Length')
}

export const wholeSize = (m: Mesh) => {
  const b = meshBounds(m)
  return [0, 1, 2].map((k) => b.max[k] - b.min[k])
}

/** The whole shape with one size changed. end: which end moves (-1, 1), or 0 to keep its middle (and its floor). every: the other sizes go with it. */
export function resized(m: Mesh, axis: number, v: number, end: -1 | 0 | 1, every = false): Mesh {
  const b = meshBounds(m), was = b.max[axis] - b.min[axis]
  if (!(was > 1e-6) || !(v > 0)) return m
  const k = v / was
  const { mesh } = resizeMesh(m, b, [0, 1, 2].map((i) => (every || i === axis ? k : 1)) as V3)
  // slide it back so the other end stays where it was
  const now = meshBounds(mesh), shift = end === 0 ? 0 : end > 0 ? b.min[axis] - now.min[axis] : b.max[axis] - now.max[axis]
  return Math.abs(shift) < 1e-9 ? mesh : { ...mesh, verts: mesh.verts.map((p) => p.map((x, i) => (i === axis ? x + shift : x)) as V3) }
}
export function resizeWhole(axis: number, v: number, end: -1 | 0 | 1, every = false) {
  runOp('Resize', (m) => ({ mesh: resized(m, axis, v, end, every), sel: noSel() }), undefined, 'stretch')
}
