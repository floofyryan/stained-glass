import { useMemo, useState } from 'react'
import { boxOf } from '../geometry/arrange'
import type { LeadLine } from '../model/types'
import { copySelection, duplicateSelection, flipSelection, pasteLines, sizeSelection, turnSelection } from '../store/arrange'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'

/** Copy, turn, flip and resize what is selected; paste what was copied. */
export function ArrangeSection({ sel }: { sel: LeadLine[] }) {
  const clip = useStore((s) => s.clip)
  const [deg, setDeg] = useState('45')
  const [keep, setKeep] = useState(true)
  const box = useMemo(() => (sel.length ? boxOf(sel) : null), [sel])
  if (!box)
    return clip ? (
      <section>
        <button onClick={() => pasteLines()} title="Paste the copied lines (Ctrl+V pastes them at the pointer)">
          Paste {clip.lines.length} line{clip.lines.length === 1 ? '' : 's'}
        </button>
      </section>
    ) : null
  const w = box.maxX - box.minX
  const h = box.maxY - box.minY
  const turn = () => {
    const d = parseFloat(deg)
    if (Number.isFinite(d) && d % 360) turnSelection(d)
  }
  return (
    <section>
      <h3>Arrange</h3>
      <div className="row small">
        <button onClick={copySelection} title="Copy (Ctrl+C), then paste at the pointer (Ctrl+V)">
          Copy
        </button>
        <button onClick={duplicateSelection} title="Make a copy beside this one (Ctrl+D)">
          Duplicate
        </button>
        {clip && (
          <button onClick={() => pasteLines()} title="Paste (Ctrl+V)">
            Paste
          </button>
        )}
      </div>
      <div className="row small">
        <button onClick={() => turnSelection(-90)} title="A quarter turn to the left" aria-label="Turn left">
          ⟲ 90°
        </button>
        <button onClick={() => turnSelection(90)} title="A quarter turn to the right" aria-label="Turn right">
          ⟳ 90°
        </button>
        <button onClick={() => flipSelection('x')} title="Flip left to right" aria-label="Flip left to right">
          ⇋ Flip
        </button>
        <button onClick={() => flipSelection('y')} title="Flip top to bottom" aria-label="Flip top to bottom">
          ⇅ Flip
        </button>
      </div>
      <div className="row">
        <label htmlFor="turn-by">Turn by</label>
        <span className="inch-input">
          <input id="turn-by" value={deg} onChange={(e) => setDeg(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && turn()} />
          <span className="unit">°</span>
        </span>
        <button onClick={turn}>Turn</button>
      </div>
      {w > 1e-3 && (
        <div className="row">
          <label>Width</label>
          <InchInput value={w} min={0.1} max={240} onChange={(v) => sizeSelection(v, keep ? (h * v) / w : h)} />
        </div>
      )}
      {h > 1e-3 && (
        <div className="row">
          <label>Height</label>
          <InchInput value={h} min={0.1} max={240} onChange={(v) => sizeSelection(keep ? (w * v) / h : w, v)} />
        </div>
      )}
      {w > 1e-3 && h > 1e-3 && (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep proportions
        </label>
      )}
      <p className="hint">Lines joined to these stretch to follow. Pasted lines move freely until you select something else.</p>
    </section>
  )
}
