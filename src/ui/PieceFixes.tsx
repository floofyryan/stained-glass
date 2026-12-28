/** Fixes for problem pieces in the Check step: each shown on the panel first, then made with a click. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { withLargestSizes } from '../model/glass'
import type { Issue } from '../geometry/checks'
import { lineToSvgPath } from '../geometry/bezier'
import { sameLimits, suggestedLimits, usualLimits, type SizeLimits } from '../geometry/limits'
import { panelOf } from '../geometry/outline'
import { shapeToSvgPath } from '../geometry/polygon'
import { inspect, type FixContext, type Inspection } from '../geometry/recheck'
import { canStar, needsRelief, reliefFix, relieveAll, starFixes } from '../geometry/relief'
import { fixAllSlivers, isSliver, sliverFixes, type Fix, type FixAll } from '../geometry/slivers'
import type { LeadLine, PieceAssignment } from '../model/types'
import { fmtIn } from '../model/units'
import { memoLast, useBars } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { seamWidth } from '../geometry/seams'

export type Preview = Pick<Fix, 'after' | 'removed' | 'added' | 'pieces'>

const inspectMemo = memoLast((ctx: FixContext, lines: LeadLine[], assignments: PieceAssignment[]) => inspect(ctx, { lines, assignments }))

/** The design as the fixes see it; worked out only when a fix is asked for. */
function useInspection(): { ctx: FixContext; look: () => Inspection } {
  const width = useStore((s) => s.project.width)
  const height = useStore((s) => s.project.height)
  const shape = useStore((s) => s.project.shape)
  const checks = useStore((s) => s.project.checks)
  const layout = useStore((s) => s.project.layout)
  const seams = useStore((s) => s.project.seams)
  const lines = useStore((s) => s.project.lines)
  const assignments = useStore((s) => s.project.assignments)
  const owned = useStore((s) => s.library)
  const library = useMemo(() => withLargestSizes(owned), [owned]) // as Check judges what fits
  const symmetry = useStore((s) => s.symmetry)
  const bars = useBars()
  const breaks = useStore((s) => (s.project.shape?.object ? undefined : s.project.breaks))
  const ctx = useMemo<FixContext>(
    () => ({ width, height, shape, checks, layout, seams, library, symmetry: symmetry.mode === 'off' ? null : symmetry, bars, breaks, id: newLineId }),
    [width, height, shape, checks, layout, seams, library, symmetry, bars, breaks],
  )
  return useMemo(() => ({ ctx, look: () => inspectMemo(ctx, lines, assignments) }), [ctx, lines, assignments])
}

const make = (after: Inspection, label: string) => {
  const { lines, assignments } = after.design
  useStore.getState().update((p) => ({ ...p, lines, assignments }), { label, kind: 'fix' })
}

/** What a fix would do, drawn over the panel. */
export function FixPreview({ fix }: { fix: Preview }) {
  const library = useStore((s) => s.library)
  const w = useStore((s) => seamWidth(s.project.seams))
  const glass = new Map(library.map((g) => [g.id, g.color]))
  return (
    <g className="fix-preview" pointerEvents="none">
      {fix.pieces.map((p) => (
        <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fillRule="evenodd" fill={glass.get(fix.after.assigned.get(p.id)?.glassId ?? '') ?? '#fff'} className="fix-piece" />
      ))}
      {fix.removed.map((l) => (
        <path key={'r' + l.id} d={lineToSvgPath(l)} className="fix-gone" />
      ))}
      {fix.added.map((l) => (
        <path key={'a' + l.id} d={lineToSvgPath(l)} strokeWidth={w * 1.3} className="fix-new" />
      ))}
    </g>
  )
}

