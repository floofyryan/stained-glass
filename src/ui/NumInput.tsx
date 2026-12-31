import { useEffect, useRef, useState, type CSSProperties } from 'react'

/**
 * A plain number box. What you type counts when you leave the box or press
 * Enter (so typing 12 isn't read as 1 on the way); the arrows count at once.
 * Numbers past a limit go to that limit.
 */
export function NumInput({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  whole = false,
  label,
  placeholder,
  title,
  style,
}: {
  /** null shows an empty box (with the placeholder) */
  value: number | null
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  /** whole numbers only */
  whole?: boolean
  label?: string
  placeholder?: string
  title?: string
  style?: CSSProperties
}) {
  const show = (v: number | null) => (v === null ? '' : String(+v.toFixed(4)))
  const [text, setText] = useState(show(value))
  const skip = useRef(false)
  useEffect(() => setText(show(value)), [value])
  const commit = (t: string) => {
    if (skip.current) {
      skip.current = false
      return
    }
    if (t === show(value)) return
    const n = Number(t)
    if (!t.trim() || !Number.isFinite(n)) return setText(show(value))
    const v = Math.min(max, Math.max(min, whole ? Math.round(n) : n))
    setText(show(v))
    if (v !== value) onChange(v)
  }
  return (
    <input
      type="number"
      className="num-input"
      min={Number.isFinite(min) ? min : undefined}
      max={Number.isFinite(max) ? max : undefined}
      step={step}
      value={text}
      placeholder={placeholder}
      title={title}
      aria-label={label}
      style={style}
      onChange={(e) => {
        setText(e.target.value)
        // the up and down arrows (no typing) take effect straight away
        const how = (e.nativeEvent as InputEvent).inputType
        if (!how || how === 'insertReplacementText') commit(e.target.value)
      }}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit(e.currentTarget.value)
        }
        if (e.key === 'Escape' && text !== show(value)) {
          e.stopPropagation()
          skip.current = true
          setText(show(value))
          e.currentTarget.blur()
        }
      }}
    />
  )
}
