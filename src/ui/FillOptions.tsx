import { FILL_SIZES, type FillKind } from '../geometry/fills'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'

const KINDS: { id: FillKind; label: string; icon: string }[] = [
  { id: 'diamond', label: 'Diamonds', icon: 'M3 9l6-6 12 12-6 6L3 9M9 21l12-12-6-6L3 15l6 6' },
  { id: 'square', label: 'Squares', icon: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18' },
  { id: 'brick', label: 'Bricks', icon: 'M3 4h18v16H3zM3 9.3h18M3 14.7h18M12 4v5.3M7 9.3v5.4M17 9.3v5.4M12 14.7V20' },
  { id: 'ray', label: 'Rays', icon: 'M12 12V3M12 12v9M12 12h9M12 12H3M12 12l6.5-6.5M12 12l-6.5 6.5M12 12l6.5 6.5M12 12L5.5 5.5' },
]

export function FillOptions() {
  const fill = useStore((s) => s.fill)
  const { set } = useStore.getState()
  const patch = (p: Partial<typeof fill>) => set({ fill: { ...fill, ...p } })
  return (
    <section>
      <h3>Background fill</h3>
      <div className="seg icons">
        {KINDS.map((k) => (
          <button key={k.id} className={fill.kind === k.id ? 'active' : ''} title={k.label} aria-label={k.label} onClick={() => patch({ kind: k.id, ...FILL_SIZES[k.id] })}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
              <path d={k.icon} />
            </svg>
          </button>
        ))}
      </div>
      {fill.kind === 'ray' ? (
        <>
          <div className="row">
            <label htmlFor="fill-rays">Rays</label>
            <input id="fill-rays" type="number" min={2} max={48} value={fill.count} onChange={(e) => patch({ count: Math.max(2, Math.min(48, Math.round(+e.target.value) || 2)) })} />
          </div>
          <div className="row">
            <label htmlFor="fill-from">Start from</label>
            <select id="fill-from" value={fill.from} onChange={(e) => patch({ from: e.target.value as typeof fill.from })}>
              <option value="click">Where I click</option>
              <option value="middle">Middle of the panel</option>
              <option value="bottom">Middle of the bottom edge</option>
            </select>
          </div>
        </>
      ) : (
        <>
          <div className="row">
            <label>{fill.kind === 'brick' ? 'Brick width' : 'Width'}</label>
            <InchInput value={fill.width} min={0.25} max={24} onChange={(width) => patch({ width })} />
          </div>
          <div className="row">
            <label>{fill.kind === 'brick' ? 'Brick height' : 'Height'}</label>
            <InchInput value={fill.height} min={0.25} max={24} onChange={(height) => patch({ height })} />
          </div>
        </>
      )}
      <p className="hint">Point at a piece to see it filled, then click. The new pieces keep its glass, and slivers along the edge are left out where they can be.</p>
    </section>
  )
}
