import { useEffect, useState } from 'react'
import { formatFraction, parseInches } from '../model/units'

/** Text input for inches that accepts fractions ("1 1/2", "3/16", "0.75"). */
export function InchInput({
  value,
  onChange,
  min = 0,
  max = 1000,
  denominator = 16,
  className,
  title,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  denominator?: number
  className?: string
  title?: string
}) {
  const show = (v: number) => {
    const f = formatFraction(v, denominator)
    return Math.abs(parseInches(f)! - v) < 1e-9 ? f : String(+v.toFixed(4))
  }
  const [text, setText] = useState(show(value))
  const [bad, setBad] = useState(false)
  useEffect(() => setText(show(value)), [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const v = parseInches(text)
    if (v === null || v < min || v > max) {
      setBad(true)
      return
    }
    setBad(false)
    if (Math.abs(v - value) > 1e-12) onChange(v)
    setText(show(v))
  }
  return (
    <span className={`inch-input ${bad ? 'bad' : ''} ${className ?? ''}`} title={title}>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setText(show(value))
            setBad(false)
          }
        }}
      />
      <span className="unit">in</span>
    </span>
  )
}
