import { useMemo } from 'react'
import { glassShowing, seamWidth, TAPE_RANGE, TAPES, USUAL_TAPE } from '../geometry/seams'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'

/** Asks how wide the copper tape is, and says what that does to the solder lines and the smallest piece. */
export function TapeWidth() {
  const seams = useStore((s) => s.project.seams)
  const { pieces } = usePieces()
  const { update } = useStore.getState()
  const smallest = useMemo(() => (pieces.length ? pieces.reduce((a, b) => (b.area < a.area ? b : a)) : null), [pieces])
  const shows = useMemo(() => (smallest ? Math.round(glassShowing(smallest, seams) * 100) : 0), [smallest, seams])
  if (seams.method !== 'foil') return null
  const { tape } = seams
  const choose = (v: number) => {
    if (v !== tape) update((p) => ({ ...p, seams: { ...p.seams, tape: v } }), { label: `${fmtIn(v, 32)} copper tape`, kind: 'settings' })
  }
  return (
    <div className="tape">
      <h4>{tape ? 'Copper tape' : 'What width of copper tape will you use?'}</h4>
      <div className="seg" role="group" aria-label="Copper tape width">
        {TAPES.map((v) => (
          <button key={v} className={v === tape ? 'active' : ''} aria-pressed={v === tape} onClick={() => choose(v)}>
            {fmtIn(v, 32)}
          </button>
        ))}
      </div>
      {tape ? (
        <>
          <div className="row">
            <label>Other</label>
            <InchInput value={tape} min={TAPE_RANGE.min} max={TAPE_RANGE.max} denominator={64} onChange={choose} title={`${fmtIn(TAPE_RANGE.min, 32)} to ${fmtIn(TAPE_RANGE.max)}`} />
          </div>
          <p className="hint">Solder lines about {fmtIn(seamWidth(seams), 32)} wide, on 1/8" glass.</p>
          {smallest && (
            <p className={shows < 50 ? 'hint warn-text' : 'hint'}>
              Your smallest piece (#{smallest.number}) will show about {shows}% of its glass.
              {shows < 50 && ' Narrower tape, or a bigger piece, would show more.'}
            </p>
          )}
        </>
      ) : (
        <p className="hint">It sets how wide the solder lines are. {fmtIn(USUAL_TAPE, 32)} is the usual choice, and is shown until you pick.</p>
      )}
    </div>
  )
}
