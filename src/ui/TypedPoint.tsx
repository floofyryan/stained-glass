import { useEffect, useRef } from 'react'

export type Typed = { length: string; angle: string }

/** Length and angle boxes that open beside a line being drawn, as soon as a number is typed. */
export function TypedPoint({ value, left, top, onChange, onPlace, onClose }: { value: Typed; left: number; top: number; onChange: (v: Typed) => void; onPlace: () => void; onClose: () => void }) {
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => {
    first.current?.focus()
    first.current?.setSelectionRange(99, 99)
  }, [])
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Enter') onPlace()
    else onClose()
  }
  return (
    <div className="typed-point" style={{ left, top }} onKeyDown={keys}>
      <label>
        Length
        <input ref={first} value={value.length} onChange={(e) => onChange({ ...value, length: e.target.value })} />
      </label>
      <label>
        Angle
        <input value={value.angle} placeholder="pointer" onChange={(e) => onChange({ ...value, angle: e.target.value })} />
      </label>
      <span>Enter to place · 90 is straight up</span>
    </div>
  )
}
