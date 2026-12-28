import { useMemo } from 'react'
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
import { findSections, markBreakEdges, NO_BREAKS, NO_NAMES, type Sections } from '../geometry/sections'
import { NO_BARS, type Edge } from '../geometry/structure'
import { grainAngleOf } from '../model/glass'
import type { Bar, SectionBreak, SectionName, CheckSettings, GlassSheet, LayoutSettings, LeadLine, PieceAssignment, SeamSettings } from '../model/types'
import type { Piece } from '../geometry/regions'

const sectionsMemo = memoLast((w: number, h: number, shape: PanelShape | undefined, lines: LeadLine[], pieces: Piece[], breaks: SectionBreak[], names: SectionName[]) => findSections(panelOf(w, h, shape), lines, pieces, breaks, names))

/** The panel's sections (one, when it has no breaks). 3D objects are never split. */
export function useSections(): Sections {
  const { pieces } = usePieces()
  const p = useStore((s) => s.project)
  const flat = !p.shape?.object
  return sectionsMemo(p.width, p.height, p.shape, p.lines, pieces, (flat && p.breaks) || NO_BREAKS, (flat && p.sectionNames) || NO_NAMES)
}

/** The reinforcing bars. 3D objects have none. */
export function useBars(): Bar[] {
  return useStore((s) => (!s.project.shape?.object && s.project.bars) || NO_BARS)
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
    checkPieces({ pieces, cutting, assigned, library, settings, layout, grainOf: grainFn(assigned, library) }),
)
const structureMemo = memoLast((w: number, h: number, lines: LeadLine[], graph: DetectResult['graph'], settings: CheckSettings, shape: PanelShape | undefined, bars: Bar[], cuts: Edge[]) => {
  const panel = panelOf(w, h, shape)
  return checkStructure(w, h, lines, graph, settings, panel.rect ? undefined : (p) => nearestOnEdge(panel, p).d < 0.02, { bars, cuts, lead: graph.edges.map(([u, v]) => [graph.verts[u], graph.verts[v]]) })
})
const allMemo = memoLast((a: Issue[], b: Issue[]) => [...b, ...a])

/** Hinge lines and points, after bars and section breaks. */
export function useStructureIssues(): Issue[] {
  const { graph } = usePieces()
  const project = useStore((s) => s.project)
  return structureMemo(project.width, project.height, project.lines, graph, project.checks, project.shape, useBars(), useSections().cuts)
}

export function useIssues(): Issue[] {
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const library = useStore((s) => s.library)
  const settings = useStore((s) => s.project.checks)
  const layout = useStore((s) => s.project.layout)
  const structural = useStructureIssues()
  return allMemo(issuesMemo(pieces, cutting, assigned, library, settings, layout), structural)
}

import { planLayout, type GlassPlan, type NestPiece } from '../geometry/nesting'

export type LayoutPlan = {
  plans: GlassPlan[]
  /** pieces with no glass assigned */
  unassigned: Piece[]
  /** pieces assigned to glass that is no longer in the library */
  missingGlass: Piece[]
  ms: number
}

const layoutMemo = memoLast(
  (pieces: Piece[], cutting: CuttingPiece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[], layout: LayoutSettings): LayoutPlan => {
    const t = performance.now()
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
      const family = g.parentId ?? g.id
      const list = groups.get(family) ?? []
      list.push({ pieceId: p.id, number: p.number, outline: c.outline, grainAngle: g.grain === 'none' ? undefined : grainAngleOf(a, g) })
      groups.set(family, list)
    })
    const plans = planLayout(groups, library, layout)
    return { plans, unassigned, missingGlass, ms: performance.now() - t }
  },
)

export function useLayoutPlan(): LayoutPlan {
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const library = useStore((s) => s.library)
  const layout = useStore((s) => s.project.layout)
  return layoutMemo(pieces, cutting, assigned, library, layout)
}
