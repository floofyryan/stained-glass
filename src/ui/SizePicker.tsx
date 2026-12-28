import { SHEET_SIZES } from '../model/glass'
import { sizeText } from '../model/shopping'
import { InchInput } from './InchInput'

type Size = { width: number; height: number }
const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height

/** Common sheet sizes in a list, with width and height boxes for anything else. */
export function SizePicker({ value, onChange }: { value: Size; onChange: (s: Size) => void }) {
  const known = SHEET_SIZES.findIndex((s) => sameSize(s, value))
  return (
    <>
      <label className="field">
        Sheet size
        <select value={known} onChange={(e) => +e.target.value >= 0 && onChange(SHEET_SIZES[+e.target.value])}>
          {SHEET_SIZES.map((s, i) => (
            <option key={i} value={i}>
              {sizeText(s)} in
            </option>
          ))}
          <option value={-1}>Custom</option>
        </select>
      </label>
      <label className="field">
        Width
        <InchInput value={value.width} min={0.25} max={96} onChange={(v) => onChange({ ...value, width: v })} />
      </label>
      <label className="field">
        Height
        <InchInput value={value.height} min={0.25} max={96} onChange={(v) => onChange({ ...value, height: v })} />
      </label>
    </>
  )
}

/** A price, or blank when it isn't known. */
export function PriceInput({ value, onChange, label }: { value: number | undefined; onChange: (v: number | undefined) => void; label?: string }) {
  return (
    <input
      className="price-input"
      type="number"
      min={0}
      step="0.01"
      placeholder="none"
      aria-label={label}
      value={value ?? ''}
      onChange={(e) => {
        const v = parseFloat(e.target.value)
        onChange(Number.isFinite(v) ? Math.max(0, v) : undefined)
      }}
    />
  )
}
