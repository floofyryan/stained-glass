import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { assignmentsByPiece, detectPieces, type DetectResult } from '../geometry/regions'
import { useStore } from './store'
import { nearestOnEdge, panelOf } from '../geometry/outline'
import type { PanelShape } from '../model/types'

/** Memoise on argument identity (last call only), shared by all components. */
export function memoLast<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let lastArgs: A | null = null
  let last: R
  return (...args: A) => {
    if (lastArgs && args.length === lastArgs.length && args.every((a, i) => a === lastArgs![i])) return last
    lastArgs = args
    last = fn(...args)
    return last
  }
}

export const detect = memoLast((w: number, h: number, lines: Parameters<typeof detectPieces>[2], shape?: PanelShape): DetectResult => {
  const panel = panelOf(w, h, shape)
  // a 3D object's fold lines are fixed seams
  const all = panel.folds.length ? [...panel.folds, ...lines] : lines
  return detectPieces(w, h, all, panel.rect ? {} : { outline: panel.lines })
})
const byPiece = memoLast(assignmentsByPiece)

export function usePieces() {
  const width = useStore((s) => s.project.width)
  const height = useStore((s) => s.project.height)
  const lines = useStore((s) => s.project.lines)
  const assignments = useStore((s) => s.project.assignments)
  const shape = useStore((s) => s.project.shape)
  const result = detect(width, height, lines, shape)
  const assigned = byPiece(result.pieces, assignments)
  return useMemo(() => ({ ...result, assigned }), [result, assigned])
}

import { checkPieces, checkStructure, type Issue } from '../geometry/checks'
import { cuttingPieces, type CuttingPiece } from '../geometry/seams'
import { grainAngleOf, withLargestSizes } from '../model/glass'
import type { CheckSettings, GlassSheet, LayoutSettings, LeadLine, PieceAssignment, SeamSettings } from '../model/types'
import type { Piece } from '../geometry/regions'

const cuttingMemo = memoLast((pieces: Piece[], seams: SeamSettings) => cuttingPieces(pieces, seams))

export function useCutting(): CuttingPiece[] {
  const { pieces } = usePieces()
  const seams = useStore((s) => s.project.seams)
  return cuttingMemo(pieces, seams)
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
const structureMemo = memoLast((w: number, h: number, lines: LeadLine[], graph: DetectResult['graph'], settings: CheckSettings, shape?: PanelShape) => {
  const panel = panelOf(w, h, shape)
  return checkStructure(w, h, lines, graph, settings, panel.rect ? undefined : (p) => nearestOnEdge(panel, p).d < 0.02)
})
const allMemo = memoLast((a: Issue[], b: Issue[]) => [...b, ...a])

export function useIssues(): Issue[] {
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const library = useStore((s) => s.library)
  const settings = useStore((s) => s.project.checks)
  const layout = useStore((s) => s.project.layout)
  const { graph } = usePieces()
  const project = useStore((s) => s.project)
  const structural = structureMemo(project.width, project.height, project.lines, graph, settings, project.shape)
  return allMemo(issuesMemo(pieces, cutting, assigned, library, settings, layout), structural)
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
