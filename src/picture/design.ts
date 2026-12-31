/** A picture turned into a stained glass design: lead lines, pieces and the glass for each. */
import { checkPieces, fitsOnSheet, type Issue } from '../geometry/checks'
import { nearestOnLine } from '../geometry/bezier'
import { copyFaceDesign, matchingFaceMaps } from '../geometry/object3d'
import { panelOf } from '../geometry/outline'
import { pointInShape } from '../geometry/polygon'
import { detectPieces, type Piece } from '../geometry/regions'
import type { CheckSettings, GlassSheet, LayoutSettings, LeadLine, Object3D, PanelShape, PieceAssignment, Pt } from '../model/types'
import { areasOf, gridOf, measure, NONE, patchwork, type Patchwork } from './areas'
import { hexOfLab } from './color'
import { cutUp, unpinch } from './cuts'
import { closestGlass } from './glass'
import { traceLines, type Traced } from './trace'

/** Further than this from the picture's colour, a glass looks like a different colour. */
const FAR_OFF = 20

export type PanelSize = { width: number; height: number; shape?: PanelShape }

/** How finely to look: enough cells across the narrowest piece worth cutting, but not so many that it's slow. */
export function gridSize({ width, height }: PanelSize, minWidth: number): { w: number; h: number } {
  const long = Math.max(width, height)
  const n = Math.max(240, Math.min(640, Math.round((long * 8) / Math.max(0.1, minWidth))))
  return { w: Math.max(8, Math.round((n * width) / long)), h: Math.max(8, Math.round((n * height) / long)) }
}

export type PictureRead = {
  panel: PanelSize
  /** only this face of a 3D object */
  face?: number
  patches: Patchwork
  minWidth: number
}

/** The slow part, done once for each picture and place. `rgba` is the panel's box at `gridSize`. */
export function readPicture(rgba: Uint8ClampedArray, panel: PanelSize, minWidth: number, opts: { lines?: boolean; face?: number } = {}): PictureRead {
  const { w, h } = gridSize(panel, minWidth)
  const zone = zones(panel, w, h, opts.face)
  const across = (minWidth * w) / panel.width
  return { panel, face: opts.face, minWidth, patches: patchwork(gridOf(rgba, w, h, zone), { lines: opts.lines, lineWidth: Math.min(16, across) }) }
}

/** Which part of the panel each cell is in: 0 for none, and each face of a 3D object on its own. */
function zones(p: PanelSize, w: number, h: number, face?: number): Uint8Array {
  const panel = panelOf(p.width, p.height, p.shape)
  if (panel.rect && !panel.folds.length) return new Uint8Array(w * h).fill(1)
  const faces = p.shape?.object?.faces.map((f) => ({ outer: f.net, holes: [] as Pt[][] })) ?? detectPieces(p.width, p.height, panel.folds, { outline: panel.lines }).pieces
  const out = new Uint8Array(w * h)
  let last = 0
  for (let i = 0; i < out.length; i++) {
    const at = { x: (((i % w) + 0.5) * p.width) / w, y: ((Math.floor(i / w) + 0.5) * p.height) / h }
    const inside = (k: number) => pointInShape(at, faces[k].outer, faces[k].holes)
    const k = faces[last] && inside(last) ? last : faces.findIndex((_, j) => inside(j))
    if (k < 0) continue
    last = k
    if (face === undefined || face === k) out[i] = 1 + (k % 255)
  }
  return out
}

export type DesignOptions = {
  /** about how many areas to look for */
  pieces: number
  library: GlassSheet[]
  /** choose glass for each piece */
  useGlass: boolean
  /** split anything bigger than the glass there is */
  splitBig: boolean
  checks: CheckSettings
  layout: Pick<LayoutSettings, 'edgeTrim' | 'cuttingRoom'>
}

export type PictureDesign = {
  lines: LeadLine[]
  pieces: Piece[]
  /** the picture's own colour for each piece */
  colors: string[]
  /** the glass chosen for each piece */
  glass: (string | undefined)[]
  assignments: PieceAssignment[]
  /** how many pieces have no glass close to the picture's colour */
  poor: number
  issues: Issue[]
  /** the picture has no more shapes in it: asking for more detail changes nothing */
  spent: boolean
  /** every area came out as one closed piece */
  whole: boolean
  /** it looks like a line drawing */
  drawing: boolean
}

