import { flattenLine, isCurve, quadToCubic, splitLine } from '../geometry/bezier'
import { dist, lerp, perp, sub, norm, add, scale } from '../geometry/vec'
import type { LeadLine } from '../model/types'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { InchInput } from './InchInput'

const lineLength = (l: LeadLine) => {
  const pts = flattenLine(l)
  let s = 0
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i])
  return s
}

export function DrawPanel() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const snapGrid = useStore((s) => s.snapGrid)
  const gridSize = useStore((s) => s.gridSize)
  const showNumbers = useStore((s) => s.showNumbers)
  const { update, set, focusOn, deleteLines } = useStore.getState()
  const { pieces, gaps, looseEnds, dangling } = usePieces()
  const trace = project.trace

  const resize = (w: number, h: number, scaleLines: boolean) => {
    update((p) => {
      if (!scaleLines) return { ...p, width: w, height: h }
      const sx = w / p.width
      const sy = h / p.height
      const f = <T extends { x: number; y: number } | undefined>(q: T): T => (q ? ({ x: q.x * sx, y: q.y * sy } as T) : q)
      return {
        ...p,
        width: w,
        height: h,
        lines: p.lines.map((l) => ({ ...l, p0: f(l.p0), p1: f(l.p1), c1: f(l.c1), c2: f(l.c2) })),
        assignments: p.assignments.map((a) => ({ ...a, seed: f(a.seed) })),
      }
    })
  }

  const loadImage = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const aspect = img.naturalHeight / img.naturalWidth
        const width = Math.min(project.width, project.height / aspect)
        update((p) => ({
          ...p,
          trace: { dataUrl: reader.result as string, x: 0, y: 0, width, aspect, opacity: 0.5, visible: true, locked: false },
        }))
      }
      img.src = reader.result as string
    }
    reader.readAsDataURL(file)
  }

  const closeGap = (i: number) => {
    const g = gaps[i]
    update((p) => ({
      ...p,
      lines: p.lines.map((l) =>
        dist(l.p0, g.at) < 1e-6 ? { ...l, p0: g.to } : dist(l.p1, g.at) < 1e-6 ? { ...l, p1: g.to } : l,
      ),
    }))
  }

  const closeAllGaps = () => {
    update((p) => ({
      ...p,
      lines: p.lines.map((l) => {
        let nl = l
        for (const g of gaps) {
          if (dist(nl.p0, g.at) < 1e-6) nl = { ...nl, p0: g.to }
          if (dist(nl.p1, g.at) < 1e-6) nl = { ...nl, p1: g.to }
        }
        return nl
      }),
    }))
  }

  const sel = project.lines.filter((l) => selection.includes(l.id))
  const one = sel.length === 1 ? sel[0] : null

  const toggleCurve = (l: LeadLine) => {
    update((p) => ({
      ...p,
      lines: p.lines.map((x) => {
        if (x.id !== l.id) return x
        if (isCurve(x)) return { id: x.id, p0: x.p0, p1: x.p1 }
        const m = lerp(x.p0, x.p1, 0.5)
        const off = scale(perp(norm(sub(x.p1, x.p0))), dist(x.p0, x.p1) * 0.2)
        return { ...x, ...quadToCubic(x.p0, add(m, scale(off, 2)), x.p1) }
      }),
    }))
  }

  const split = (l: LeadLine) => {
    const [a, b] = splitLine(l, 0.5, newLineId(), newLineId())
    update((p) => ({ ...p, lines: p.lines.flatMap((x) => (x.id === l.id ? [a, b] : [x])) }))
    set({ selection: [a.id, b.id] })
  }

  return (
    <div className="side-panel">
      <section>
        <h3>Panel size</h3>
        <div className="row">
          <label>Width</label>
          <InchInput value={project.width} min={1} max={120} onChange={(w) => resize(w, project.height, false)} />
        </div>
        <div className="row">
          <label>Height</label>
          <InchInput value={project.height} min={1} max={120} onChange={(h) => resize(project.width, h, false)} />
        </div>
        <div className="row small">
          <button onClick={() => resize(project.height, project.width, false)}>Swap</button>
          <button
            title="Scale the drawing to a new size"
            onClick={() => {
              const s = prompt('Scale design to new width (inches):', String(project.width))
              const w = s ? Number(s) : NaN
              if (w > 0) resize(w, (project.height * w) / project.width, true)
            }}
          >
            Scale design…
          </button>
        </div>
      </section>

      <section>
        <h3>Snapping & view</h3>
        <label className="check">
          <input type="checkbox" checked={snapGrid} onChange={(e) => set({ snapGrid: e.target.checked })} /> Snap to grid
        </label>
        {snapGrid && (
          <div className="row">
            <label>Grid</label>
            <InchInput value={gridSize} min={1 / 32} max={4} onChange={(v) => set({ gridSize: v })} />
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={showNumbers} onChange={(e) => set({ showNumbers: e.target.checked })} /> Show piece numbers
        </label>
        <p className="hint">Line ends always snap to other ends, to lines and to the panel edge.</p>
      </section>

      <section>
        <h3>Trace image</h3>
        {!trace ? (
          <label className="button file">
            Load image…
            <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && loadImage(e.target.files[0])} hidden />
          </label>
        ) : (
          <>
            <div className="row">
              <label>Opacity</label>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={trace.opacity}
                onChange={(e) => update((p) => ({ ...p, trace: { ...p.trace!, opacity: +e.target.value } }), false)}
              />
            </div>
            <div className="row">
              <label>Width</label>
              <InchInput value={trace.width} min={0.5} onChange={(v) => update((p) => ({ ...p, trace: { ...p.trace!, width: v } }))} />
            </div>
            <div className="row">
              <label>X / Y</label>
              <InchInput value={trace.x} min={-500} onChange={(v) => update((p) => ({ ...p, trace: { ...p.trace!, x: v } }))} />
              <InchInput value={trace.y} min={-500} onChange={(v) => update((p) => ({ ...p, trace: { ...p.trace!, y: v } }))} />
            </div>
            <div className="row small">
              <label className="check">
                <input type="checkbox" checked={trace.visible} onChange={(e) => update((p) => ({ ...p, trace: { ...p.trace!, visible: e.target.checked } }))} /> Visible
              </label>
              <label className="check">
                <input type="checkbox" checked={trace.locked} onChange={(e) => update((p) => ({ ...p, trace: { ...p.trace!, locked: e.target.checked } }))} /> Locked
              </label>
            </div>
            <div className="row small">
              <button onClick={() => update((p) => ({ ...p, trace: { ...p.trace!, x: 0, y: 0, width: p.width } }))}>Fit width</button>
              <button onClick={() => set({ tool: 'image' })} disabled={trace.locked}>
                Move
              </button>
              <button className="danger" onClick={() => update((p) => ({ ...p, trace: undefined }))}>
                Remove
              </button>
            </div>
          </>
        )}
      </section>

      {one && (
        <section>
          <h3>Selected {isCurve(one) ? 'curve' : 'line'}</h3>
          <p className="stat">Length {fmtIn(lineLength(one))}</p>
          <div className="row small">
            <button onClick={() => toggleCurve(one)}>{isCurve(one) ? 'Make straight' : 'Make curve'}</button>
            <button onClick={() => split(one)}>Split</button>
            <button className="danger" onClick={() => deleteLines([one.id])}>
              Delete
            </button>
          </div>
        </section>
      )}
      {sel.length > 1 && (
        <section>
          <h3>{sel.length} lines selected</h3>
          <button className="danger" onClick={() => deleteLines(selection)}>
            Delete
          </button>
        </section>
      )}

      <section>
        <h3>Pieces</h3>
        <p className="stat big">{pieces.length}</p>
        <p className="hint">Every closed region is a piece, numbered top to bottom, left to right.</p>
        {gaps.length > 0 && (
          <div className="issue-group">
            <div className="issue-head bad">
              {gaps.length} gap{gaps.length > 1 ? 's' : ''}
              <button className="link" onClick={closeAllGaps}>
                Close all
              </button>
            </div>
            {gaps.map((g, i) => (
              <div className="issue" key={i}>
                <button className="link" onClick={() => focusOn(g.at.x, g.at.y)}>
                  Gap of {fmtIn(g.distance, 32)}
                </button>
                <button className="link" onClick={() => closeGap(i)}>
                  Close
                </button>
              </div>
            ))}
          </div>
        )}
        {looseEnds.length > 0 && (
          <div className="issue-group">
            <div className="issue-head warn">
              {looseEnds.length} dangling end{looseEnds.length > 1 ? 's' : ''}
            </div>
            {looseEnds.slice(0, 20).map((p, i) => (
              <div className="issue" key={i}>
                <button className="link" onClick={() => focusOn(p.x, p.y)}>
                  Loose end at {fmtIn(p.x)}, {fmtIn(p.y)}
                </button>
              </div>
            ))}
          </div>
        )}
        {gaps.length === 0 && looseEnds.length === 0 && dangling.length === 0 && project.lines.length > 0 && (
          <p className="ok">All lines are closed. No gaps.</p>
        )}
      </section>
    </div>
  )
}
