/** The problems in the step you're on, and going through them one at a time. */
import { panelOf } from '../geometry/outline'
import { redesigns } from '../geometry/checks'
import { inspect, type FixContext, type Inspection } from '../geometry/recheck'
import { withLargestSizes } from '../model/glass'
import { changesOf, cutProblems, gapProblems, hangingProblems, symmetryProblems, type Design, type Fix, type Look, type Problem } from '../geometry/problems'
import { bbox } from '../geometry/polygon'
import { flattenLine } from '../geometry/bezier'
import { symmetryBreaks } from '../geometry/symmetryBreaks'
import type { GlassSheet, LeadLine, PanelShape, Project, Pt } from '../model/types'
import type { Symmetry } from '../geometry/shapes'
import type { DetectResult } from '../geometry/regions'
import type { Issue } from '../geometry/checks'
import type { HangingLine } from '../geometry/hanging'
import { barsOf, issuesOf, memoLast, piecesOf } from './analysis'
import { newLineId, useStore, type Mode } from './store'

/** More lines than this and comparing every copy gets slow. */
const MOST = 600

let took = 0
const compare = memoLast((w: number, h: number, lines: LeadLine[], symmetry: Symmetry, shape?: PanelShape) => {
  if (symmetry.mode === 'off' || lines.length > MOST) return []
  const t = performance.now()
  const breaks = symmetryBreaks(lines, symmetry, panelOf(w, h, shape))
  took = performance.now() - t
  return breaks
})
let last: { symmetry: Symmetry; shape?: PanelShape; breaks: ReturnType<typeof symmetryBreaks> } | null = null
/** Where the symmetry is broken. If that is slow to work out, it waits until you let go of what you're dragging. */
function breaksOf({ width, height, lines, shape }: Project, symmetry: Symmetry) {
  if (took > 25 && useStore.getState().pendingBase && last?.symmetry === symmetry && last.shape === shape) return last.breaks
  const breaks = compare(width, height, lines, symmetry, shape)
  last = { symmetry, shape, breaks }
  return breaks
}

const designMemo = memoLast((w: number, h: number, lines: LeadLine[], symmetry: Symmetry, found: DetectResult, shape?: PanelShape): Design => ({ lines, panel: panelOf(w, h, shape), symmetry, found, id: newLineId }))

const openMemo = memoLast((d: Design, hanging: HangingLine[]) => [...gapProblems(d), ...hangingProblems(d, hanging)])
const drawMemo = memoLast((open: Problem[], d: Design, breaks: ReturnType<typeof symmetryBreaks>) => [...open, ...symmetryProblems(d, breaks)])
/** The whole design as the glass fixes try things out on it. */
const lookMemo = memoLast(
  (width: number, height: number, lines: LeadLine[], assignments: Project['assignments'], shape: PanelShape | undefined, checks: Project['checks'], layout: Project['layout'], seams: Project['seams'], owned: GlassSheet[], symmetry: Symmetry, bars: FixContext['bars'], breaks: FixContext['breaks']): Look => {
    const ctx: FixContext = { width, height, shape, checks, layout, seams, library: withLargestSizes(owned), symmetry: symmetry.mode === 'off' ? null : symmetry, bars, breaks, id: newLineId }
    let ins: Inspection | undefined
    return () => ({ ctx, ins: (ins ??= inspect(ctx, { lines, assignments })) })
  },
)
const checkMemo = memoLast((open: Problem[], d: Design, issues: Issue[], look: Look) => {
  const cut = cutProblems(d, issues, look)
  return [...open, ...cut.filter((p) => p.severity === 'error'), ...cut.filter((p) => p.severity !== 'error')]
})

const splitMemo = memoLast((all: Problem[], declined: string[] | undefined) => {
  const no = new Set(declined)
  return { all, left: all.filter((p) => !no.has(p.key)), declined: all.filter((p) => no.has(p.key)) }
})
const NONE: Problem[] = []

type Now = Pick<ReturnType<typeof useStore.getState>, 'project' | 'symmetry' | 'library'>

/** Every problem in a step: what's open or uneven in Draw, what's open or can't be cut in Check. */
export function problemsOf({ project, symmetry, library }: Now, step: Mode) {
  if (step !== 'draw' && step !== 'check') return splitMemo(NONE, project.declined)
  const { width, height, lines, shape } = project
  const { result, hanging } = piecesOf(project)
  const design = designMemo(width, height, lines, symmetry, result, shape)
  const open = openMemo(design, hanging)
  const all = step === 'draw' ? drawMemo(open, design, breaksOf(project, symmetry)) : checkMemo(open, design, issuesOf(project, library), lookMemo(width, height, lines, project.assignments, shape, project.checks, project.layout, project.seams, library, symmetry, barsOf(project), shape?.object ? undefined : project.breaks))
  return splitMemo(all, project.declined)
}

