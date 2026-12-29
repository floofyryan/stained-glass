import { clearPaint } from '../store/paint'
import { useStore } from '../store/store'

const WIDTHS: [number, string][] = [
  [1 / 32, 'Fine'],
  [1 / 16, 'Medium'],
  [1 / 8, 'Bold'],
]

export function PaintOptions() {
  const brush = useStore((s) => s.brush)
  const n = useStore((s) => s.project.paint?.length ?? 0)
  const { set } = useStore.getState()
  return (
    <section>
      <h3>Painted details</h3>
      <div className="seg">
        <button className={brush.erase ? '' : 'active'} onClick={() => set({ brush: { ...brush, erase: false } })}>
          Draw
        </button>
        <button className={brush.erase ? 'active' : ''} onClick={() => set({ brush: { ...brush, erase: true } })}>
          Rub out
        </button>
      </div>
      {!brush.erase && (
        <div className="seg">
          {WIDTHS.map(([w, label]) => (
            <button key={label} className={brush.width === w ? 'active' : ''} onClick={() => set({ brush: { ...brush, width: w } })}>
              {label}
            </button>
          ))}
        </div>
      )}
      {n > 0 && (
        <button className="danger" onClick={clearPaint}>
          Rub out all {n}
        </button>
      )}
      <p className="hint">For eyes, feathers and leaf veins. They print in grey on the pattern and the templates, never divide the glass, and move with the piece they are on.</p>
    </section>
  )
}
