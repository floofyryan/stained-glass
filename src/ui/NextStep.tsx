import { useEffect, useState } from 'react'
import { useStore, type Mode } from '../store/store'
import { STEP_LABELS, stepsFor, useCheckSummary, useQuickStatus } from './workflow'

const NEXT_TEXT: Record<Mode, string> = {
  model: 'Design the glass',
  draw: 'Choose glass',
  glass: 'Check cuttability',
  check: 'Set seams',
  seams: 'Lay out on your sheets',
  layout: 'Print the pattern',
  print: '',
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
  if (mode === 'print')
    return (
      <div className="next-step ok">
        <p>That’s the whole pattern. Print it at 100%, check the 1 in square, and happy cutting.</p>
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
  const tone = c.errors ? 'todo' : 'ok'
  return (
    <div className={`next-step ${tone}`}>
      <p>{c.errors ? `${c.errors} problem${c.errors > 1 ? 's' : ''} to look at before cutting${c.warnings ? `, and ${c.warnings} to consider` : ''}.` : c.warnings ? `Nothing serious; ${c.warnings} thing${c.warnings > 1 ? 's' : ''} to consider.` : 'Every piece can be cut.'}</p>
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
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const [idle, setIdle] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    setIdle(false)
    const t = setTimeout(() => setIdle(true), 800)
    return () => clearTimeout(t)
  }, [project, library])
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