/** Pieces whose shape is the problem, so careful cutting won't get round it. */
export const redesignsOf = memoLast((all: Problem[], left: Problem[]) => {
  const open = new Set(left)
  return redesigns(all.flatMap((p) => (p.issue && (p.severity === 'error' || open.has(p)) ? [p.issue] : [])))
})

export function useProblems() {
  const project = useStore((s) => s.project)
  const symmetry = useStore((s) => s.symmetry)
  const library = useStore((s) => s.library)
  const mode = useStore((s) => s.mode)
  return problemsOf({ project, symmetry, library }, mode)
}

/** The problem on show, if any. */
export function useShown() {
  const review = useStore((s) => s.review)
  const { left } = useProblems()
  // one that was put right by hand makes way for the next
  const problem = review?.key ? (left.find((p) => p.key === review.key) ?? left[Math.min(review.place, left.length - 1)] ?? null) : null
  return { review, left, problem }
}

// working a fix out can take a while, so each is done once and only when looked at
const fixesFor = new WeakMap<Problem, Fix[]>()
const changeFor = new WeakMap<Fix, { lines: LeadLine[]; change: ReturnType<typeof changesOf> }>()

/** The problem on show, with its fixes and what the one picked would change. */
export function useReview() {
  const shown = useShown()
  const lines = useStore((s) => s.project.lines)
  const { problem, review } = shown
  let fixes: Fix[] = []
  if (problem) {
    fixes = fixesFor.get(problem) ?? problem.fixes()
    fixesFor.set(problem, fixes)
  }
  const pick = Math.min(review?.pick ?? 0, Math.max(0, fixes.length - 1))
  const fix = fixes[pick] ?? null
  let made = fix ? changeFor.get(fix) : undefined
  if (fix && made?.lines !== lines) changeFor.set(fix, (made = { lines, change: changesOf(lines, fix.apply(lines)) }))
  return { ...shown, fixes, fix, pick, change: made?.change ?? null }
}

/** Look at a problem: turn the view to it, close enough to see what is wrong. */
export function showProblem(p: Problem, left: Problem[], tally?: { yes: number; no: number }) {
  const st = useStore.getState()
  const was = tally ?? st.review ?? { yes: 0, no: 0 }
  st.set({ review: { key: p.key, place: Math.max(0, left.indexOf(p)), pick: 0, yes: was.yes, no: was.no }, ...(p.pieceId ? { selectedPiece: null } : {}) })
  const s = p.show
  const pts: Pt[] = [p.at, ...(s.measure ?? []), ...(s.across ?? []), ...(s.corner ?? []), ...(s.area?.outer ?? []), ...[...(s.lines ?? []), ...(p.like ?? []), ...(p.missing ?? [])].flatMap((l) => flattenLine({ id: '', ...l }, 0.05))]
  const b = bbox(pts)
  st.focusOn((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, Math.max(b.maxX - b.minX, b.maxY - b.minY))
}

/** On to the first problem after this one that is still there; the review ends when none are left. */
function next(before: Problem[], from: Problem, after: Problem[], tally: { yes: number; no: number }) {
  const still = new Map(after.map((p) => [p.key, p]))
  const i = before.indexOf(from)
  const to = before.slice(i + 1).map((p) => still.get(p.key)).find(Boolean) ?? after.find((p) => p.key !== from.key)
  if (to) showProblem(to, after, tally)
  else useStore.getState().set({ review: { key: '', place: 0, pick: 0, ...tally } })
}

/** Take a fix, and move on. */
export function acceptFix(p: Problem, fix: Fix, left: Problem[]) {
  const st = useStore.getState()
  const tally = { yes: (st.review?.yes ?? 0) + 1, no: st.review?.no ?? 0 }
  st.update((x) => ({ ...x, lines: fix.apply(x.lines), ...(fix.glass ? { assignments: fix.glass } : {}) }), { label: fix.step, kind: 'fix' })
  const now = useStore.getState()
  next(left, p, problemsOf(now, now.mode).left, tally)
}

/** Leave a problem as it is (with those the same fix would have put right), and move on. */
export function declineFix(p: Problem, left: Problem[]) {
  const st = useStore.getState()
  const tally = { yes: st.review?.yes ?? 0, no: (st.review?.no ?? 0) + 1 }
  const keys = [p.key, ...p.mates]
  st.decline(keys)
  next(left, p, left.filter((x) => !keys.includes(x.key)), tally)
}

/** Go to a step and start on its problems (the first that fits, if it matters which). */
export function reviewIn(mode: Mode, fits: (p: Problem) => boolean = () => true) {
  const st = useStore.getState()
  st.set({ mode, selectedPiece: null })
  const now = useStore.getState()
  const { all, left } = problemsOf(now, mode)
  const p = left.find(fits)
  if (p) return showProblem(p, left, { yes: 0, no: 0 })
  // you chose to leave it, but came to see it again
  const again = all.find(fits)
  if (!again) return
  st.decline([again.key], false)
  showProblem(again, problemsOf(useStore.getState(), mode).left, { yes: 0, no: 0 })
}
