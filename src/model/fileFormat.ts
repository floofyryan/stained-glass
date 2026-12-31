/**
 * Backup files. A project file carries the project plus the glass it uses,
 * so it opens on another computer; a backup carries every project and the
 * whole glass library. Imports are checked and filled in with defaults.
 */
import { defaultChecks, defaultLayout, defaultSeams, defaultStructure, uid } from './defaults'
import { FITTING_KINDS, FITTINGS } from '../geometry/fittings'
import { TAPE_RANGE } from '../geometry/seams'
import { edgeShape } from '../geometry/tapeEdge'
import type { TapeEdge } from './types'
import { KINDS } from '../hardware/hardware'
import { isHex } from './solder'
import { BENCH_STEPS, GLASS_TYPES, type BenchStep, type Bar, type CopperLine, type Fitting, type FittingKind, type GlassSheet, type LeadLine, type Body, type Hardware, type Sketch, type SketchCurve, type Mesh, type Modifier, type Object3D, type ObjectFace, type ObjectKind, type ObjectParams, type PanelShape, type PathSeg, type V3, type PaintStroke, type PieceAssignment, type PieceProgress, type Project, type Pt, type SectionBreak, type SectionName, type TraceImage } from './types'

export const FILE_APP = 'glass-studio'
export const FILE_VERSION = 1

export type ProjectFile = { app: typeof FILE_APP; version: number; kind: 'project'; exportedAt: string; project: Project; glass: GlassSheet[] }
export type BackupFile = { app: typeof FILE_APP; version: number; kind: 'backup'; exportedAt: string; projects: Project[]; library: GlassSheet[]; /** the user's own shapes */ shapes?: Motif[] }

/** Lines (with their glass) kept to use again, placed about (0, 0). */
export type Motif = { id: string; name: string; lines: LeadLine[]; glass: Omit<PieceAssignment, 'id'>[]; paint?: Omit<PaintStroke, 'id'>[] }

export function exportProject(project: Project, library: GlassSheet[]): ProjectFile {
  const used = new Set(project.assignments.map((a) => a.glassId).filter(Boolean) as string[])
  // include scraps' parents so the family stays together
  for (const g of library) if (used.has(g.id) && g.parentId) used.add(g.parentId)
  // and the other sheet sizes of the same glass
  for (const g of library) if (!g.isScrap && g.parentId && used.has(g.parentId)) used.add(g.id)
  return { app: FILE_APP, version: FILE_VERSION, kind: 'project', exportedAt: new Date().toISOString(), project, glass: library.filter((g) => used.has(g.id)) }
}

export function exportBackup(projects: Project[], library: GlassSheet[], shapes: Motif[] = []): BackupFile {
  return { app: FILE_APP, version: FILE_VERSION, kind: 'backup', exportedAt: new Date().toISOString(), projects, library, ...(shapes.length ? { shapes } : {}) }
}

export class ImportError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback)
const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback)