/** Draw the lines, then draw again the ones with a bend a little too tight to score, smoother each time while that helps. */
function smoothly(trace: (softer: Map<number, number>) => Traced[], cutAt: (lines: LeadLine[]) => Piece[], checks: CheckSettings): LeadLine[] {
  const softer = new Map<number, number>()
  let best: LeadLine[] = []
  let fewest = Infinity
  let count = 0
  for (let round = 0; round < 4; round++) {
    const traced = trace(softer)
    const lines = traced.map((t, i) => ({ ...t.line, id: `pic${i}` }))
    const pieces = cutAt(lines)
    // smoothing must never lose a piece
    if (round && pieces.length !== count) break
    count = pieces.length
    const bends = checkPieces({ pieces, assigned: new Map(), library: [], settings: checks, layout: { edgeTrim: 0, cuttingRoom: 0 } }).filter((i) => i.kind === 'inside-corner' || i.kind === 'inside-curve' || i.kind === 'thin')
    if (bends.length >= fewest) break
    ;[best, fewest] = [lines, bends.length]
    for (const run of new Set(bends.filter((i) => i.kind === 'inside-corner').flatMap((i) => traced.filter((t, k) => t.line.c1 && nearestOnLine(lines[k], i.at).d < 0.02).map((t) => t.run)))) softer.set(run, (softer.get(run) ?? 1) * 1.5)
  }
  return best
}

export function designFrom(read: PictureRead, opts: DesignOptions): PictureDesign {
  const { patches: p, panel } = read
  const { w, h, zone } = p.grid
  const cell = { x: panel.width / w, y: panel.height / h }
  const { checks, layout } = opts
  // a little over what Check asks for, so smoothing the lines doesn't take a piece under
  const least = (1.1 * checks.minArea) / (cell.x * cell.y)
  const width = (1.1 * checks.minWidth) / Math.max(cell.x, cell.y)
  const rough = areasOf(p, opts.pieces, least, width)

  // and a shade more round the edge than the cutting needs, for the same reason
  const margin = layout.edgeTrim + layout.cuttingRoom / 2 + 1.5 * Math.max(cell.x, cell.y)
  const owned = opts.library.filter((g) => g.quantity > 0)
  const sheets = rough.mean.map((m) => {
    const g = opts.useGlass ? closestGlass(m, owned) : null
    return g ? [g.glass] : owned
  })
  const label = unpinch(
    cutUp(rough.label, w, h, (a) => ({
      least,
      fits: (hull) => !opts.splitBig || !owned.length || sheets[a].some((g) => fitsOnSheet(hull.map((q) => ({ x: q.x * cell.x, y: q.y * cell.y })), g, margin, undefined)),
    })),
    w,
    h,
    zone,
  )
  const done = measure(label, p)

  const { lines: outline, folds, rect } = panelOf(panel.width, panel.height, panel.shape)
  const edges = [...outline, ...folds]
  const toEdge = (q: Pt): Pt => {
    if (rect && !folds.length) return q
    let best = q
    let d = Infinity
    for (const l of edges) {
      const n = nearestOnLine(l, q)
      if (n.d < d) [best, d] = [n.point, n.d]
    }
    return best
  }
  const cutAt = (ls: LeadLine[]) => detectPieces(panel.width, panel.height, [...folds, ...ls], { outline }).pieces
  let lines = smoothly((softer) => traceLines({ label, zone, w, h, cell, toEdge, join: 0.4 * checks.minWidth, softer }), cutAt, checks)
  const find = () => cutAt(lines)
  // the area under each piece says what colour it is
  const areaAt = (q: Pt) => {
    const [x, y] = [Math.min(w - 1, Math.max(0, Math.floor(q.x / cell.x))), Math.min(h - 1, Math.max(0, Math.floor(q.y / cell.y)))]
    return label[y * w + x]
  }
  let found = find()
  let seeds = found.flatMap((pc) => {
    const a = areaAt(pc.label)
    if (a === NONE) return []
    const g = opts.useGlass ? closestGlass(done.mean[a], owned) : null
    return [{ id: `pic${pc.id}`, seed: pc.label, color: hexOfLab(done.mean[a]), glassId: g?.glass.id, off: g?.off ?? 0 }]
  })
  const areas = seeds.length === done.n ? done.n : -1
  // one face's design goes on every face like it
  const object = panel.shape?.object
  if (object && read.face !== undefined) {
    let n = 0
    const all = copyFaceDesign(lines, seeds, object, read.face, () => `rep${n++}`)
    lines = all.lines
    seeds = all.assignments
    found = find()
  }
  const pieces: Piece[] = []
  const colors: string[] = []
  const glass: (string | undefined)[] = []
  const assignments: PieceAssignment[] = []
  const assigned = new Map<string, PieceAssignment>()
  let poor = 0
  for (const pc of found) {
    const s = seeds.find((s) => pointInShape(s.seed, pc.outer, pc.holes))
    if (!s) continue
    pieces.push(pc)
    colors.push(s.color)
    glass.push(s.glassId)
    if (!s.glassId) continue
    if (s.off > FAR_OFF) poor++
    const a = { id: s.id, seed: s.seed, glassId: s.glassId }
    assignments.push(a)
    assigned.set(pc.id, a)
  }
  const issues = checkPieces({ pieces, assigned, library: opts.library, settings: checks, layout })
  return { lines, pieces, colors, glass, assignments, poor, issues, spent: rough.n < 0.8 * opts.pieces, whole: areas === done.n, drawing: p.drawing }
}

/** The faces a picture on this one would cover: it, and every face the same shape. */
export const facesLike = (o: Object3D, face: number): number[] => [face, ...matchingFaceMaps(o, face).map((m) => m.face)]
