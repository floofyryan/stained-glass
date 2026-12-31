import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { hangingLines } from '../geometry/hanging'
import { assignmentsByPiece, detectPieces, type DetectResult } from '../geometry/regions'
import { useStore } from './store'
import { nearestOnEdge, panelOf } from '../geometry/outline'

/** Memoise on argument identity (the last two calls, so a view that lags a frame doesn't undo it), shared by all components. */
export function memoLast<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let kept: { args: A; out: R }[] = []
  return (...args: A) => {
    const hit = kept.find((k) => args.length === k.args.length && args.every((a, i) => a === k.args[i]))
    if (hit) return hit.out
    const out = fn(...args)
    kept = [{ args, out }, ...kept.slice(0, 1)]
    return out
  }
}

export const detect = memoLast((w: number, h: number, lines: Parameters<typeof detectPieces>[2], shape?: PanelShape): DetectResult => {
  const panel = panelOf(w, h, shape)
  // a 3D object's fold lines are fixed seams
  const all = panel.folds.length ? [...panel.folds, ...lines] : lines
  return detectPieces(w, h, all, panel.rect ? {} : { outline: panel.lines })
})
const byPiece = memoLast(assignmentsByPiece)
const hangingMemo = memoLast(hangingLines)

type Drawn = { width: number; height: number; lines: LeadLine[]; assignments: PieceAssignment[]; shape?: PanelShape }

/** The pieces a design makes, and any lead that is open. */
export function piecesOf({ width, height, lines, assignments, shape }: Drawn) {
  const result = detect(width, height, lines, shape)
  return { result, assigned: byPiece(result.pieces, assignments), hanging: hangingMemo(lines, result.looseEnds) }
}

/** The design cut into pieces. `lag`: the screen may be drawn first and the pieces caught up after (while the shape is being changed). */
export function usePieces(lag = false) {
  const now = useStore((s) => s.project)
  const later = useDeferredValue(now)
  const { result, assigned, hanging } = piecesOf(lag ? later : now)
  return useMemo(() => ({ ...result, assigned, hanging }), [result, assigned, hanging])
}

import { checkPieces, checkStructure, type Issue } from '../geometry/checks'
import { cuttingPieces, type CuttingPiece } from '../geometry/seams'
import { findSections, markBreakEdges, NO_BREAKS, NO_NAMES, type Sections } from '../geometry/sections'
import { NO_BARS, type Edge } from '../geometry/structure'
import { grainAngleOf, withLargestSizes } from '../model/glass'
import type { Bar, SectionBreak, SectionName, CheckSettings, GlassSheet, LayoutSettings, LeadLine, PanelShape, PieceAssignment, Project, SeamSettings } from '../model/types'
import type { Piece } from '../geometry/regions'
import { signedArea } from '../geometry/polygon'
import { stillFits } from '../model/bought'

const sectionsMemo = memoLast((w: number, h: number, shape: PanelShape | undefined, lines: LeadLine[], pieces: Piece[], breaks: SectionBreak[], names: SectionName[]) => findSections(panelOf(w, h, shape), lines, pieces, breaks, names))

/** The panel's sections (one, when it has no breaks). 3D objects are never split. */
export function sectionsOf(p: Project): Sections {
  const flat = !p.shape?.object
  return sectionsMemo(p.width, p.height, p.shape, p.lines, piecesOf(p).result.pieces, (flat && p.breaks) || NO_BREAKS, (flat && p.sectionNames) || NO_NAMES)
}
export function useSections(): Sections {
  return sectionsOf(useStore((s) => s.project))
}

/** The reinforcing bars. 3D objects have none. */
export const barsOf = (p: Project): Bar[] => (!p.shape?.object && p.bars) || NO_BARS
export function useBars(): Bar[] {
  return useStore((s) => barsOf(s.project))
}

const cuttingMemo = memoLast((pieces: Piece[], seams: SeamSettings, cuts: Edge[]) => cuttingPieces(markBreakEdges(pieces, cuts), seams))

export function useCutting(): CuttingPiece[] {
  const { pieces } = usePieces()
  const seams = useStore((s) => s.project.seams)
  const { cuts } = useSections()
  return cuttingMemo(pieces, seams, cuts)
}

export const grainFn = (assigned: Map<string, PieceAssignment>, library: GlassSheet[]) => {
  const lib = new Map(library.map((g) => [g.id, g]))
  return (pieceId: string) => {
    const a = assigned.get(pieceId)
    const g = a?.glassId ? lib.get(a.glassId) : undefined
    return grainAngleOf(a, g)
  }
}

