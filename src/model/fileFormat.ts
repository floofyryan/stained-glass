/**
 * Backup files. A project file carries the project plus the glass it uses,
 * so it opens on another computer; a backup carries every project and the
 * whole glass library. Imports are checked and filled in with defaults.
 */
import { defaultChecks, defaultLayout, defaultSeams, uid } from './defaults'
import { defaultWorkshop, JIG_MAX, JIG_MIN, type SizeLimit, type Workshop } from './workshop'
import { COPPER_SIZES } from '../geometry/copper'
import { FITTING_KINDS, FITTINGS } from '../geometry/fittings'
import { GLASS_TYPES, type CheckSettings, type CopperKind, type CopperLine, type Fitting, type FittingKind, type GlassSheet, type LayoutSettings, type LeadLine, type Mesh, type MeshFace, type Modifier, type Object3D, type ObjectFace, type ObjectKind, type ObjectParams, type PanelShape, type PathSeg, type V3, type PieceAssignment, type Project, type Pt, type SeamSettings, type TraceImage } from './types'

export const FILE_APP = 'glass-studio'
export const FILE_VERSION = 1

export type ProjectFile = { app: typeof FILE_APP; version: number; kind: 'project'; exportedAt: string; project: Project; glass: GlassSheet[] }
export type BackupFile = { app: typeof FILE_APP; version: number; kind: 'backup'; exportedAt: string; projects: Project[]; library: GlassSheet[]; /** absent in backups from before there were settings */ workshop?: Workshop }

export function exportProject(project: Project, library: GlassSheet[]): ProjectFile {
  const used = new Set(project.assignments.map((a) => a.glassId).filter(Boolean) as string[])
  // include scraps' parents so the family stays together
  for (const g of library) if (used.has(g.id) && g.parentId) used.add(g.parentId)
  return { app: FILE_APP, version: FILE_VERSION, kind: 'project', exportedAt: new Date().toISOString(), project, glass: library.filter((g) => used.has(g.id)) }
}

