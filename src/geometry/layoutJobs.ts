import type { GlassSheet } from '../model/types'
import { familyOf, planGlass, type GlassPlan, type NestOptions, type NestPiece, type NestResult } from './nesting'

/**
 * The layout work for one glass colour, ready to send to a worker. The key
 * spells out everything the result depends on, so the same key always means
 * the same result. Piece names and numbers are left out: they change when an
 * edit elsewhere renumbers the panel, and are put back by `finishPlan`.
 */
export type LayoutJob = { key: string; family: string; pieces: NestPiece[]; entries: GlassSheet[]; options: NestOptions }

export function makeJob(family: string, pieces: NestPiece[], library: GlassSheet[], o: NestOptions): LayoutJob {
  // leave out photos, names and prices: they don't matter here, and photos are big to copy
  const entries = library
    .filter((g) => familyOf(g) === family)
    .map((g): GlassSheet => ({ id: g.id, name: '', color: '', type: 'other', width: g.width, height: g.height, quantity: g.quantity, grain: g.grain, isScrap: !!g.isScrap, parentId: g.parentId }))
  const options: NestOptions = { cuttingRoom: o.cuttingRoom, edgeTrim: o.edgeTrim, minScrap: o.minScrap, allowRotation: o.allowRotation, cell: o.cell }
  const key = JSON.stringify([
    family,
    [options.cuttingRoom, options.edgeTrim, options.minScrap, options.allowRotation, options.cell ?? null],
    entries.map((g) => [g.id, g.parentId ?? null, g.width, g.height, g.quantity, g.grain, g.isScrap]),
    pieces.map((p) => [p.grainAngle ?? null, p.outline.flatMap((q) => [q.x, q.y])]),
  ])
  return { key, family, pieces: pieces.map((p, i) => ({ pieceId: String(i), number: i, outline: p.outline, grainAngle: p.grainAngle })), entries, options }
}

export const makeJobs = (groups: Map<string, NestPiece[]>, library: GlassSheet[], o: NestOptions) => [...groups].map(([family, pieces]) => makeJob(family, pieces, library, o))

export const runJob = (job: Omit<LayoutJob, 'key'>): GlassPlan => planGlass(job.family, job.pieces, job.entries, job.options)

/** Put the real pieces back into a job's result. */
export function finishPlan(plan: GlassPlan, pieces: NestPiece[]): GlassPlan {
  const real = (p: NestPiece) => pieces[p.number]
  const fix = (r: NestResult): NestResult => ({
    sheets: r.sheets.map((s) => ({ ...s, placements: s.placements.map((pl) => ({ ...pl, pieceId: pieces[pl.number].pieceId, number: pieces[pl.number].number })) })),
    unplaced: r.unplaced.map(real),
    oversize: r.oversize.map(real),
  })
  return { ...plan, result: fix(plan.result), withExtra: plan.withExtra && fix(plan.withExtra) }
}