const issuesMemo = memoLast(
  (pieces: Piece[], cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[], settings: CheckSettings, layout: LayoutSettings): Issue[] =>
    checkPieces({ pieces, cutting, assigned, library: withLargestSizes(library), settings, layout, grainOf: grainFn(assigned, library) }),
)
/** Bought pieces aren't cut, so only their size matters: the space has to match what was bought. */
const boughtMemo = memoLast((pieces: Piece[], cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>) => {
  const ready = (p: Piece) => assigned.get(p.id)?.ready
  if (!pieces.some(ready)) return { pieces, cutting, issues: [] as Issue[] }
  const cut = (_: unknown, i: number) => !ready(pieces[i])
  const issues = pieces.flatMap((p, i): Issue[] => {
    const r = ready(p)
    const c = cutting[i]
    if (!r || (c && !c.collapsed && !c.holes.length && stillFits(r, Math.abs(signedArea(c.outline))))) return []
    return [{ id: `${p.id}-bought`, pieceId: p.id, number: p.number, kind: 'bought', severity: 'error', message: `This is a bought ${r.name}, but the space for it is now a different size. Undo the change, or place it again.`, at: p.label, show: { area: { outer: p.outer, holes: p.holes }, note: `Bought ${r.name}` } }]
  })
  return { pieces: pieces.filter(cut), cutting: cutting.filter(cut), issues }
})
const structureMemo = memoLast((w: number, h: number, lines: LeadLine[], graph: DetectResult['graph'], settings: CheckSettings, shape: PanelShape | undefined, bars: Bar[], cuts: Edge[]) => {
  const panel = panelOf(w, h, shape)
  return checkStructure(w, h, lines, graph, settings, panel.rect ? undefined : (p) => nearestOnEdge(panel, p).d < 0.02, { bars, cuts, lead: graph.edges.map(([u, v]) => [graph.verts[u], graph.verts[v]]) })
})
const withBought = memoLast((a: Issue[], b: Issue[]) => (a.length ? [...a, ...b] : b))
const allMemo = memoLast((a: Issue[], b: Issue[]) => [...b, ...a])

/** Hinge lines and points, after bars and section breaks. */
function structureOf(p: Project): Issue[] {
  return structureMemo(p.width, p.height, p.lines, piecesOf(p).result.graph, p.checks, p.shape, barsOf(p), sectionsOf(p).cuts)
}
export function useStructureIssues(): Issue[] {
  return structureOf(useStore((s) => s.project))
}

/** Everything that would be hard to cut or weak in the panel. */
export function issuesOf(p: Project, library: GlassSheet[]): Issue[] {
  const { result, assigned } = piecesOf(p)
  const own = boughtMemo(result.pieces, cuttingMemo(result.pieces, p.seams, sectionsOf(p).cuts), assigned)
  return withBought(own.issues, allMemo(issuesMemo(own.pieces, own.cutting, assigned, library, p.checks, p.layout), structureOf(p)))
}

export function useIssues(): Issue[] {
  return issuesOf(useStore((s) => s.project), useStore((s) => s.library))
}

import { familyOf, type GlassPlan, type NestPiece } from '../geometry/nesting'
import { finishPlan, makeJobs } from '../geometry/layoutJobs'
import { planner } from './layoutPlanner'

export type LayoutPlan = {
  /** the colours worked out so far; every one of them is up to date with the design */
  plans: GlassPlan[]
  /** colours still being worked out */
  pending: { family: string; pieces: number }[]
  /** colours whose layout went wrong */
  failed: string[]
  /** how far along, 0 to 1, by pieces */
  progress: number
  /** every colour is worked out: only then act on the plan as a whole */
  ready: boolean
  /** pieces with no glass assigned */
  unassigned: Piece[]
  /** pieces assigned to glass that is no longer in the library */
  missingGlass: Piece[]
}

/** The pieces to cut from each glass colour. */
export function glassGroups(pieces: Piece[], cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[]) {
  const lib = new Map(library.map((g) => [g.id, g]))
  const groups = new Map<string, NestPiece[]>()
  const unassigned: Piece[] = []
  const missingGlass: Piece[] = []
  pieces.forEach((p, i) => {
    const a = assigned.get(p.id)
    const c = cutting[i]
    if (a?.ready) return
    if (!a?.glassId) return void unassigned.push(p)
    const g = lib.get(a.glassId)
    if (!g) return void missingGlass.push(p)
    if (!c || c.collapsed) return
    const family = familyOf(g)
    const list = groups.get(family) ?? []
    list.push({ pieceId: p.id, number: p.number, outline: c.outline, grainAngle: g.grain === 'none' ? undefined : grainAngleOf(a, g) })
    groups.set(family, list)
  })
  return { groups, unassigned, missingGlass }
}

const groupsMemo = memoLast(glassGroups)
const jobsMemo = memoLast((groups: Map<string, NestPiece[]>, library: GlassSheet[], layout: LayoutSettings) => makeJobs(groups, library, layout))

export function useGlassGroups() {
  const { pieces, assigned } = usePieces()
  return groupsMemo(pieces, useCutting(), assigned, useStore((s) => s.library))
}

/**
 * The layout on your sheets, worked out in the background. Colours appear in
 * `plans` as they finish; a change to the design takes the colours it affects
 * out of `plans` straight away, so nothing out of date is ever shown.
 */
export function useLayoutPlan(): LayoutPlan {
  const { groups, unassigned, missingGlass } = useGlassGroups()
  const library = useStore((s) => s.library)
  const layout = useStore((s) => s.project.layout)
  const jobs = jobsMemo(groups, library, layout)
  const version = useSyncExternalStore(planner.subscribe, () => planner.version)
  const [owner] = useState(() => ({}))
  useEffect(() => planner.want(owner, jobs), [owner, jobs])
  useEffect(() => () => planner.want(owner, []), [owner])
  return useMemo(() => {
    const plans: GlassPlan[] = []
    const pending: LayoutPlan['pending'] = []
    const failed: string[] = []
    let total = 0
    let left = 0
    for (const job of jobs) {
      const plan = planner.get(job.key)
      total += job.pieces.length
      if (plan) plans.push(finishPlan(plan, groups.get(job.family)!))
      else if (planner.hasFailed(job.key)) failed.push(job.family)
      else {
        pending.push({ family: job.family, pieces: job.pieces.length })
        left += job.pieces.length
      }
    }
    return { plans, pending, failed, progress: total ? 1 - left / total : 1, ready: !pending.length && !failed.length, unassigned, missingGlass }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version stands for what the planner has finished
  }, [jobs, groups, unassigned, missingGlass, version])
}
