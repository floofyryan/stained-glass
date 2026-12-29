import { useEffect, useState } from 'react'
import { useStore, type Mode } from '../store/store'
import { redesigns, type Redesign } from '../geometry/checks'
import { useIssues } from '../store/analysis'
import { STEP_LABELS, stepsFor, useCheckSummary, useQuickStatus } from './workflow'

const NEXT_TEXT: Record<Mode, string> = {
  model: 'Design the glass',
  draw: 'Choose glass',
  glass: 'Check cuttability',
  check: 'Set seams',
  seams: 'Lay out on your sheets',
  layout: 'Print the pattern',
  print: 'Build it',
  build: '',
}

/** What's left in this step, and a button on to the next one. Sits at the bottom of each side panel. */
export function NextStep({ mode }: { mode: Mode }) {
  const q = useQuickStatus()
  const { set } = useStore.getState()
  const STEP_ORDER = stepsFor(useStore((s) => !!s.project.shape?.object))
  const i = STEP_ORDER.indexOf(mode)
  const next = STEP_ORDER[i + 1]
  let note: string | null = null
  let tone: 'ok' | 'todo' = 'ok'
  if (mode === 'draw') {
    if (!q.pieces || q.pieces <= 1) [note, tone] = ['Draw lead lines to divide the panel into pieces.', 'todo']
    else if (q.open) [note, tone] = [`${q.open} open lead ${q.open === 1 ? 'spot' : 'spots'} to fix (see Pieces above).`, 'todo']
    else note = `${q.pieces} pieces, all closed.`
  } else if (mode === 'glass') {
    if (q.unassigned) [note, tone] = [`${q.unassigned} of ${q.pieces} pieces still need glass.`, 'todo']
    else note = 'Every piece has glass.'
  } else if (mode === 'check') {
    return <CheckNext next={next} />
  }
  if (mode === 'print') note = 'That’s the whole pattern. Print it at 100% and check the 1 in square.'
  if (mode === 'build')
    return (
      <div className="next-step ok">
        <p>Ticks are saved with the project, so you can stop and come back.</p>
        <div className="next-step-row">
          <button className="link" onClick={() => set({ mode: STEP_ORDER[i - 1], selectedPiece: null })}>
            ← {STEP_LABELS[STEP_ORDER[i - 1]]}
          </button>
          <button onClick={() => set({ projectsOpen: true })}>Start another project</button>
        </div>
      </div>
    )
  return (
    <div className={`next-step ${tone}`}>
      {(mode === 'draw' || mode === 'glass') && q.pieces > 1 && <RedesignNotice />}
      {note && <p>{note}</p>}
      <div className="next-step-row">
        {i > 0 && (
          <button className="link" onClick={() => set({ mode: STEP_ORDER[i - 1], selectedPiece: null })}>
            ← {STEP_LABELS[STEP_ORDER[i - 1]]}
          </button>
        )}
        {next && (
          <button className={tone === 'ok' ? 'primary' : ''} onClick={() => set({ mode: next, selectedPiece: null })}>
            Next: {NEXT_TEXT[mode]} →
          </button>
        )}
      </div>
    </div>
  )
}

function CheckNext({ next }: { next: Mode }) {
  const c = useCheckSummary()
  const { set } = useStore.getState()
  const tone = c.errors || c.redesign ? 'todo' : 'ok'
  return (
    <div className={`next-step ${tone}`}>
      <p>{c.errors ? `${c.errors} problem${c.errors > 1 ? 's' : ''} to look at before cutting${c.warnings ? `, and ${c.warnings} to consider` : ''}.` : c.redesign ? `${c.redesign} piece${c.redesign > 1 ? 's' : ''} to redesign before cutting (see the list above).` : c.warnings ? `Nothing serious; ${c.warnings} thing${c.warnings > 1 ? 's' : ''} to consider.` : 'Every piece can be cut.'}</p>
      <div className="next-step-row">
        <button className="link" onClick={() => set({ mode: 'glass', selectedPiece: null })}>
          ← Glass
        </button>
        <button className={tone === 'ok' ? 'primary' : ''} onClick={() => set({ mode: next, selectedPiece: null })}>
          Next: {NEXT_TEXT.check} →
        </button>
      </div>
    </div>
  )
}

/** The badge on the Check tab: counted a moment after editing stops, so drawing stays quick. */
export function CheckBadge() {
  const idle = useIdle()
  const [count, setCount] = useState<number | null>(null)
  return (
    <>
      {idle && <CheckCounter onCount={setCount} />}
      {!!count && <span className="tab-badge warn" aria-label={`${count} problems`}>{count}</span>}
      {count === 0 && <span className="tab-tick" aria-label="no problems" title="Every piece can be cut">✓</span>}
    </>
  )
}

function CheckCounter({ onCount }: { onCount: (n: number) => void }) {
  const c = useCheckSummary()
  useEffect(() => onCount(c.errors), [c.errors, onCount])
  return null
}

/** True once the design has been left alone for a moment. */
function useIdle() {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    setIdle(false)
    const t = setTimeout(() => setIdle(true), 800)
    return () => clearTimeout(t)
  }, [project, library])
  return idle
}

/** Says, while the design is still being drawn, that a shape in it can't be cut and should be redrawn. */
function RedesignNotice() {
  const idle = useIdle()
  const [list, setList] = useState<Redesign[]>([])
  const { set } = useStore.getState()
  const must = list.filter((r) => r.must)
  const of = must.length ? must : list
  const nums = of.slice(0, 4).map((r) => r.number)
  return (
    <>
      {idle && <RedesignFinder onFound={setList} />}
      {of.length > 0 && (
        <div className={`redesign-notice ${must.length ? 'must' : ''}`} role="status">
          <span>
            <b>
              Redesign {of.length === 1 ? 'piece' : 'pieces'} {nums.join(', ')}
              {of.length > 4 && ` and ${of.length - 4} more`}
            </b>{' '}
            {must.length ? `${of.length === 1 ? 'It' : 'They'} can’t be cut by hand as drawn.` : `${of.length === 1 ? 'It’s' : 'They’re'} likely to break when cut.`}
          </span>
          <button onClick={() => set({ mode: 'check', selectedPiece: of.length === 1 ? of[0].pieceId : null })}>Show me</button>
        </div>
      )}
    </>
  )
}

function RedesignFinder({ onFound }: { onFound: (r: Redesign[]) => void }) {
  const issues = useIssues()
  useEffect(() => onFound(redesigns(issues)), [issues, onFound])
  return null
}
