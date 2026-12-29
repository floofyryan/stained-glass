import { shapeToSvgPath } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import { usePieces } from '../store/analysis'
import { markPieces, stagesFor, toggleStage, useBench } from '../store/build'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { LeadLines, useLibraryMap } from './glassLayers'
import { PieceNumbers } from './layers'
import { NextStep } from './NextStep'

/** What is still to do for the chosen stage is in its own colour; what is done fades to a tick. */
function BenchOverlay({ done }: { done: (p: Piece) => boolean }) {
  const { pieces, assigned } = usePieces()
  const lib = useLibraryMap()
  const left = pieces.filter((p) => !done(p))
  return (
    <g>
      {pieces.map((p) => {
        const a = assigned.get(p.id)
        return <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fillRule="evenodd" className={done(p) ? 'bench-done' : ''} fill={done(p) ? undefined : (a?.ready?.color ?? lib.get(a?.glassId ?? '')?.color ?? '#fff')} />
      })}
      <LeadLines />
      {pieces.filter(done).map((p) => {
        const s = Math.min(0.5, Math.sqrt(p.area) * 0.28)
        return <path key={p.id} className="bench-tick" d={`M${p.label.x - s} ${p.label.y}l${s * 0.7} ${s * 0.7}l${s * 1.3} ${-s * 1.5}`} strokeWidth={s * 0.32} />
      })}
      <PieceNumbers pieces={left} />
    </g>
  )
}

export function BuildMode() {
  const { pieces, assigned } = usePieces()
  const lib = useLibraryMap()
  const { stage, changed } = useBench()
  const method = useStore((s) => s.project.seams.method)
  const at = useStore((s) => s.stage)
  const { set } = useStore.getState()
  const stages = stagesFor(method)
  const step = stages[at - 1]
  const has = (p: Piece, n: number) => (stage.get(p.id) ?? 0) >= n
  const left = pieces.filter((p) => !has(p, at))
  const byGlass = new Map<string, Piece[]>()
  for (const p of left) {
    const a = assigned.get(p.id)
    const name = a?.ready?.name ?? lib.get(a?.glassId ?? '')?.name ?? 'No glass chosen'
    byGlass.set(name, [...(byGlass.get(name) ?? []), p])
  }
  return (
    <>
      <Canvas
        onPieceClick={(id) => {
          const p = pieces.find((x) => x.id === id)
          if (p) toggleStage(p, stage.get(p.id) ?? 0, at)
        }}
      >
        <BenchOverlay done={(p) => has(p, at)} />
      </Canvas>
      <div className="side-panel">
        <section>
          <h3>Workbench</h3>
          <div className="bench-stages" role="radiogroup" aria-label="What you are doing">
            {stages.map((s, i) => {
              const n = pieces.filter((p) => has(p, i + 1)).length
              return (
                <button key={s.done} role="radio" aria-checked={at === i + 1} className={at === i + 1 ? 'active' : ''} onClick={() => set({ stage: i + 1 })}>
                  <span>{s.done}</span>
                  <progress max={Math.max(1, pieces.length)} value={n} aria-label={`${n} of ${pieces.length}`} />
                  <span className="num">
                    {n} / {pieces.length}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="hint">Choose what you are doing, then tap each piece as you finish it, on the pattern or in the list. Tap a ticked piece to take the tick off. Ticking a later stage ticks the ones before it.</p>
          {changed.length > 0 && (
            <p className="warn-text">
              {changed.length === 1 ? `Piece ${changed[0].number} was` : `Pieces ${changed.map((p) => p.number).join(', ')} were`} ticked before and {changed.length === 1 ? 'has' : 'have'} been redrawn since, so {changed.length === 1 ? 'it needs' : 'they need'} making again.
            </p>
          )}
        </section>
        <section>
          <h3>
            Left to {step.doing}: {left.length}
          </h3>
          {!left.length && <p className="ok">Every piece is {step.done.toLowerCase()}.</p>}
          {[...byGlass].sort((a, b) => a[0].localeCompare(b[0])).map(([name, ps]) => (
            <div key={name} className="bench-group">
              <b>{name}</b>
              <div>
                {[...ps].sort((a, b) => a.number - b.number).map((p) => (
                  <button key={p.id} aria-label={`Piece ${p.number} ${step.done.toLowerCase()}`} onClick={() => markPieces([p], at)}>
                    {p.number}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {left.length > 1 && (
            <button className="small-btn" onClick={() => markPieces(left, at)}>
              Tick all {left.length} as {step.done.toLowerCase()}
            </button>
          )}
        </section>
        <NextStep mode="build" />
      </div>
    </>
  )
}
