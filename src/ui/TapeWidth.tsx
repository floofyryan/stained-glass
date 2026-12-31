import { useEffect, useMemo, useState } from 'react'
import { glassShowing, inSmallTape, seamWidth, TAPE_RANGE, TAPES, USUAL_TAPE } from '../geometry/seams'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { setSmallTape } from '../store/assign'
import { averageWidth, edgeShape, TAPE_EDGES } from '../geometry/tapeEdge'
import type { TapeEdge } from '../model/types'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'

/** Asks how wide the copper tape is, and says what that does to the solder lines and the smallest piece. */
export function TapeWidth() {
  const seams = useStore((s) => s.project.seams)
  const { pieces, assigned } = usePieces()
  const { update } = useStore.getState()
  const smallest = useMemo(() => (pieces.length ? pieces.reduce((a, b) => (b.area < a.area ? b : a)) : null), [pieces])
  const shows = useMemo(() => (smallest ? Math.round(glassShowing(smallest, seams, averageWidth(seams, !!assigned.get(smallest.id)?.smallTape)) * 100) : 0), [smallest, seams, assigned])
  if (seams.method !== 'foil') return null
  const { tape } = seams
  const choose = (v: number) => {
    if (v !== tape) update((p) => ({ ...p, seams: { ...p.seams, tape: v } }), { label: `${fmtIn(v, 32)} copper tape`, kind: 'settings' })
  }
  return (
    <div className="tape">
      <h4>{tape ? 'Copper tape' : 'What width of copper tape will you use?'}</h4>
      <div className="seg" role="group" aria-label="Copper tape width">
        {TAPES.map((v) => (
          <button key={v} className={v === tape ? 'active' : ''} aria-pressed={v === tape} onClick={() => choose(v)}>
            {fmtIn(v, 32)}
          </button>
        ))}
      </div>
      {tape ? (
        <>
          <div className="row">
            <label>Other</label>
            <InchInput value={tape} min={TAPE_RANGE.min} max={TAPE_RANGE.max} denominator={64} onChange={choose} title={`${fmtIn(TAPE_RANGE.min, 32)} to ${fmtIn(TAPE_RANGE.max)}`} />
          </div>
          <EdgePicker name="edge" />
          <p className="hint">Solder lines {seams.edge ? 'up to' : 'about'} {fmtIn(seamWidth(seams), 32)} wide, on 1/8" glass.{seams.edge && ' Printed lines are straight, at the full width.'}</p>
          <SmallTape />
          {smallest && (
            <p className={shows < 50 ? 'hint warn-text' : 'hint'}>
              Your smallest piece (#{smallest.number}) will show about {shows}% of its glass.
              {shows < 50 && ' Narrower tape, or a bigger piece, would show more.'}
            </p>
          )}
        </>
      ) : (
        <p className="hint">It sets how wide the solder lines are. {fmtIn(USUAL_TAPE, 32)} is the usual choice, and is shown until you pick.</p>
      )}
    </div>
  )
}

/** A length of tape with the given edge, for the picker's buttons. */
function samplePath(id: TapeEdge | undefined): string {
  const e = edgeShape(id)
  const edge = Array.from({ length: 41 }, (_, i) => ({ x: i, y: e ? 2 + 5 * (1 - e.at(((i / 40) * (id === 'deckle' ? 1 : 4)) % 1)) : 2 }))
  const line = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x} ${p.y.toFixed(2)}`).join('L')
  return `M${line(edge)}L${line(edge.map((p) => ({ x: p.x, y: 20 - p.y })).reverse())}Z`
}

/** Plain tape, or one with a shaped edge. */
function EdgePicker({ name }: { name: 'edge' | 'smallEdge' }) {
  const value = useStore((s) => s.project.seams[name])
  const { update } = useStore.getState()
  const choose = (id: TapeEdge | undefined, label: string) => {
    if (id === value) return
    update((p) => {
      const { [name]: _, ...rest } = p.seams
      return { ...p, seams: id ? { ...rest, [name]: id } : rest }
    }, { label: `${label} ${name === 'edge' ? 'tape' : 'small tape'}`, kind: 'settings' })
  }
  return (
    <div className="tape-edges" role="group" aria-label={name === 'edge' ? 'Tape edge' : 'Smaller tape edge'}>
      {[{ id: undefined, name: 'Straight' }, ...TAPE_EDGES].map((e) => (
        <button key={e.name} className={e.id === value ? 'active' : ''} aria-pressed={e.id === value} onClick={() => choose(e.id, e.name)}>
          <svg viewBox="0 0 40 20" width={36} height={18} aria-hidden>
            <path d={samplePath(e.id)} />
          </svg>
          {e.name}
        </button>
      ))}
    </div>
  )
}

/** A second tape for the pieces the user chooses, by clicking them or by size. */
function SmallTape() {
  const seams = useStore((s) => s.project.seams)
  const picking = useStore((s) => s.pickTape)
  const symmetric = useStore((s) => s.symmetry.mode !== 'off')
  const { pieces, assigned } = usePieces()
  const { set, update } = useStore.getState()
  const [under, setUnder] = useState(2)
  // clicks go back to normal when this leaves the screen
  useEffect(() => () => useStore.getState().set({ pickTape: false }), [])
  const main = seams.tape ?? USUAL_TAPE
  const { smallTape } = seams
  const choose = (v: number | undefined) => {
    if (v === smallTape) return
    update((p) => {
      const { smallTape: _, ...rest } = p.seams
      return { ...p, seams: v ? { ...rest, smallTape: v } : rest }
    }, { label: v ? `${fmtIn(v, 32)} small tape` : 'One tape everywhere', kind: 'settings' })
  }
  if (!smallTape)
    return (
      <button onClick={() => {
        choose(TAPES.filter((v) => v < main).pop() ?? TAPE_RANGE.min)
        set({ pickTape: true })
      }}>
        Use a smaller tape on some pieces…
      </button>
    )
  const taped = inSmallTape(pieces, assigned, seams)
  const more = pieces.filter((p) => p.area < under && !assigned.get(p.id)?.smallTape)
  return (
    <div className="tape">
      <h4>Smaller tape</h4>
      <div className="seg" role="group" aria-label="Smaller tape width">
        {TAPES.map((v) => (
          <button key={v} className={v === smallTape ? 'active' : ''} aria-pressed={v === smallTape} onClick={() => choose(v)}>
            {fmtIn(v, 32)}
          </button>
        ))}
      </div>
      <div className="row">
        <label>Other</label>
        <InchInput value={smallTape} min={TAPE_RANGE.min} max={TAPE_RANGE.max} denominator={64} onChange={choose} />
      </div>
      <EdgePicker name="smallEdge" />
      <label className="switch">
        <input type="checkbox" checked={picking} onChange={(e) => set({ pickTape: e.target.checked })} />
        <span className="track" />
        Choose pieces
      </label>
      {picking && (
        <>
          <p className="hint">Click a piece to give it the smaller tape. Click it again to put it back. {symmetric ? 'Symmetry is on, so matching pieces change too.' : 'To change matching pieces together, turn on Symmetry in Draw.'}</p>
          <div className="row">
            <label>Under</label>
            <input type="number" aria-label="Under this many square inches" min={0} step={0.25} value={under} onChange={(e) => setUnder(Math.max(0, +e.target.value))} style={{ width: 64 }} />
            <span className="num">sq in</span>
            <button disabled={!more.length} onClick={() => setSmallTape(more, true)}>
              Add {more.length}
            </button>
          </div>
        </>
      )}
      <p className={taped.length ? 'hint' : 'hint warn-text'}>
        {taped.length ? `On ${taped.length} of ${pieces.length} pieces: ${taped.map((p) => p.number).sort((a, b) => a - b).join(', ')}.` : 'No pieces have it yet.'}
      </p>
      <div className="row small">
        {taped.length > 0 && <button onClick={() => setSmallTape(taped, false)}>Clear pieces</button>}
        <button onClick={() => choose(undefined)}>One tape everywhere</button>
      </div>
    </div>
  )
}