function pt(v: unknown): Pt | null {
  if (!isObj(v) || typeof v.x !== 'number' || typeof v.y !== 'number' || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null
  return { x: v.x, y: v.y }
}

function readLine(v: unknown): LeadLine | null {
  if (!isObj(v)) return null
  const p0 = pt(v.p0)
  const p1 = pt(v.p1)
  if (!p0 || !p1) return null
  const out: LeadLine = { id: str(v.id, uid('ln_')), p0, p1 }
  const c1 = pt(v.c1)
  const c2 = pt(v.c2)
  if (c1 && c2) {
    out.c1 = c1
    out.c2 = c2
  }
  if (isObj(v.part) && typeof v.part.of === 'string') {
    const k = num(v.part.k, 0, 0, 1000), n = num(v.part.n, 1, 1, 1000), turn = num(v.part.turn, 0, 0, 1000)
    out.part = { of: v.part.of, k, n, turn, ...(v.part.mirror === true ? { mirror: true } : {}), ...(v.part.join === true ? { join: true } : {}) }
  }
  return out
}

function readCopper(v: unknown): CopperLine | null {
  const l = readLine(v)
  if (!l || !isObj(v)) return null
  const kind = v.kind === 'tape' ? 'tape' : 'wire'
  return { ...l, kind, width: num(v.width, kind === 'tape' ? 3 / 16 : 0.04, 0.005, 3), ...(typeof v.group === 'string' ? { group: v.group } : {}) }
}

function readFitting(v: unknown): Fitting | null {
  if (!isObj(v) || !FITTING_KINDS.includes(v.kind as FittingKind)) return null
  const at = pt(v.at)
  if (!at) return null
  const kind = v.kind as FittingKind
  return { id: str(v.id, uid('ft_')), kind, at, angle: num(v.angle, 0, -360, 360), size: num(v.size, FITTINGS[kind].start, 0.1, 12), ...(kind === 'gem' && /^#[0-9a-f]{6}$/i.test(str(v.color, '')) ? { color: v.color as string } : {}) }
}

export const withoutId = <T extends { id: string }>({ id: _id, ...rest }: T): Omit<T, 'id'> => rest

/** Lines copied to the clipboard or kept as a shape, with their glass. */
export function readClip(v: unknown): { lines: LeadLine[]; glass: Omit<PieceAssignment, 'id'>[]; paint?: Omit<PaintStroke, 'id'>[] } | null {
  if (!isObj(v) || !Array.isArray(v.lines)) return null
  const lines = v.lines.map(readLine).filter((l): l is LeadLine => !!l)
  const glass = (Array.isArray(v.glass) ? v.glass : []).map(readAssignment).filter((a): a is PieceAssignment => !!a)
  const paint = readPaint(v.paint).map(withoutId)
  return lines.length ? { lines, glass: glass.map(withoutId), ...(paint.length ? { paint } : {}) } : null
}

export function readMotifs(v: unknown): Motif[] {
  return (Array.isArray(v) ? v : []).flatMap((m): Motif[] => {
    const clip = readClip(m)
    return clip && isObj(m) ? [{ id: str(m.id, uid('shp_')), name: str(m.name, 'Shape').slice(0, 60), ...clip }] : []
  })
}

function readAssignment(v: unknown): PieceAssignment | null {
  if (!isObj(v)) return null
  const seed = pt(v.seed)
  if (!seed) return null
  const out: PieceAssignment = { id: str(v.id, uid('as_')), seed }
  if (typeof v.glassId === 'string') out.glassId = v.glassId
  if (typeof v.grainAngle === 'number' && Number.isFinite(v.grainAngle)) out.grainAngle = v.grainAngle
  if (v.smallTape === true) out.smallTape = true
  const r = v.ready
  if (isObj(r) && (r.kind === 'bevel' || r.kind === 'jewel' || r.kind === 'nugget')) {
    out.ready = { kind: r.kind, name: str(r.name, r.kind).slice(0, 60), area: num(r.area, 1, 0.01, 10000), color: isHex(r.color) ? r.color : '#eef5f7' }
    delete out.glassId
  }
  return out
}

function readPaint(v: unknown): PaintStroke[] {
  return (Array.isArray(v) ? v : []).flatMap((s): PaintStroke[] => {
    if (!isObj(s) || !Array.isArray(s.pts)) return []
    const pts = s.pts.slice(0, 2000).map(pt).filter((p): p is Pt => !!p)
    return pts.length ? [{ id: str(s.id, uid('pt_')), pts, width: num(s.width, 1 / 16, 0.01, 1) }] : []
  })
}

/** Older projects kept a number, from before stencils were a step: 1 cut, 2 ground, 3 wrapped, 4 soldered. */
export const benchStep = (x: { done?: unknown; stage?: unknown }): BenchStep =>
  BENCH_STEPS.find((s) => s === x.done) ?? BENCH_STEPS[Math.max(1, Math.min(4, Math.round(Number(x.stage) || 1)))]

/** Check and repair one project read from a file. Throws ImportError if it isn't a project at all. */
export function readProject(v: unknown): Project {
  if (!isObj(v)) throw new ImportError('Not a project.')
  if (!Array.isArray(v.lines)) throw new ImportError('The project has no lead lines list.')
  const width = num(v.width, NaN, 0.5, 240)
  const height = num(v.height, NaN, 0.5, 240)
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new ImportError('The project has no panel size.')
  const seams = isObj(v.seams) ? v.seams : {}
  const layout = isObj(v.layout) ? v.layout : {}
  const checks = isObj(v.checks) ? v.checks : {}
  const ds = defaultSeams()
  const dl = defaultLayout()
  const dc = defaultChecks()
  const now = Date.now()
  const p: Project = {
    id: str(v.id, uid('prj_')),
    name: str(v.name, 'Imported panel').slice(0, 200),
    width,
    height,
    lines: v.lines.map(readLine).filter((l): l is LeadLine => !!l),
    assignments: (Array.isArray(v.assignments) ? v.assignments : []).map(readAssignment).filter((a): a is PieceAssignment => !!a),
    seams: {
      method: seams.method === 'came' ? 'came' : 'foil',
      foilGap: num(seams.foilGap, ds.foilGap, 0, 0.5),
      cameHeart: num(seams.cameHeart, ds.cameHeart, 0, 0.5),
      borderInset: num(seams.borderInset, ds.borderInset, 0, 1),
    },
    layout: {
      cuttingRoom: num(layout.cuttingRoom, dl.cuttingRoom, 0, 2),
      edgeTrim: num(layout.edgeTrim, dl.edgeTrim, 0, 2),
      minScrap: num(layout.minScrap, dl.minScrap, 0.1, 24),
      allowRotation: typeof layout.allowRotation === 'boolean' ? layout.allowRotation : dl.allowRotation,
      ...(typeof layout.spare === 'number' && { spare: num(layout.spare, 10, 0, 100) }),
    },
    checks: {
      minArea: num(checks.minArea, dc.minArea, 0, 100),
      minWidth: num(checks.minWidth, dc.minWidth, 0, 10),
      maxCurveDepth: num(checks.maxCurveDepth, dc.maxCurveDepth, 0, 10),
      hingeLength: num(checks.hingeLength, dc.hingeLength!, 0, 240),
    },
    ...(isObj(v.hangers) ? { hangers: { kind: v.hangers.kind === 'chain' ? 'chain' : 'ring', count: Math.round(num(v.hangers.count, 2, 1, 6)), inset: num(v.hangers.inset, 1, 0, 120), size: num(v.hangers.size, 0.5, 0.1, 4) } } : {}),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now),
  }
  // pictures to trace over; older files had a single `trace`
  const rawTraces = Array.isArray(v.traces) ? v.traces : isObj(v.trace) ? [v.trace] : []
  const traces = rawTraces.map((t, i) => readTrace(t, width, i)).filter((t): t is TraceImage => !!t)
  if (traces.length) p.traces = traces
  const shape = readShape(v.shape, width, height)
  if (shape) p.shape = shape
  const copper = (Array.isArray(v.copper) ? v.copper : []).map(readCopper).filter((c): c is CopperLine => !!c)
  if (copper.length) p.copper = copper
  const fittings = (Array.isArray(v.fittings) ? v.fittings : []).map(readFitting).filter((f): f is Fitting => !!f)
  if (fittings.length) p.fittings = fittings
  // problems you chose to leave as they are
  const declined = (Array.isArray(v.declined) ? v.declined : []).filter((k): k is string => typeof k === 'string' && k.length < 200).slice(-500)
  if (declined.length) p.declined = declined
  const tape = seams.tape
  const fits = (t: unknown): t is number => typeof t === 'number' && t >= TAPE_RANGE.min && t <= TAPE_RANGE.max
  if (fits(tape)) p.seams.tape = tape
  if (fits(seams.smallTape)) p.seams.smallTape = seams.smallTape
  const edge = edgeShape(seams.edge as TapeEdge)
  const smallEdge = edgeShape(seams.smallEdge as TapeEdge)
  if (edge) p.seams.edge = edge.id
  if (smallEdge) p.seams.smallEdge = smallEdge.id
  if (isHex(v.solder)) p.solder = v.solder
  if (Array.isArray(v.locked)) {
    const have = new Set(p.lines.map((l) => l.id))
    const locked = v.locked.filter((x): x is string => typeof x === 'string' && have.has(x))
    if (locked.length) p.locked = locked
  }
  const paint = readPaint(v.paint)
  if (paint.length) p.paint = paint
  const progress = (Array.isArray(v.progress) ? v.progress : []).flatMap((x): PieceProgress[] => {
    const seed = isObj(x) ? pt(x.seed) : null
    return seed && isObj(x) ? [{ seed, done: benchStep(x), area: num(x.area, 0, 0, 1e5) }] : []
  })
  if (progress.length) p.progress = progress
  readStructure(v, p)
  return p
}

/** Bars and sections of a large panel. They are optional, so older files simply have none. */
function readStructure(v: Record<string, unknown>, p: Project) {
  const list = (a: unknown) => (Array.isArray(a) ? a.filter(isObj) : [])
  const bars = list(v.bars).flatMap((b): Bar[] => {
    const a = pt(b.a)
    const c = pt(b.b)
    return a && c ? [{ id: str(b.id, uid('bar_')), a, b: c }] : []
  })
  const breaks = list(v.breaks).flatMap((b): SectionBreak[] => {
    const lines = Array.isArray(b.lines) ? b.lines.filter((x): x is string => typeof x === 'string') : []
    return lines.length ? [{ id: str(b.id, uid('brk_')), lines, ...(b.own === true ? { own: true } : {}) }] : []
  })
  const names = list(v.sectionNames).flatMap((s): SectionName[] => {
    const seed = pt(s.seed)
    const name = str(s.name, '').slice(0, 60)
    return seed && name ? [{ id: str(s.id, uid('sec_')), seed, name }] : []
  })
  if (bars.length) p.bars = bars
  if (breaks.length) p.breaks = breaks
  if (names.length) p.sectionNames = names
  if (isObj(v.structure)) {
    const d = defaultStructure()
    p.structure = { maxSide: num(v.structure.maxSide, d.maxSide, 1, 240), maxWeight: num(v.structure.maxWeight, d.maxWeight, 1, 1000) }
  }
}

const SHAPE_KINDS: PanelShape['kind'][] = ['rect', 'rounded', 'oval', 'arch', 'gothic', 'polygon', 'custom']

function readShape(v: unknown, width: number, height: number): PanelShape | undefined {
  if (!isObj(v) || !SHAPE_KINDS.includes(v.kind as PanelShape['kind']) || (v.kind === 'rect' && !isObj(v.object))) return undefined
  if (v.kind === 'rect') {
    // a 3D project with nothing built yet
    const object = readObject(v.object)
    return object && { kind: 'rect', object }
  }
  const s: PanelShape = { kind: v.kind as PanelShape['kind'] }
  const big = Math.max(width, height)
  if (v.radius !== undefined) s.radius = num(v.radius, big / 6, 0, big)
  if (v.rise !== undefined) s.rise = num(v.rise, width / 2, 0.1, 240)
  if (v.sides !== undefined) s.sides = Math.round(num(v.sides, 8, 3, 16))
  if (s.kind === 'custom') {
    const segs = (a: unknown): PathSeg[] =>
      (Array.isArray(a) ? a : []).map(readLine).filter((l): l is LeadLine => !!l).map(({ id: _id, ...seg }) => seg)
    s.path = segs(v.path)
    if (s.path.length < 2) return undefined
    const folds = segs(v.folds)
    if (folds.length) s.folds = folds
    const o = readObject(v.object)
    if (o) s.object = o
  }
  return s
}

const OBJECT_KINDS: ObjectKind[] = ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium', 'custom', 'mesh']

const v3 = (a: unknown): V3 | null => (Array.isArray(a) && a.length === 3 && a.every((x) => typeof x === 'number' && Number.isFinite(x)) ? [a[0], a[1], a[2]] : null)

/** A modelled shape. Anything that doesn't add up (a corner that isn't there) means the file is damaged: undefined. */
export function readMesh(v: unknown): Mesh | undefined {
  if (!isObj(v) || !Array.isArray(v.verts) || !Array.isArray(v.faces)) return undefined
  const verts = v.verts.map(v3)
  if (verts.some((p) => !p)) return undefined
  const faces: Mesh['faces'] = []
  const ids = new Set<string>()
  for (const f of v.faces) {
    if (!isObj(f) || typeof f.id !== 'string' || ids.has(f.id) || !Array.isArray(f.loop) || f.loop.length < 3) return undefined
    if (!f.loop.every((i) => Number.isInteger(i) && i >= 0 && i < verts.length)) return undefined
    ids.add(f.id)
    faces.push({ id: f.id, loop: [...f.loop] as number[], ...(typeof f.name === 'string' ? { name: f.name.slice(0, 60) } : {}), ...(f.open === true ? { open: true } : {}), ...(typeof f.body === 'string' ? { body: f.body } : {}) })
  }
  const keys = (a: unknown) => (Array.isArray(a) ? a.filter((k): k is string => typeof k === 'string' && /^\d+-\d+$/.test(k)) : undefined)
  const out: Mesh = { verts: verts as V3[], faces }
  const seams = keys(v.seams)
  if (seams) out.seams = seams
  if (Array.isArray(v.bodies)) out.bodies = v.bodies.filter((b): b is Body => isObj(b) && typeof b.id === 'string').map((b) => ({ id: b.id, name: str(b.name, 'Part').slice(0, 60), ...(b.hidden === true ? { hidden: true } : {}) }))
  if (Array.isArray(v.sketches)) out.sketches = v.sketches.map(readSketch).filter((s): s is Sketch => !!s)
  if (Array.isArray(v.hardware)) out.hardware = v.hardware.map(readHardware).filter((h): h is Hardware => !!h)
  return out
}

function readHardware(v: unknown): Hardware | null {
  if (!isObj(v) || typeof v.id !== 'string' || !isObj(v.face) || typeof v.face.id !== 'string') return null
  const at = v3(v.face.at), n = v3(v.face.n), p = pt(v.p)
  const kind = KINDS.find((k) => k === v.kind), where = (['edge', 'corner', 'face'] as const).find((k) => k === v.at)
  if (!at || !n || !p || !kind || !where) return null
  const finish = (['brass', 'black', 'silver', 'copper'] as const).find((k) => k === v.finish) ?? 'brass'
  return { id: v.id, kind, at: where, face: { id: v.face.id, at, n }, p, t: num(v.t, 0.5, 0, 1), size: num(v.size, 0.5, 0.05, 48), finish, count: Math.round(num(v.count, 1, 1, 12)), length: num(v.length, 6, 0.5, 240), ...(v.all === true ? { all: true } : {}), ...(v.upright === true ? { upright: true } : {}), ...(v.latch === 'clasp' || v.latch === 'lock' || v.latch === 'knob' ? { latch: v.latch } : {}) }
}

function readCurve(c: unknown, deep = 0): SketchCurve | null {
  if (!isObj(c) || deep > 8) return null
  const at = { x: num(c.x, 0), y: num(c.y, 0) }
  const sides = Math.round(num(c.sides, 6, 1, 64))
  const round = num(c.round, 0, 0) > 0 ? { round: num(c.round, 0, 0), sides: Math.min(16, Math.round(num(c.sides, 3, 1))) } : {}
  const pts = Array.isArray(c.pts) && c.pts.length > 1 && c.pts.every((q) => pt(q)) ? (c.pts.map(pt) as Pt[]) : null
  const a = pt(c.a), b = pt(c.b)
  if (c.kind === 'rect') return { kind: 'rect', ...at, w: num(c.w, 1, 0.001), h: num(c.h, 1, 0.001), ...round }
  if (c.kind === 'poly') return { kind: 'poly', ...at, r: num(c.r, 1, 0.001), sides: Math.max(3, sides), turn: num(c.turn, 0) }
  if (c.kind === 'path') return pts && { kind: 'path', pts, closed: c.closed === true, ...round }
  if (c.kind === 'curve') return pts && { kind: 'curve', pts, closed: c.closed === true, sides }
  if (c.kind === 'arc') return a && b && { kind: 'arc', a, b, bulge: num(c.bulge, 0), sides }
  if (c.kind === 'slot') return a && b && { kind: 'slot', a, b, w: num(c.w, 1, 0.001), sides }
  if (c.kind === 'offset') {
    const of = readCurve(c.of, deep + 1)
    return of && { kind: 'offset', of, d: num(c.d, 0) }
  }
  return null
}

function readSketch(v: unknown): Sketch | null {
  if (!isObj(v) || typeof v.id !== 'string' || !isObj(v.frame) || !isObj(v.curve)) return null
  const [o, u, w, n] = [v.frame.o, v.frame.u, v.frame.v, v.frame.n].map(v3)
  if (!o || !u || !w || !n) return null
  const curve = readCurve(v.curve)
  return curve && { id: v.id, name: str(v.name, 'Drawing').slice(0, 60), frame: { o, u, v: w, n }, curve, ...(v.used === true ? { used: true } : {}), ...(v.guide === true ? { guide: true } : {}) }
}

function readModifier(v: unknown): Modifier | null {
  if (!isObj(v)) return null
  const id = str(v.id, uid('mod_')), on = v.on !== false
  if (v.kind === 'mirror') return { id, kind: 'mirror', on, axis: v.axis === 2 ? 2 : 0, clip: v.clip !== false }
  if (v.kind === 'radial') return { id, kind: 'radial', on, count: Math.round(num(v.count, 6, 2, 64)) }
  if (v.kind === 'linear') return { id, kind: 'linear', on, count: Math.round(num(v.count, 3, 2, 40)), gap: num(v.gap, 0, -240, 240) }
  return null
}

function readObject(v: unknown): Object3D | undefined {
  if (!isObj(v) || !isObj(v.params) || !Array.isArray(v.faces)) return undefined
  const q = v.params
  if (!OBJECT_KINDS.includes(q.kind as ObjectKind)) return undefined
  // custom shapes and models keep their sizes in the footprint or the mesh, so these can be 0
  const least = q.kind === 'custom' || q.kind === 'mesh' ? 0 : 0.1
  const params: ObjectParams = {
    kind: q.kind as ObjectKind,
    width: num(q.width, 4, least, 240),
    depth: num(q.depth, 0, 0, 240),
    height: num(q.height, 4, least, 240),
    sides: Math.round(num(q.sides, 4, 3, 64)),
    topWidth: num(q.topWidth, 0, 0, 240),
    roofHeight: num(q.roofHeight, 0, 0, 240),
    top: q.top === true,
    bottom: q.bottom === true,
  }
  if (Array.isArray(q.footprint)) {
    const fp = q.footprint.slice(0, 64).map(pt)
    if (fp.length >= 3 && fp.every((x) => !!x)) params.footprint = fp as Pt[]
  }
  if (Array.isArray(q.tiers))
    params.tiers = q.tiers
      .slice(0, 64)
      .filter(isObj)
      .map((t) => ({ height: num(t.height, 1, 0, 240), scale: num(t.scale, 1, 0.05, 20), ...(typeof t.twist === 'number' && Number.isFinite(t.twist) ? { twist: t.twist } : {}) }))
  if (params.kind === 'custom' && !params.footprint) return undefined
  if (params.kind === 'mesh') {
    params.mesh = readMesh(q.mesh)
    if (!params.mesh) return undefined
    if (Array.isArray(q.modifiers)) {
      const mods = q.modifiers.map(readModifier).filter((m): m is Modifier => !!m)
      if (mods.length) params.modifiers = mods
    }
  }
  const faces: ObjectFace[] = []
  for (const f of v.faces) {
    if (!isObj(f) || !Array.isArray(f.net) || !Array.isArray(f.xyz) || f.net.length !== f.xyz.length || f.net.length < 3) return undefined
    const net = f.net.map(pt)
    const xyz = f.xyz.map(v3)
    if (net.some((x) => !x) || xyz.some((x) => !x)) return undefined
    faces.push({ name: str(f.name, 'Face').slice(0, 60), net: net as Pt[], xyz: xyz as V3[], ...(typeof f.id === 'string' ? { id: f.id } : {}) })
  }
  return faces.length || params.kind === 'mesh' ? { params, faces } : undefined
}

function readTrace(t: unknown, panelW: number, i: number): TraceImage | null {
  if (!isObj(t) || typeof t.dataUrl !== 'string' || !t.dataUrl.startsWith('data:image/')) return null
  return {
    id: str(t.id, uid('img_')),
    name: str(t.name, `Picture ${i + 1}`).slice(0, 200),
    dataUrl: t.dataUrl,
    x: num(t.x, 0),
    y: num(t.y, 0),
    width: num(t.width, panelW, 0.1),
    aspect: num(t.aspect, 1, 0.01, 100),
    opacity: num(t.opacity, 0.5, 0, 1),
    visible: t.visible !== false,
    locked: t.locked === true,
  }
}

export function readGlass(v: unknown): GlassSheet | null {
  if (!isObj(v) || typeof v.id !== 'string') return null
  const type = (GLASS_TYPES as readonly string[]).includes(v.type as string) ? (v.type as GlassSheet['type']) : 'cathedral'
  const grain = v.grain === 'horizontal' || v.grain === 'vertical' ? v.grain : 'none'
  const g: GlassSheet = {
    id: v.id,
    name: str(v.name, 'Glass').slice(0, 120),
    color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : '#cccccc',
    type,
    width: num(v.width, 4, 0.25, 240),
    height: num(v.height, 6, 0.25, 240),
    quantity: Math.round(num(v.quantity, 1, 0, 9999)),
    grain,
  }
  if (typeof v.photo === 'string' && v.photo.startsWith('data:image/')) g.photo = v.photo
  if (v.isScrap === true) g.isScrap = true
  if (typeof v.parentId === 'string') g.parentId = v.parentId
  if (typeof v.notes === 'string') g.notes = v.notes.slice(0, 2000)
  if (typeof v.price === 'number' && Number.isFinite(v.price) && v.price >= 0) g.price = v.price
  return g
}

export type ImportResult = { kind: 'project'; project: Project; glass: GlassSheet[] } | { kind: 'backup'; projects: Project[]; library: GlassSheet[]; shapes?: Motif[] }

/** Parse a file's text. Accepts project files, backups, and a bare project object. */
export function parseImport(text: string): ImportResult {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new ImportError("This file isn't a Glass Studio file (it isn't valid JSON).")
  }
  if (!isObj(data)) throw new ImportError("This file isn't a Glass Studio file.")
  if (data.app === FILE_APP && typeof data.version === 'number' && data.version > FILE_VERSION) throw new ImportError('This file was made by a newer version of Glass Studio.')
  const glassList = (v: unknown) => (Array.isArray(v) ? v.map(readGlass).filter((g): g is GlassSheet => !!g) : [])
  if (data.kind === 'backup') {
    if (!Array.isArray(data.projects)) throw new ImportError('The backup has no projects list.')
    const projects: Project[] = []
    for (const p of data.projects) {
      try {
        projects.push(readProject(p))
      } catch {
        /* skip broken entries */
      }
    }
    const shapes = readMotifs(data.shapes)
    return { kind: 'backup', projects, library: glassList(data.library), ...(shapes.length ? { shapes } : {}) }
  }
  if (data.kind === 'project') return { kind: 'project', project: readProject(data.project), glass: glassList(data.glass) }
  if (Array.isArray(data.lines)) return { kind: 'project', project: readProject(data), glass: [] }
  throw new ImportError("This file isn't a Glass Studio project or backup.")
}

/** Add glass from a project file that the library doesn't have yet (matched by id). */
export function mergeGlass(library: GlassSheet[], glass: GlassSheet[]): GlassSheet[] {
  const have = new Set(library.map((g) => g.id))
  return [...library, ...glass.filter((g) => !have.has(g.id))]
}

/** An imported project keeps its id unless that id is taken, then it becomes a copy. */
export function claimProjectId(p: Project, existingIds: Set<string>): Project {
  if (!existingIds.has(p.id)) return p
  return { ...p, id: uid('prj_'), name: `${p.name} (imported)` }
}
