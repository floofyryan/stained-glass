/**
 * The Copper step: draw copper wire or tape over the glass. It is decoration, so
 * nothing drawn here divides a piece or changes what is cut.
 */
import { isCurve, lineLength, toggleCurve } from '../geometry/bezier'
import { COPPER_SIZES, copperSize, copperTotals } from '../geometry/copper'
import { panelOf } from '../geometry/outline'
import type { CopperKind, CopperLine } from '../model/types'
import { fmtFeet } from '../model/units'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { ShapeOptions, SnapSection, SymmetrySection } from './DrawPanel'
import { GlassFills } from './glassLayers'
import { NextStep } from './NextStep'

const NONE: CopperLine[] = []

export function CopperMode() {
  return (
    <>
      <Canvas>
        <GlassFills under />
      </Canvas>
      <CopperPanel />
    </>
  )
}

function CopperPanel() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const tool = useStore((s) => s.copperTool)
  const pen = useStore((s) => s.copperPen)
  const symmetry = useStore((s) => s.symmetry)
  const { update, set, deleteCopper, repeatCopper } = useStore.getState()
  const copper = project.copper ?? NONE
  const sel = copper.filter((c) => selection.includes(c.id))
  const one = sel.length === 1 ? sel[0] : null

  // with copper picked, the settings are that copper's; otherwise they are for what is drawn next
  const kinds = new Set(sel.map((c) => c.kind))
  const widths = new Set(sel.map((c) => c.width))
  const kind: CopperKind | null = !sel.length ? pen.kind : kinds.size === 1 ? sel[0].kind : null
  const width = !sel.length ? pen[pen.kind] : widths.size === 1 ? sel[0].width : null
  const change = (k: CopperKind, w: number) => {
    set({ copperPen: { ...pen, kind: k, [k]: w } })
    if (!sel.length) return
    const ids = new Set(sel.map((c) => c.id))
    update((p) => ({ ...p, copper: (p.copper ?? []).map((c) => (ids.has(c.id) ? { ...c, kind: k, width: w } : c)) }), { label: `Copper: ${copperSize(k, w)} ${k}`, kind: 'copper' })
  }
  const sizes = kind ? COPPER_SIZES[kind] : []
  const listed = width !== null && sizes.some((s) => s.width === width)
  const totals = copperTotals(copper, panelOf(project.width, project.height, project.shape))

  return (
    <div className="side-panel">
      <section>
        <h3>{one ? 'Selected copper' : sel.length ? `${sel.length} copper lines selected` : 'Draw with'}</h3>
        <div className="seg">
          {(['wire', 'tape'] as const).map((k) => (
            <button key={k} className={kind === k ? 'active' : ''} aria-pressed={kind === k} onClick={() => kind !== k && change(k, pen[k])}>
              Copper {k}
            </button>
          ))}
        </div>
        {kind && (
          <div className="row">
            <label htmlFor="copper-size">{kind === 'wire' ? 'Thickness' : 'Width'}</label>
            <select id="copper-size" value={width ?? ''} onChange={(e) => change(kind, +e.target.value)}>
              {width === null && <option value="">Mixed</option>}
              {sizes.map((s) => (
                <option key={s.width} value={s.width}>
                  {s.label}
                </option>
              ))}
              {width !== null && !listed && <option value={width}>{copperSize(kind, width)}</option>}
            </select>
          </div>
        )}
        {sel.length > 0 ? (
          <>
            <p className="stat">Length {fmtFeet(sel.reduce((t, c) => t + lineLength(c), 0))}</p>
            <div className="row small">
              {one && <button onClick={() => update((p) => ({ ...p, copper: (p.copper ?? []).map((c) => (c.id === one.id ? toggleCurve(c) : c)) }))}>{isCurve(one) ? 'Make straight' : 'Make curve'}</button>}
              {symmetry.mode !== 'off' && (
                <button title="Add the symmetric copies, as if you had just drawn them" onClick={() => set({ selection: [...selection, ...repeatCopper(selection)] })}>
                  Copy with symmetry
                </button>
              )}
              <button className="danger" onClick={() => deleteCopper(selection)}>
                Delete
              </button>
            </div>
          </>
        ) : (
          <p className="hint">{kind === 'wire' ? 'Wire is held by solder where it touches the lead, so start and end it on a lead line.' : 'Tape sticks to the glass and is soldered over, so it can go anywhere.'} Copper sits on top: it never cuts a piece.</p>
        )}
      </section>

      {tool === 'shape' && <ShapeOptions />}
      {totals.length > 0 && (
        <section>
          <h3>What you need</h3>
          {totals.map((t) => (
            <p className="stat" key={t.kind + t.width}>
              <b>{fmtFeet(t.length)}</b> of {copperSize(t.kind, t.width)} {t.kind}
            </p>
          ))}
          <p className="hint">Allow a little extra for bends and joins.</p>
          <div className="row small">
            <button onClick={() => deleteCopper(copper.map((c) => c.id))}>Remove all copper</button>
          </div>
        </section>
      )}
      <SymmetrySection />
      <SnapSection />
      <NextStep mode="copper" />
    </div>
  )
}
