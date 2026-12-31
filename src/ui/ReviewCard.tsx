import { useEffect, useRef } from 'react'
import { acceptFix, declineFix, showProblem, useReview } from '../store/problems'
import { useStore } from '../store/store'

type CardProps = {
  left: number
  severity: 'error' | 'warning'
  title: string
  where?: string
  text: string
  fixes: { name: string; does: string }[]
  pick: number
  /** what to do when there is no fix to offer */
  byHand?: string
  onPick: (i: number) => void
  onAccept: () => void
  onDecline: () => void
  onStep: (by: 1 | -1) => void
  onClose: () => void
}

/** One problem and its suggested fix, to accept or decline. */
export function FixCard({ left, severity, title, where, text, fixes, pick, byHand, onPick, onAccept, onDecline, onStep, onClose }: CardProps) {
  useEscape(onClose)
  const fix = fixes[pick]
  return (
    <div className="review-card" role="region" aria-label="Problem to fix">
      <div className="review-head">
        <span>{left === 1 ? 'Last one' : `${left} left`}</span>
        <span className="head-actions">
          {left > 1 && (
            <>
              <button className="link" onClick={() => onStep(-1)} aria-label="Problem before" title="The one before">
                ‹
              </button>
              <button className="link" onClick={() => onStep(1)} aria-label="Next problem" title="Skip to the next, and decide later">
                ›
              </button>
            </>
          )}
          <button className="link" onClick={onClose} aria-label="Close" title="Stop (Esc)">
            ✕
          </button>
        </span>
      </div>
      <div className="review-body" aria-live="polite">
        <div className={`review-title ${severity}`}>
          {title}
          {where && <span className="review-where">{where}</span>}
        </div>
        <p>{text}</p>
        {fixes.length > 1 && (
          <div className="seg" role="radiogroup" aria-label="Which fix">
            {fixes.map((f, i) => (
              <button key={f.name} role="radio" aria-checked={i === pick} className={i === pick ? 'active' : ''} onClick={() => onPick(i)}>
                {f.name}
              </button>
            ))}
          </div>
        )}
        {fix ? (
          <p className="review-fix">
            <b>Suggested fix:</b> {fix.does}
          </p>
        ) : (
          byHand && <p className="review-fix none">{byHand}</p>
        )}
      </div>
      <div className="review-actions">
        <button onClick={onDecline} title="Leave it as it is, and don’t ask again">
          {fix ? 'Decline' : 'Leave it'}
        </button>
        {fix ? (
          <button className="primary" onClick={onAccept}>
            Accept
          </button>
        ) : (
          left > 1 && (
            <button className="primary" onClick={() => onStep(1)}>
              Next
            </button>
          )
        )}
      </div>
    </div>
  )
}

/** What was decided, once there is nothing left to go through. */
export function ReviewDone({ yes, no, onClose }: { yes: number; no: number; onClose: () => void }) {
  useEscape(onClose)
  return (
    <div className="review-card done" role="status">
      <span>
        <b>That’s all of them.</b> {[yes && `${yes} fixed`, no && `${no} left as ${no === 1 ? 'it is' : 'they are'}`].filter(Boolean).join(', ')}
        {(yes > 0 || no > 0) && '.'}
      </span>
      <button className="primary" onClick={onClose}>
        Done
      </button>
    </div>
  )
}

function useEscape(run: () => void) {
  const now = useRef(run)
  useEffect(() => {
    now.current = run
  })
  // one listener for as long as the card is up: the canvas draws again on Esc, and a listener swapped then would miss it
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal-backdrop') && now.current()
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
}

/** Goes through the problems with the design one at a time, over the drawing. */
export function ReviewCard() {
  const { review, left, problem, fixes, fix, pick } = useReview()
  const { set } = useStore.getState()
  if (!review) return null
  const close = () => set({ review: null })
  if (!problem) return <ReviewDone yes={review.yes} no={review.no} onClose={close} />
  return (
    <FixCard
      left={left.length}
      severity={problem.severity}
      title={problem.title}
      where={problem.where}
      text={problem.text}
      fixes={fixes}
      pick={pick}
      byHand={problem.tip ? `Redesign it: ${problem.tip}` : 'This one needs changing by hand in Draw.'}
      onPick={(i) => set({ review: { ...review, key: problem.key, pick: i } })}
      onAccept={() => fix && acceptFix(problem, fix, left)}
      onDecline={() => declineFix(problem, left)}
      onStep={(by) => showProblem(left[(left.indexOf(problem) + by + left.length) % left.length], left)}
      onClose={close}
    />
  )
}