/** The ways to fix the selected problem. The first is shown on the panel straight away. */
export function IssueFixes({ issue, onPreview }: { issue: Issue; onPreview: (p: Preview | null) => void }) {
  const { ctx, look } = useInspection()
  const [found, setFound] = useState<{ look: () => Inspection; fixes: Fix[] } | null>(null)
  const [pick, setPick] = useState(0)
  useEffect(() => {
    // after a paint, so the card opens at once
    const t = setTimeout(() => {
      const ins = look()
      const fixes = isSliver(issue) ? sliverFixes(ctx, ins, issue.pieceId) : canStar(issue) ? starFixes(ctx, ins, issue) : [reliefFix(ctx, ins, issue)].filter((f): f is Fix => !!f)
      setFound({ look, fixes })
      setPick(0)
      onPreview(fixes[0] ?? null)
    }, 30)
    return () => {
      clearTimeout(t)
      onPreview(null)
    }
  }, [ctx, look, issue, onPreview])
  if (found?.look !== look) return <p className="fix-none">Looking for a fix…</p>
  if (!found.fixes.length)
    return <p className="fix-none">{isSliver(issue) ? 'No simple fix leaves every piece cuttable. Reshape the lines around it in Draw.' : canStar(issue) ? 'It can’t be split neatly into points: they would come out too small or too thin. Try the single corners below, or make the shape bigger.' : 'No line from this corner leaves two good pieces. Soften the corner in Draw.'}</p>
  const show = (i: number) => {
    setPick(i)
    onPreview(found.fixes[i])
  }
  return (
    <div className="fix-list" onClick={(e) => e.stopPropagation()}>
      {found.fixes.map((f, i) => (
        <div key={i} className={`fix-row ${i === pick ? 'sel' : ''}`} onMouseEnter={() => show(i)}>
          <button className="fix-name" aria-pressed={i === pick} title="Show this fix on the panel" onClick={() => show(i)}>
            {f.label}
            {f.copies > 1 ? ` ×${f.copies}` : ''}
            {f.note && <span>{f.note}</span>}
          </button>
          <button
            className="small-btn"
            onClick={() => {
              onPreview(null)
              make(f.after, f.kind === 'star' ? 'Split into points' : f.kind === 'relief' ? 'Added a relief line' : f.kind === 'merge' ? 'Merged a small piece' : 'Widened a small piece')
            }}
          >
            Apply
          </button>
        </div>
      ))}
    </div>
  )
}

type Job = { kind: 'slivers' | 'corners'; look: () => Inspection; done: number; of: number; result?: FixAll }