export function exportBackup(projects: Project[], library: GlassSheet[], workshop: Workshop): BackupFile {
  return { app: FILE_APP, version: FILE_VERSION, kind: 'backup', exportedAt: new Date().toISOString(), projects, library, workshop }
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

function readAssignment(v: unknown): PieceAssignment | null {
  if (!isObj(v)) return null
  const seed = pt(v.seed)
  if (!seed) return null
  const out: PieceAssignment = { id: str(v.id, uid('as_')), seed }
  if (typeof v.glassId === 'string') out.glassId = v.glassId
  if (typeof v.grainAngle === 'number' && Number.isFinite(v.grainAngle)) out.grainAngle = v.grainAngle
  return out
}

function readSeams(v: unknown): SeamSettings {
  const s = isObj(v) ? v : {}
  const d = defaultSeams()
  return {
    method: s.method === 'came' ? 'came' : 'foil',
    foilGap: num(s.foilGap, d.foilGap, 0, 0.5),
    cameHeart: num(s.cameHeart, d.cameHeart, 0, 0.5),
    borderInset: num(s.borderInset, d.borderInset, 0, 1),
  }
}

function readLayout(v: unknown): LayoutSettings {
  const l = isObj(v) ? v : {}
  const d = defaultLayout()
  return {
    cuttingRoom: num(l.cuttingRoom, d.cuttingRoom, 0, 2),
    edgeTrim: num(l.edgeTrim, d.edgeTrim, 0, 2),
    minScrap: num(l.minScrap, d.minScrap, 0.1, 24),
    allowRotation: typeof l.allowRotation === 'boolean' ? l.allowRotation : d.allowRotation,
  }
}

function readChecks(v: unknown): CheckSettings {
  const c = isObj(v) ? v : {}
  const d = defaultChecks()
  return {
    minArea: num(c.minArea, d.minArea, 0, 100),
    minWidth: num(c.minWidth, d.minWidth, 0, 10),
    maxCurveDepth: num(c.maxCurveDepth, d.maxCurveDepth, 0, 10),
    hingeLength: num(c.hingeLength, d.hingeLength!, 0, 240),
  }
}

/** Your workshop settings; anything missing or broken goes back to the usual. */
export function readWorkshop(v: unknown): Workshop {
  const d = defaultWorkshop()
  if (!isObj(v)) return d
  const flag = (x: unknown, fallback: boolean) => (typeof x === 'boolean' ? x : fallback)
  const limit = (x: unknown): SizeLimit | null => (isObj(x) && typeof x.width === 'number' && typeof x.height === 'number' ? { width: num(x.width, 12, 0.5, 240), height: num(x.height, 12, 0.5, 240) } : null)
  const angles = (Array.isArray(v.jigs) ? v.jigs : []).filter((a): a is number => typeof a === 'number' && a >= JIG_MIN && a <= JIG_MAX)
  const range = isObj(v.adjustable) ? [num(v.adjustable.from, JIG_MIN, JIG_MIN, JIG_MAX), num(v.adjustable.to, JIG_MAX, JIG_MIN, JIG_MAX)].sort((a, b) => a - b) : null
  const copper = isObj(v.copper) ? v.copper : {}
  const sizes = (kind: CopperKind) => {
    const have = copper[kind]
    return Array.isArray(have) ? COPPER_SIZES[kind].map((s) => s.width).filter((w) => have.includes(w)) : d.copper[kind]
  }
  const print = isObj(v.print) ? v.print : {}
  return {
    jigs: [...new Set(angles)].sort((a, b) => a - b).slice(0, 60),
    adjustable: range && { from: range[0], to: range[1] },
    play: num(v.play, d.play, 0, 15),
    maxPiece: limit(v.maxPiece),
    checks: readChecks(v.checks),
    saw: flag(v.saw, d.saw),
    minJoint: num(v.minJoint, d.minJoint, 0, 90),
    maxPanel: limit(v.maxPanel),
    copper: { wire: sizes('wire'), tape: sizes('tape') },
    print: {
      paper: str(print.paper, d.print.paper).slice(0, 40),
      overlap: num(print.overlap, d.print.overlap, 0.25, 1.5),
      glassNames: flag(print.glassNames, d.print.glassNames),
      grain: flag(print.grain, d.print.grain),
      tint: flag(print.tint, d.print.tint),
    },
    seams: readSeams(v.seams),
    layout: readLayout(v.layout),
  }
}

/** Check and repair one project read from a file. Throws ImportError if it isn't a project at all. */
export function readProject(v: unknown): Project {
  if (!isObj(v)) throw new ImportError('Not a project.')
  if (!Array.isArray(v.lines)) throw new ImportError('The project has no lead lines list.')
  const width = num(v.width, NaN, 0.5, 240)
  const height = num(v.height, NaN, 0.5, 240)
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new ImportError('The project has no panel size.')
  const now = Date.now()
  const p: Project = {
    id: str(v.id, uid('prj_')),
    name: str(v.name, 'Imported panel').slice(0, 200),
    width,
    height,
    lines: v.lines.map(readLine).filter((l): l is LeadLine => !!l),
    assignments: (Array.isArray(v.assignments) ? v.assignments : []).map(readAssignment).filter((a): a is PieceAssignment => !!a),
    seams: readSeams(v.seams),
    layout: readLayout(v.layout),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now),
  }
  // older versions put the usual limits in every project; only limits somebody changed are the project's own
  if (isObj(v.checks)) {
    const checks = readChecks(v.checks)
    if (v.checks.own === true || JSON.stringify(checks) !== JSON.stringify(readChecks({}))) p.checks = { ...checks, own: true }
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
  return p
}

const SHAPE_KINDS: PanelShape['kind'][] = ['rect', 'rounded', 'oval', 'arch', 'gothic', 'polygon', 'custom']

function readShape(v: unknown, width: number, height: number): PanelShape | undefined {
  if (!isObj(v) || !SHAPE_KINDS.includes(v.kind as PanelShape['kind']) || v.kind === 'rect') return undefined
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

/** The modelled shape of a Model-step object. Undefined if any corner or face in it is broken. */
function readMesh(v: unknown): Mesh | undefined {
  if (!isObj(v) || !Array.isArray(v.verts) || !Array.isArray(v.faces)) return undefined
  const verts = v.verts.map(v3)
  if (verts.some((x) => !x)) return undefined
  const faces: MeshFace[] = []
  const ids = new Set<string>()
  for (const f of v.faces) {
    if (!isObj(f) || typeof f.id !== 'string' || ids.has(f.id) || !Array.isArray(f.loop) || f.loop.length < 3) return undefined
    if (!f.loop.every((i) => Number.isInteger(i) && i >= 0 && i < verts.length)) return undefined
    ids.add(f.id)
    const face: MeshFace = { id: f.id, loop: [...f.loop] as number[] }
    if (typeof f.name === 'string') face.name = f.name.slice(0, 60)
    faces.push(face)
  }
  if (!faces.length) return undefined
  const m: Mesh = { verts: verts as V3[], faces }
  if (Array.isArray(v.seams)) m.seams = v.seams.filter((s): s is string => typeof s === 'string' && /^\d+-\d+$/.test(s))
  return m
}

function readModifier(v: unknown): Modifier | null {
  if (!isObj(v) || typeof v.id !== 'string') return null
  const base = { id: v.id, on: v.on !== false }
  if (v.kind === 'mirror') return { ...base, kind: 'mirror', axis: v.axis === 2 ? 2 : 0, clip: v.clip !== false }
  if (v.kind === 'radial') return { ...base, kind: 'radial', count: Math.round(num(v.count, 6, 2, 64)) }
  if (v.kind === 'linear') return { ...base, kind: 'linear', count: Math.round(num(v.count, 3, 2, 40)), gap: num(v.gap, 0, -240, 240) }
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
    faces.push({ name: str(f.name, 'Face').slice(0, 60), net: net as Pt[], xyz: xyz as V3[] })
  }
  return faces.length ? { params, faces } : undefined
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
  return g
}

export type ImportResult = { kind: 'project'; project: Project; glass: GlassSheet[] } | { kind: 'backup'; projects: Project[]; library: GlassSheet[]; workshop?: Workshop }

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
    return { kind: 'backup', projects, library: glassList(data.library), ...(isObj(data.workshop) ? { workshop: readWorkshop(data.workshop) } : {}) }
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
