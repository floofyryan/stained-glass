import { useEffect, useState } from 'react'
import { useStore, type Mode } from '../store/store'
import { openText, STEP_LABELS, stepsFor, useCheckSummary, useQuickStatus } from './workflow'

const NEXT_TEXT: Record<Mode, string> = {
  model: 'Draw the lead',
  draw: 'Choose glass',
  glass: 'Add accessories',
  accessories: 'Check it can be cut',
  check: 'Set the seams',
  seams: 'Fit on your sheets',
  layout: 'Print the pattern',
  print: '',
}

/** What's left in this step, and a button on to the next one. Sits at the bottom of each side panel. */
export function NextStep({ mode }: { mode: Mode }) {
  const q = useQuickStatus()
  const copper = useStore((s) => s.project.copper?.length ?? 0)
  const fittings = useStore((s) => s.project.fittings?.length ?? 0)
  const { set } = useStore.getState()
  const STEP_ORDER = stepsFor(useStore((s) => !!s.project.shape?.object))
  const i = STEP_ORDER.indexOf(mode)
  const next = STEP_ORDER[i + 1]
  let note: string | null = null
  let tone: 'ok' | 'todo' = 'ok'
  if (mode === 'draw') {
    if (!q.pieces || q.pieces <= 1) [note, tone] = ['Draw lead lines to divide the panel into pieces.', 'todo']
    else if (q.open) [note, tone] = [`${openText(q)} to fix (see Pieces above).`, 'todo']
    else note = `${q.pieces} pieces, all closed.`
  } else if (mode === 'glass') {
    if (!q.pieces || q.pieces <= 1) [note, tone] = ['Draw some lead lines first, so there are pieces to fill.', 'todo']
    else if (q.unassigned) [note, tone] = [`${q.unassigned} of ${q.pieces} pieces still need glass.`, 'todo']
    else note = 'Every piece has glass.'
  } else if (mode === 'accessories') {
    const have = [copper && `${copper} copper line${copper === 1 ? '' : 's'}`, fittings && `${fittings} piece${fittings === 1 ? '' : 's'} of hardware`].filter(Boolean)
    note = have.length ? `${have.join(' and ')} added.` : 'Accessories are optional. Skip this step if your design has none.'
  } else if (mode === 'check') {
    return <CheckNext prev={STEP_ORDER[i - 1]} next={next} />
  }
  if (mode === 'print') return <PrintNext prev={STEP_ORDER[i - 1]} />
  return (
    <div className={`next-step ${tone}`}>
      {note && <p>{note}</p>}
      <div className="next-step-row">
        {i > 0 && (
          <button className="link" onClick={() => set({ mode: STEP_ORDER[i - 1], selectedPiece: null })}>
            ← {STEP_LABELS[STEP_ORDER[i - 1]]}
          </button>
        )}
        {next && (
          <button className={tone === 'ok' ? 'primary' : ''} onClick={() => set({ mode: next, selectedPiece: null })}>
            Next: {NEXT_TEXT[mode]}{'\u00a0'}→
          </button>
        )}
      </div>
    </div>
  )
}

function CheckNext({ prev, next }: { prev: Mode; next: Mode }) {
  const c = useCheckSummary()
  const q = useQuickStatus()
  const { set } = useStore.getState()
  const fix = openText(q, c.errors)
  const tone = fix ? 'todo' : 'ok'
  return (
    <div className={`next-step ${tone}`}>
      <p>{fix ? `${fix} to fix before cutting${c.warnings ? ` (${c.warnings} more to consider)` : ''}.` : c.warnings ? `Nothing serious; ${c.warnings} thing${c.warnings > 1 ? 's' : ''} to consider.` : 'Every piece can be cut.'}</p>
      <div className="next-step-row">
        <button className="link" onClick={() => set({ mode: prev, selectedPiece: null })}>
          ← {STEP_LABELS[prev]}
        </button>
        <button className={tone === 'ok' ? 'primary' : ''} onClick={() => set({ mode: next, selectedPiece: null })}>
          Next: {NEXT_TEXT.check}{'\u00a0'}→
        </button>
      </div>
    </div>
  )
}

/** The last step: ready to cut, or what's still unfinished and where to fix it. */
function PrintNext({ prev }: { prev: Mode }) {
  const q = useQuickStatus()
  const c = useCheckSummary()
  const { set } = useStore.getState()
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const todo: [Mode, string][] = []
  if (q.pieces <= 1) todo.push(['draw', 'no lead lines yet'])
  if (q.open) todo.push(['draw', openText(q)])
  if (q.unassigned && q.pieces > 1) todo.push(['glass', n(q.unassigned, 'piece without glass', 'pieces without glass')])
  if (c.errors) todo.push(['check', n(c.errors, 'problem to fix', 'problems to fix')])
  return (
    <div className={`next-step ${todo.length ? 'todo' : 'ok'}`}>
      {todo.length ? (
        <p>
          Before you cut:{' '}
          {todo.map(([m, text], i) => (
            <span key={text}>
              {i > 0 && ', '}
              <button className="link" onClick={() => set({ mode: m, selectedPiece: null })}>
                {text}
              </button>
            </span>
          ))}
          .
        </p>
      ) : (
        <p>All ready. Print at 100%, check the 1 in square, and happy cutting.</p>
      )}
      <div className="next-step-row">
        <button className="link" onClick={() => set({ mode: prev, selectedPiece: null })}>
          ← {STEP_LABELS[prev]}
        </button>
        <button onClick={() => set({ projectsOpen: true })}>Start another project</button>
      </div>
    </div>
  )
}

/** The badge on the Check tab: counted a moment after editing stops, so drawing stays quick. */
export function CheckBadge() {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const workshop = useStore((s) => s.workshop)
  const [idle, setIdle] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    setIdle(false)
    const t = setTimeout(() => setIdle(true), 800)
    return () => clearTimeout(t)
  }, [project, library, workshop])
  return (
    <>
      {idle && <CheckCounter onCount={setCount} />}
      {!!count && <span className="tab-badge warn" aria-label={`${count} problems`}>{count}</span>}
      {count === 0 && <span className="tab-tick" aria-label="no problems" title="Every line joins up and every piece can be cut">✓</span>}
    </>
  )
}

function CheckCounter({ onCount }: { onCount: (n: number) => void }) {
  const c = useCheckSummary()
  const { open } = useQuickStatus()
  useEffect(() => onCount(c.errors + open), [c.errors, open, onCount])
  return null
}