/** Fix every sliver, or relieve every inside corner: worked out, shown, then applied as one step. */
export function FixAllBar({ issues, busy, onStart, onPreview }: { issues: Issue[]; /** one problem is being looked at instead */ busy: boolean; onStart: () => void; onPreview: (p: Preview | null) => void }) {
  const { ctx, look } = useInspection()
  const [state, setJob] = useState<Job | null>(null)
  const run = useRef(0)
  const slivers = issues.filter(isSliver).length
  const corners = issues.filter(needsRelief).length
  // a change to the design, picking one problem, or leaving makes an unfinished job worthless
  useEffect(
    () => () => {
      run.current++
      onPreview(null)
    },
    [ctx, look, busy, onPreview],
  )
  const job = state?.look === look && !busy ? state : null

  const stop = () => {
    run.current++
    setJob(null)
    onPreview(null)
  }
  const start = async (kind: Job['kind']) => {
    const pause = () => new Promise((r) => setTimeout(r))
    onStart()
    setJob({ kind, look, done: 0, of: kind === 'slivers' ? slivers : corners })
    await pause()
    const mine = ++run.current
    const steps = (kind === 'slivers' ? fixAllSlivers : relieveAll)(ctx, look())
    for (let since = performance.now(); mine === run.current; ) {
      const s = steps.next()
      if (s.done) {
        setJob({ kind, look, done: 0, of: 0, result: s.value })
        onPreview(s.value.fixed ? s.value : null)
        if (s.value.fixed) window.dispatchEvent(new Event('gs-fit'))
        return
      }
      if (performance.now() - since > 60) {
        setJob({ kind, look, ...s.value })
        await pause()
        since = performance.now()
      }
    }
  }

  if (!slivers && !corners) return null
  if (job && !job.result)
    return (
      <div className="fix-all">
        <p>
          Trying fixes… {job.done} of {job.of}
        </p>
        <button className="link" onClick={stop}>
          Stop
        </button>
      </div>
    )
  if (job?.result) {
    const { fixed, left, after } = job.result
    const what = (n: number) => (job.kind === 'slivers' ? `small piece${n === 1 ? '' : 's'}` : `inside corner${n === 1 ? '' : 's'}`)
    return (
      <div className="fix-all">
        <p>
          {fixed
            ? `${fixed} ${what(fixed)} can be fixed, as shown.${left ? ` ${left} more need${left === 1 ? 's' : ''} your choice; pick ${left === 1 ? 'it' : 'them'} from the list.` : ''}`
            : job.kind === 'slivers'
              ? 'None can be fixed without changing a colour or moving a line far. Pick one from the list to see its choices.'
              : 'No line from these corners leaves two good pieces. Soften the corners in Draw.'}
        </p>
        <div className="fix-all-row">
          {fixed > 0 && (
            <button
              className="primary"
              onClick={() => {
                onPreview(null)
                make(after, job.kind === 'slivers' ? `Fixed ${fixed} ${what(fixed)}` : `Relief lines for ${fixed} ${what(fixed)}`)
              }}
            >
              Apply
            </button>
          )}
          <button onClick={stop}>{fixed ? 'Cancel' : 'OK'}</button>
        </div>
      </div>
    )
  }
  return (
    <div className="fix-all-row">
      {slivers > 0 && (
        <button className="small-btn" title="Merges small pieces into a neighbour of the same glass, or moves a line a little. You see the result before it's applied." onClick={() => void start('slivers')}>
          Fix {slivers === 1 ? 'the small piece' : `${slivers} small pieces`}…
        </button>
      )}
      {corners > 0 && (
        <button className="small-btn" title="Adds a line from each inside corner to the next line or edge. You see the result before it's applied." onClick={() => void start('corners')}>
          Relieve {corners === 1 ? 'the inside corner' : `${corners} inside corners`}…
        </button>
      )}
    </div>
  )
}

const inWords = (l: SizeLimits) => `${+l.minArea.toFixed(2)} sq in and ${fmtIn(l.minWidth)} wide`
const applyLimits = (l: SizeLimits) => useStore.getState().update((p) => ({ ...p, checks: { ...p.checks, minArea: l.minArea, minWidth: l.minWidth } }), { label: 'Check limits', kind: 'settings' })
const keptKey = (id: string) => `gs-limits-kept-${id}`

/** A big panel still on the usual limits: suggest larger ones, once. */
export function LimitsOffer() {
  const project = useStore((s) => s.project)
  const [kept, setKept] = useState<string | null>(null)
  const want = suggestedLimits(panelOf(project.width, project.height, project.shape))
  if (kept === project.id || localStorage.getItem(keptKey(project.id)) || !usualLimits(project.checks) || sameLimits(want, project.checks)) return null
  return (
    <div className="limits-offer">
      <p>
        This is a large {project.shape?.object ? 'object' : 'panel'}, so small pieces are fiddly to cut and get lost at a distance. Flag anything under {inWords(want)}, instead of {inWords(project.checks)}?
      </p>
      <div className="fix-all-row">
        <button className="small-btn" onClick={() => applyLimits(want)}>
          Use larger limits
        </button>
        <button
          className="link"
          onClick={() => {
            setKept(project.id)
            localStorage.setItem(keptKey(project.id), '1')
          }}
        >
          Keep as they are
        </button>
      </div>
    </div>
  )
}

/** In the Limits section: what suits this size of panel, whenever that isn't what's set. */
export function LimitsHint() {
  const project = useStore((s) => s.project)
  const want = suggestedLimits(panelOf(project.width, project.height, project.shape))
  if (sameLimits(want, project.checks)) return null
  return (
    <p className="hint">
      Suggested for this size: at least {inWords(want)}.{' '}
      <button className="link" onClick={() => applyLimits(want)}>
        Use these
      </button>
    </p>
  )
}
