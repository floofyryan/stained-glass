import { useEffect, useId, useRef, useState } from 'react'
import { formatFraction, parseInches } from '../model/units'

let corrected = -Infinity
/** Was a box put right just now? A button pressed in the same click (Create, Scale) waits, so the note is seen first. */
export const justCorrected = () => performance.now() - corrected < 700

/**
 * Text input for inches that accepts fractions ("1 1/2", "3/16", "0.75").
 * What the box shows is always the size in use: something that isn't a size goes
 * back to the last one, and a size past a limit goes to that limit, each with a
 * note saying so.
 */
export function InchInput({
  value,
  onChange,
  min = 0,
  max = 1000,
  denominator = 16,
  className,
  title,
  label,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  denominator?: number
  className?: string
  title?: string
  /** for boxes with no visible label beside them */
  label?: string
}) {
  const show = (v: number) => {
    const f = formatFraction(v, denominator)
    return Math.abs(parseInches(f)! - v) < 1e-9 ? f : String(+v.toFixed(4))
  }
  const [text, setText] = useState(show(value))
  const [note, setNote] = useState<string | null>(null)
  const noteId = useId()
  // Esc puts the old size back; the blur that may follow must not read the typed one
  const skip = useRef(false)
  useEffect(() => setText(show(value)), [value]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 6000)
    return () => clearTimeout(t)
  }, [note])
  const commit = () => {
    if (skip.current) {
      skip.current = false
      return
    }
    if (text === show(value)) return
    const typed = parseInches(text)
    if (typed === null) {
      corrected = performance.now()
      setNote(text.trim() ? 'Type a size like 1 1/2 or 0.75' : 'A size is needed here')
      setText(show(value))
      return
    }
    const v = Math.min(max, Math.max(min, typed))
    if (v !== typed) corrected = performance.now()
    setNote(typed < min ? `The smallest is ${show(min)} in` : typed > max ? `The biggest is ${show(max)} in` : null)
    if (Math.abs(v - value) > 1e-12) onChange(v)
    setText(show(v))
  }
  return (
    <span className={`inch-input ${note ? 'bad' : ''} ${className ?? ''}`} title={title}>
      <input
        value={text}
        aria-label={label}
        aria-describedby={note ? noteId : undefined}
        onChange={(e) => {
          setText(e.target.value)
          setNote(null)
        }}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // Enter sets the size; it doesn't also press the form's button
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape' && text !== show(value)) {
            // only undo the typing; a second Esc closes the dialog
            e.stopPropagation()
            setText(show(value))
            setNote(null)
            skip.current = true
            e.currentTarget.blur()
          }
        }}
      />
      <span className="unit">in</span>
      {note && (
        <span className="inch-note" id={noteId} role="status">
          {note}
        </span>
      )}
    </span>
  )
}
