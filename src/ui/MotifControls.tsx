import { lineToSvgPath } from '../geometry/bezier'
import { DEFAULT_MOTIF, motif, MOTIFS, type MotifKind, type MotifOptions, type PetalKind } from '../geometry/motifs'

const drawn = new Map<MotifKind, string>()
/** A shape as an svg path, in a box from -1.1 to 1.1. */
function motifPath(k: MotifKind) {
  let d = drawn.get(k)
  if (!d) drawn.set(k, (d = motif(k, DEFAULT_MOTIF, () => '').lines.map(lineToSvgPath).join('')))
  return d
}
const PLAIN = {
  rect: 'M-0.9 -0.65H0.9V0.65H-0.9Z',
  circle: 'M0 -0.9A0.9 0.9 0 1 0 0.01 -0.9Z',
  ellipse: 'M0 -0.65A0.95 0.65 0 1 0 0.01 -0.65Z',
  polygon: 'M0 -0.95L0.82 -0.48V0.48L0 0.95L-0.82 0.48V-0.48Z',
  star: 'M0 -1L0.24 -0.33L0.95 -0.31L0.39 0.13L0.59 0.81L0 0.41L-0.59 0.81L-0.39 0.13L-0.95 -0.31L-0.24 -0.33Z',
}
export type PickShape = keyof typeof PLAIN | MotifKind

/** Buttons for the shapes that can be drawn: plain ones, then flowers and the like. */
export function ShapePicker<K extends PickShape>({ plain, motifs = true, value, onChange }: { motifs?: boolean; plain: { id: K; label: string }[]; value: K | MotifKind; onChange: (k: K | MotifKind) => void }) {
  return (
    <div className="pattern-grid" role="radiogroup" aria-label="Shape">
      {[...plain, ...(motifs ? MOTIFS : [])].map((k) => (
        <button key={k.id} role="radio" aria-checked={value === k.id} className={value === k.id ? 'active' : ''} title={k.label} onClick={() => onChange(k.id)}>
          <svg viewBox="-1.1 -1.1 2.2 2.2" width="26" height="26" aria-hidden style={{ strokeWidth: 0.11 }}>
            <path d={k.id in PLAIN ? PLAIN[k.id as keyof typeof PLAIN] : motifPath(k.id as MotifKind)} />
          </svg>
          {k.label}
        </button>
      ))}
    </div>
  )
}

/** Petals, fullness and middle: what a flower (or a leaf) is like. */
export function MotifControls({ value: o, onChange, flower, few }: { value: MotifOptions; onChange: (c: Partial<MotifOptions>) => void; flower: boolean; /** only 4 or 8 petals fit the pattern */ few?: boolean }) {
  return (
    <>
      {flower && (
        <>
          <div className="row">
            <label>Petals</label>
            {few ? (
              <select value={o.petals > 6 ? 8 : 4} aria-label="Petals" onChange={(e) => onChange({ petals: +e.target.value })}>
                <option value={4}>4</option>
                <option value={8}>8</option>
              </select>
            ) : (
              <>
                <input type="range" min={3} max={12} value={o.petals} aria-label="Petals" onChange={(e) => onChange({ petals: +e.target.value })} />
                <span className="num">{o.petals}</span>
              </>
            )}
          </div>
          <div className="row">
            <label>Petal shape</label>
            <select value={o.petal} aria-label="Petal shape" onChange={(e) => onChange({ petal: e.target.value as PetalKind })}>
              <option value="round">Round</option>
              <option value="pointed">Pointed</option>
              <option value="notched">Notched</option>
            </select>
          </div>
        </>
      )}
      <div className="row">
        <label>Fullness</label>
        <input type="range" min={0.2} max={1} step={0.05} value={o.full} aria-label="Fullness" onChange={(e) => onChange({ full: +e.target.value })} />
        <span className="num">{Math.round(o.full * 100)}%</span>
      </div>
      {flower && (
        <div className="row">
          <label>Middle size</label>
          <input type="range" min={0.1} max={0.6} step={0.05} value={o.eye} aria-label="Middle size" onChange={(e) => onChange({ eye: +e.target.value })} />
          <span className="num">{Math.round(o.eye * 100)}%</span>
        </div>
      )}
    </>
  )
}
