/**
 * Taking the first fix offered for every problem, one after another, as someone
 * would who accepted them all. The app itself never does this in one go.
 */
import type { LeadLine } from '../../model/types'
import type { Issue } from '../checks'
import { inspect, type Design, type FixContext, type Inspection } from '../recheck'
import type { Piece } from '../regions'
import { needsRelief, reliefFix } from '../relief'
import { isSliver, sliverFixes, type Fix } from '../slivers'
import { dist } from '../vec'

export type FixedAll = {
  after: Inspection
  /** problems fixed, and problems with no safe fix */
  fixed: number
  left: number
  removed: LeadLine[]
  added: LeadLine[]
  pieces: Piece[]
}

function acceptEvery(ctx: FixContext, design: Design | Inspection, wanted: (i: Issue) => boolean, fixFor: (ins: Inspection, i: Issue) => Fix | null | undefined): FixedAll {
  const start = 'det' in design ? design : inspect(ctx, design)
  let ins = start
  const list = (x: Inspection) => [...x.issues.values()].flat().filter(wanted)
  const of = list(ins).length
  const skipped: Issue[] = []
  let removed: LeadLine[] = []
  let added: LeadLine[] = []
  for (let made = 0; made <= 400; ) {
    const next = list(ins).find((i) => !skipped.some((s) => s.kind === i.kind && dist(s.at, i.at) < 1e-3))
    if (!next) break
    const fix = fixFor(ins, next)
    if (!fix) {
      skipped.push(next)
      continue
    }
    made++
    ins = fix.after
    // a line added by one fix and changed by the next only counts as it ends up
    const gone = new Set(fix.removed.map((l) => l.id))
    removed = [...removed, ...fix.removed.filter((l) => !added.some((x) => x.id === l.id))]
    added = [...added.filter((l) => !gone.has(l.id)), ...fix.added]
  }
  const left = list(ins).length
  const key = (p: Piece) => `${p.area.toFixed(3)},${p.label.x.toFixed(2)},${p.label.y.toFixed(2)}`
  const before = new Set(start.det.pieces.map(key))
  return { after: ins, fixed: of - left, left, removed, added, pieces: ins === start ? [] : ins.det.pieces.filter((p) => !before.has(key(p))) }
}

export const fixAllSlivers = (ctx: FixContext, design: Design | Inspection) => acceptEvery(ctx, design, isSliver, (ins, i) => sliverFixes(ctx, ins, i.pieceId, true)[0])
export const relieveAll = (ctx: FixContext, design: Design | Inspection) => acceptEvery(ctx, design, needsRelief, (ins, i) => reliefFix(ctx, ins, i))
