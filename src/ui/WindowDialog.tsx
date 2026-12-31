import { useEffect, useMemo, useRef, useState } from 'react'
import { outlinePath, panelOf } from '../geometry/outline'
import { shapeToSvgPath } from '../geometry/polygon'
import { archRange, archTop, asNewProject, composed, composeWindow, DEFAULT_WINDOW, keepComposed, WINDOW_RANGE, type MountainLake, type WindowSize } from '../model/mountainLake'
import type { GlassSheet, Project } from '../model/types'
import { fmtArea, formatFraction } from '../model/units'
import { bigSheets, glassFor } from '../model/windowGlass'
import { InchInput } from './InchInput'
import { Modal } from './Modal'

const PRESETS: [string, number, number, boolean][] = [
  ['Wide', 72, 48, false],
  ['Extra wide', 96, 48, false],
  ['Square', 60, 60, false],
  ['Upright', 48, 72, false],
  ['Arched', 48, 72, true],
]

const COLOURS = new Map(bigSheets().map((g) => [g.id, g.color]))
/** the preview's box (px) */
const BOX = 380

/** Choose the size and shape of a very large window, with the picture composed to fit. */
export function WindowDialog({ onCreate, onClose }: { onCreate: (p: Project, glass: GlassSheet[]) => void; onClose: () => void }) {
  const [width, setWidth] = useState(DEFAULT_WINDOW.width)
  const [height, setHeight] = useState(DEFAULT_WINDOW.height)
  const [arched, setArched] = useState(false)
  /** null: as near a half circle as fits */
  const [rise, setRise] = useState<number | null>(null)
  const size = useMemo<WindowSize>(() => ({ width, height, shape: arched ? archTop(width, height, rise ?? undefined) : undefined }), [width, height, arched, rise])
  const [made, setMade] = useState<{ size: WindowSize; window: MountainLake } | null>(() => {
    const window = composed(size)
    return window ? { size, window } : null
  })
  const [progress, setProgress] = useState(0)
  /** a design to carry on from, when the first go wasn't good enough */
  const [again, setAgain] = useState<MountainLake | null>(null)
  const turn = useRef(0)

  useEffect(() => {
    // one try at a time, so the page stays live
    const steps = again ? composeWindow(size, again.seeds, undefined, ++turn.current) : composeWindow(size)
    let timer = 0
    const next = () => {
      const known = !again && composed(size)
      if (known) return setMade({ size, window: known })
      const step = steps.next()
      if (!step.done) {
        setProgress(step.value)
        timer = window.setTimeout(next)
        return
      }
      const best = again && again.score < step.value.score ? again : step.value
      keepComposed(size, best)
      setAgain(null)
      setProgress(0)
      setMade({ size, window: best })
    }
    timer = window.setTimeout(next)
    return () => window.clearTimeout(timer)
  }, [size, again])

  const ready = made?.size === size && !again ? made.window : null
  const glass = useMemo(() => (made ? glassFor(made.window) : []), [made])
  const { min, max } = WINDOW_RANGE
  const archLimits = archRange(width, height)
  const label = `${formatFraction(width)} × ${formatFraction(height)} in`
  const resize = (w: number, h: number) => {
    setWidth(w)
    setHeight(h)
    // an arch chosen for one size may not fit another
    setRise(null)
    setAgain(null)
  }

  return (
    <Modal title="Mountain Lake: fit your window" onClose={onClose} wide>
      <div className="window-dialog">
        <div>
          <div className="home-presets" role="group" aria-label="Common sizes">
            {PRESETS.map(([name, w, h, arch]) => (
              <button key={name} className={width === w && height === h && arched === arch ? 'active' : ''} onClick={() => (resize(w, h), setArched(arch))}>
                <span className="preset-box" style={{ width: 22 * (w / Math.max(w, h)), height: 22 * (h / Math.max(w, h)), borderRadius: arch ? '11px 11px 2px 2px' : undefined }} />
                <span>
                  {name}
                  <small>
                    {w} × {h} in
                  </small>
                </span>
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Shape">
            <button className={arched ? '' : 'active'} aria-pressed={!arched} onClick={() => setArched(false)}>
              Square top
            </button>
            <button className={arched ? 'active' : ''} aria-pressed={arched} onClick={() => setArched(true)}>
              Arched top
            </button>
          </div>
          {/* Escape puts back the size being typed; it shouldn't close the window as well */}
          <div className="window-sizes" onKeyDown={(e) => e.key === 'Escape' && e.target instanceof HTMLInputElement && e.stopPropagation()}>
            <label>
              <span>Width</span>
              <InchInput value={width} min={min} max={max} onChange={(w) => resize(w, height)} />
            </label>
            <label>
              <span>Height{arched ? ', to the top of the arch' : ''}</span>
              <InchInput value={height} min={min} max={max} onChange={(h) => resize(width, h)} />
            </label>
            {arched && (
              <label>
                <span>Height of the arched part</span>
                <InchInput value={size.shape!.rise!} min={archLimits.min} max={archLimits.max} onChange={setRise} />
              </label>
            )}
          </div>
          <p className="hint">
            {min} to {max} in each way{arched ? `; the arched part ${archLimits.min} to ${archLimits.max} in` : ''}. Measure your opening in a few places each way, use the smallest, and take off a little so the window can go in.
          </p>
          <p className="hint">The picture is arranged afresh for each size, so the pieces stay a practical size to cut.</p>
        </div>
        <div className="window-preview">
          <Preview made={made} faded={!ready} />
          <div className="window-status" role="status">
            {!ready && (
              <>
                <progress max={1} value={progress} aria-label="Arranging the picture" />
                <span className="muted">Arranging the picture to fit {label}…</span>
              </>
            )}
            {ready && (
              <span>
                {ready.pieces.length} pieces, the smallest {fmtArea(ready.smallest)}. Allow about {glass.reduce((t, g) => t + g.quantity, 0)} sheets of 12 × 12 in glass, spares included; the Sheets step shows how many it really takes.
              </span>
            )}
            {ready && ready.score > 0 && (
              <span className="warn-text">
                {ready.problems > 0
                  ? `This size is awkward: the Check step will flag ${ready.problems === 1 ? '1 place' : `${ready.problems} places`} to put right before you cut.`
                  : 'Nothing here fails a check, but a few pieces came out smaller or sharper than they should.'}{' '}
                <button className="link" onClick={() => setAgain(ready)}>
                  Try another arrangement
                </button>{' '}
                or change the size by an inch or two.
              </span>
            )}
          </div>
        </div>
      </div>
      <p className="hint">The glass is listed in your library as still to buy, and the shopping list says how much to get. Glass already there is left as it is. A window this size needs building in sections, with reinforcing bars.</p>
      <div className="form-actions">
        <button onClick={onClose}>Back</button>
        <button className="primary" autoFocus disabled={!ready} onClick={() => ready && onCreate(asNewProject(ready), glass)}>
          Make it {label} →
        </button>
      </div>
    </Modal>
  )
}

function Preview({ made, faded }: { made: { size: WindowSize; window: MountainLake } | null; faded: boolean }) {
  if (!made) return <div className="window-blank" style={{ width: BOX, height: BOX * 0.67 }} />
  const { width, height, shape } = made.size
  const s = BOX / Math.max(width, height)
  const pad = 2 / s
  return (
    <svg className={faded ? 'faded' : ''} width={width * s + 4} height={height * s + 4} viewBox={`${-pad} ${-pad} ${width + 2 * pad} ${height + 2 * pad}`} role="img" aria-label="The window in its glass colours">
      {made.window.pieces.map((p, i) => (
        <path key={i} d={shapeToSvgPath(p.outer, p.holes)} fillRule="evenodd" fill={COLOURS.get(p.glassId)} stroke="#2c2a28" strokeWidth={1.1 / s} />
      ))}
      <path d={outlinePath(panelOf(width, height, shape).lines)} fill="none" stroke="#2c2a28" strokeWidth={3 / s} />
    </svg>
  )
}
