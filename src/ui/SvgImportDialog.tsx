import { outlinePath, panelOf } from '../geometry/outline'
import { useMemo, useState } from 'react'
import { lineToSvgPath } from '../geometry/bezier'
import { hangingLines } from '../geometry/hanging'
import { detectPieces } from '../geometry/regions'
import { dedupeLines } from '../geometry/shapes'
import { placeDrawing, readSvg, type PlaceOptions } from '../io/svgImport'
import { fmtIn } from '../model/units'
import { newLineId, useStore, type PendingSvg } from '../store/store'
import { addPicture } from './dropIn'
import { InchInput } from './InchInput'
import { Modal } from './Modal'
import { openText } from './workflow'

export function SvgImportDialog({ pending }: { pending: PendingSvg }) {
  const project = useStore((s) => s.project)
  const panel = panelOf(project.width, project.height, project.shape)
  const { set, update } = useStore.getState()
  const [size, setSize] = useState<PlaceOptions['size']>('fit')
  const [margin, setMargin] = useState(0)
  const [width, setWidth] = useState(Math.min(project.width, project.height) * 0.6)
  const [join, setJoin] = useState(1 / 32)
  const [clip, setClip] = useState(true)
  const [keepLines, setKeepLines] = useState(true)
  const close = () => set({ pendingSvg: null })

  const read = useMemo(() => {
    try {
      return { ok: readSvg(pending.text) }
    } catch (e) {
      return { err: (e as Error).message }
    }
  }, [pending.text])

  const placed = useMemo(() => {
    if (!read.ok) return []
    let n = 0
    return placeDrawing(read.ok, project.width, project.height, { size, width, margin, join, clip }, () => `prev${n++}`, panel)
  }, [read, project.width, project.height, size, width, margin, join, clip, panel])

  const check = useMemo(() => {
    if (!placed.length || placed.length > 3000) return null
    const all = keepLines ? [...project.lines, ...dedupeLines(placed, project.lines)] : placed
    try {
      const r = detectPieces(project.width, project.height, all, panel.rect ? {} : { outline: panel.lines })
      return { pieces: r.pieces.length, gaps: r.gaps.length, hanging: hangingLines(all, r.looseEnds).length }
    } catch {
      return null
    }
  }, [placed, project.lines, project.width, project.height, keepLines, panel])

  const doImport = () => {
    let ids: string[] = []
    update((p) => {
      const fresh = placed.map((l) => ({ ...l, id: newLineId() }))
      const base = keepLines ? p.lines : []
      const add = dedupeLines(fresh, base)
      ids = add.map((l) => l.id)
      return { ...p, lines: [...base, ...add] }
    })
    set({ pendingSvg: null, selection: ids, tool: 'select', mode: 'draw' })
  }
  const asPicture = async () => {
    close()
    await addPicture(new Blob([pending.text], { type: 'image/svg+xml' }), pending.name.replace(/\.svg$/i, ''))
    set({ tool: 'image' })
  }

  const s = 300 / Math.max(project.width, project.height)
  return (
    <Modal title={`Import drawing: ${pending.name}`} onClose={close} wide>
      {read.err ? (
        <>
          <p className="warn-text">{read.err}</p>
          <div className="form-actions">
            <button onClick={close}>Close</button>
          </div>
        </>
      ) : (
        <div className="svg-import">
          <div className="svg-preview">
            <svg width={project.width * s + 20} height={project.height * s + 20} viewBox={`${-10 / s} ${-10 / s} ${project.width + 20 / s} ${project.height + 20 / s}`}>
              <path d={outlinePath(panel.lines)} fill="#f7f3ea" stroke="#2c2a28" strokeWidth={2 / s} />
              {keepLines && project.lines.map((l) => <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#b9b2a5" strokeWidth={1.2 / s} />)}
              {placed.map((l) => (
                <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#2f6fbf" strokeWidth={1.6 / s} />
              ))}
            </svg>
            <p className="muted">
              {placed.length} line{placed.length === 1 ? '' : 's'} from the drawing ({fmtIn(read.ok!.width)} × {fmtIn(read.ok!.height)} as saved)
              {check && ` · ${check.pieces} pieces`}
              {check && check.gaps + check.hanging > 0 && ` · ${openText(check)} to tidy`}
            </p>
            {read.ok!.warnings.map((w) => (
              <p key={w} className="warn-text">
                {w}
              </p>
            ))}
            {placed.length === 0 && <p className="warn-text">No lines or shapes were found in this drawing.</p>}
            {placed.length > 1500 && <p className="warn-text">That's a lot of lines. Simplify the drawing first if the app gets slow.</p>}
          </div>
          <div className="svg-options">
            <h3>Size</h3>
            <div className="radio-list">
              <label>
                <input type="radio" checked={size === 'fit'} onChange={() => setSize('fit')} /> Fit the panel
              </label>
              {size === 'fit' && (
                <label className="row indent">
                  <span>Margin</span>
                  <InchInput value={margin} min={0} max={Math.min(project.width, project.height) / 3} onChange={setMargin} />
                </label>
              )}
              <label>
                <input type="radio" checked={size === 'width'} onChange={() => setSize('width')} /> Set the width
              </label>
              {size === 'width' && (
                <label className="row indent">
                  <span>Width</span>
                  <InchInput value={width} min={0.25} max={240} onChange={setWidth} />
                </label>
              )}
              <label>
                <input type="radio" checked={size === 'actual'} onChange={() => setSize('actual')} /> Size saved in the file
              </label>
            </div>
            <h3>Clean up</h3>
            <label className="row">
              <span>Join ends closer than</span>
              <InchInput value={join} min={0} max={0.5} onChange={setJoin} />
            </label>
            <label className="check">
              <input type="checkbox" checked={clip} onChange={(e) => setClip(e.target.checked)} /> Cut lines at the panel edge
            </label>
            {project.lines.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={keepLines} onChange={(e) => setKeepLines(e.target.checked)} /> Keep the lines already drawn
              </label>
            )}
            <p className="hint">Each outline in the drawing becomes lead. Shapes that touch share one line. Afterwards the new lines are selected, so you can drag them into place or delete them.</p>
            <div className="form-actions">
              <button onClick={asPicture}>Trace over it instead</button>
              <button className="primary" disabled={!placed.length} onClick={doImport}>
                Add as lead lines
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
