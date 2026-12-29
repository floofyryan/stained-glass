import { useState } from 'react'
import { boxOf } from '../geometry/arrange'
import { lineToSvgPath } from '../geometry/bezier'
import type { Motif } from '../model/fileFormat'
import { placeShape } from '../store/arrange'
import { useStore } from '../store/store'

function Thumb({ shape }: { shape: Motif }) {
  const b = boxOf(shape.lines)
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.1) * 1.15
  const [x, y] = [(b.minX + b.maxX - size) / 2, (b.minY + b.maxY - size) / 2]
  return (
    <svg viewBox={`${x} ${y} ${size} ${size}`} width="56" height="56" fill="none" stroke="currentColor" strokeWidth={size / 34} strokeLinecap="round" aria-hidden>
      <path d={shape.lines.map(lineToSvgPath).join('')} />
    </svg>
  )
}

/** Shapes the user has kept: click one to place it. */
export function MyShapes() {
  const shapes = useStore((s) => s.motifs)
  const { set } = useStore.getState()
  const [removing, setRemoving] = useState<string | null>(null)
  const gone = shapes.find((m) => m.id === removing)
  return (
    <section>
      <h3>My shapes</h3>
      {shapes.length > 0 && (
        <div className="my-shapes">
          {shapes.map((m) => (
            <div key={m.id}>
              <button title={`Place ${m.name}`} onClick={() => placeShape(m.id)}>
                <Thumb shape={m} />
                <span>{m.name}</span>
              </button>
              <button className="remove" aria-label={`Remove ${m.name}`} title="Remove from My shapes" onClick={() => setRemoving(m.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {gone && (
        <div className="row small">
          <span>Remove “{gone.name}”?</span>
          <button
            className="danger"
            onClick={() => {
              set({ motifs: shapes.filter((m) => m.id !== gone.id) })
              setRemoving(null)
            }}
          >
            Remove
          </button>
          <button onClick={() => setRemoving(null)}>Keep</button>
        </div>
      )}
      <p className="hint">{shapes.length ? 'Click one to place it in the middle of the panel, then move, turn or resize it.' : 'Select some lines and choose “Save as a shape…” to keep them here, for any design.'}</p>
    </section>
  )
}
