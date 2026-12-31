/**
 * The Accessories step: copper wire or tape over the glass, and hinges, rings and
 * other hardware. None of it divides a piece or changes what is cut.
 */
import { isCurve, lineLength, toggleCurve } from '../geometry/bezier'
import { COPPER_SIZES, copperSize, copperTotals } from '../geometry/copper'
import { countText, FITTING_KINDS, FITTINGS, fittingBox, fittingShapes, fittingSize, fittingTotals, METALS } from '../geometry/fittings'
import { panelOf } from '../geometry/outline'
import type { CopperKind, CopperLine, Fitting, FittingKind } from '../model/types'
import { fmtFeet } from '../model/units'
import { deleteAccessories } from '../store/joints'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { ShapeOptions, SnapSection, SymmetrySection } from './DrawPanel'
import { GlassFills } from './glassLayers'
import { hardwareList } from '../hardware/hardware'
import { hangersText } from '../hardware/panel'
import { HangersSection } from './HangersSection'
import { NextStep } from './NextStep'
import { TextOptions } from './TextOptions'

const NONE: CopperLine[] = []
const NO_FITTINGS: Fitting[] = []

export function AccessoriesMode() {
  return (
    <>
      <Canvas>
        <GlassFills under />
      </Canvas>
      <AccessoriesPanel />
    </>
  )
}

function AccessoriesPanel() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const tool = useStore((s) => s.accessoryTool)
  const { set, deleteAccessories: removeAll } = useStore.getState()
  const copper = project.copper ?? NONE
  const fittings = project.fittings ?? NO_FITTINGS
  const lines = copper.filter((c) => selection.includes(c.id))
  const parts = fittings.filter((f) => selection.includes(f.id))
  const totals = copperTotals(copper, panelOf(project.width, project.height, project.shape))
  const counts = fittingTotals(fittings)
  const hangers = project.shape?.object ? undefined : project.hangers
  // a 3D object's lids, doors and chains are put on in Model, as they are part of its shape
  const mesh = project.shape?.object?.params.mesh
  const onShape = mesh?.hardware?.length ? hardwareList(mesh) : []
  // what the panel is about: what is picked, or else the tool in hand
  const hardware = parts.length ? !lines.length : !lines.length && tool === 'fitting'
  const both = lines.length > 0 && parts.length > 0

  return (
    <div className="side-panel">
      <section>
        <div className="seg" role="group" aria-label="What to add">
          <button className={!hardware ? 'active' : ''} aria-pressed={!hardware} onClick={() => hardware && set({ selection: [], accessoryTool: 'pen' })}>
            Copper
          </button>
          <button className={hardware || both ? 'active' : ''} aria-pressed={hardware || both} onClick={() => !hardware && set({ selection: [], accessoryTool: 'fitting' })}>
            Hinges &amp; hardware
          </button>
        </div>
      </section>
      {both ? (
        <section>
          <h3>{lines.length + parts.length} things selected</h3>
          <p className="hint">Drag any of them to move them together. Shift-click adds or removes one.</p>
          <PickedActions />
        </section>
      ) : hardware ? (
        <HardwareSection picked={parts} />
      ) : (
        <CopperSection picked={lines} />
      )}

      {tool === 'text' && <TextOptions />}
      {tool === 'shape' && <ShapeOptions />}
      {(totals.length + counts.length + onShape.length > 0 || hangers) && (
        <section>
          <h3>What you need</h3>
          {totals.map((t) => (
            <p className="stat" key={t.kind + t.width}>
              <b>{fmtFeet(t.length)}</b> of {copperSize(t.kind, t.width)} {t.kind}
            </p>
          ))}
          {counts.map((t) => (
            <p className="stat" key={t.kind + t.size}>
              {countText(t)}
            </p>
          ))}
          {hangers && <p className="stat">{hangersText(hangers)}</p>}
          {onShape.map((h) => (
            <p className="stat" key={h.name + h.detail}>
              {h.count > 1 ? `${h.count} ${h.name.toLowerCase()}` : h.name} <span className="muted">{h.detail}</span>
            </p>
          ))}
          {onShape.length > 0 && (
            <button className="link" onClick={() => set({ mode: 'model' })}>
              Change the shape’s hinges and hangers in Model
            </button>
          )}
          {totals.length > 0 && <p className="hint">Allow a little extra copper for bends and joins.</p>}
          {totals.length + counts.length > 0 && (
            <div className="row small">
              <button onClick={() => removeAll([...copper, ...fittings].map((c) => c.id))}>{hangers || onShape.length ? 'Remove what was added here' : 'Remove all accessories'}</button>
            </div>
          )}
        </section>
      )}
      {hardware && !parts.length && <HangersSection />}
      <SymmetrySection />
      <SnapSection />
      <NextStep mode="accessories" />
    </div>
  )
}

/** What can be done to anything picked. */
function PickedActions({ children }: { children?: React.ReactNode }) {
  const selection = useStore((s) => s.selection)
  const symmetry = useStore((s) => s.symmetry)
  const { set, repeatAccessories } = useStore.getState()
  return (
    <div className="row small">
      {children}
      {symmetry.mode !== 'off' && (
        <button title="Add the symmetric copies, as if you had just added them" onClick={() => set({ selection: [...selection, ...repeatAccessories(selection)] })}>
          Copy with symmetry
        </button>
      )}
      <button className="danger" onClick={() => deleteAccessories(selection)}>
        Delete
      </button>
    </div>
  )
}

function CopperSection({ picked: sel }: { picked: CopperLine[] }) {
  const selection = useStore((s) => s.selection)
  const pen = useStore((s) => s.copperPen)
  const { update, set } = useStore.getState()
  const one = sel.length === 1 ? sel[0] : null
  const grouped = sel.filter((c) => c.group)
  const word = grouped.length === sel.length && new Set(sel.map((c) => c.group)).size === 1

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
  return (
    <section>
      <h3>{!sel.length ? 'Draw with' : word ? 'Selected text' : one ? 'Selected copper' : sel.length ? `${sel.length} copper lines selected` : 'Draw with'}</h3>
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
          {sel.length > 1 && <p className="hint">Drag any of it to move it all together.{word && ' To change the words, click its step in the timeline.'}</p>}
          <PickedActions>{grouped.length > 0 && <button title="Turn the text into ordinary copper lines you can bend and delete one by one" onClick={() => update((p) => ({ ...p, copper: (p.copper ?? []).map((c) => (c.group && selection.includes(c.id) ? { ...c, group: undefined } : c)) }), { label: 'Split up text', kind: 'copper' })}>Split up</button>}{one && !one.group && <button onClick={() => update((p) => ({ ...p, copper: (p.copper ?? []).map((c) => (c.id === one.id ? toggleCurve(c) : c)) }))}>{isCurve(one) ? 'Make straight' : 'Make curve'}</button>}</PickedActions>
        </>
      ) : (
        <p className="hint">{kind === 'wire' ? 'Wire is held by solder where it touches the lead, so start and end it on a lead line.' : 'Tape sticks to the glass and is soldered over, so it can go anywhere.'} Copper sits on top: it never cuts a piece.</p>
      )}
    </section>
  )
}

function FittingIcon({ kind }: { kind: FittingKind }) {
  const size = FITTINGS[kind].start
  const b = fittingBox(kind, size)
  const span = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 1.08
  const cx = (b.x0 + b.x1) / 2
  const cy = (b.y0 + b.y1) / 2
  const gem = useStore((s) => s.fitting.color)
  return (
    <svg viewBox={`${cx - span / 2} ${cy - span / 2} ${span} ${span}`} width="34" height="34" aria-hidden>
      {fittingShapes(kind, size).map((s, i) => {
        const color = s.fill === 'gem' ? gem : METALS[s.fill ?? 'metal']
        const d = s.pts.map((p, k) => `${k ? 'L' : 'M'}${p.x} ${p.y}`).join('') + (s.closed ? 'Z' : '')
        return s.wire ? <path key={i} d={d} fill="none" stroke={s.fill === 'metal' ? '#a8843f' : color} strokeWidth={s.wire} strokeLinecap="round" /> : <path key={i} d={d} fill={color} stroke={s.fill === 'light' ? 'none' : '#5a4720'} strokeWidth={span * 0.012} opacity={kind === 'gem' && s.fill === 'light' ? 0.6 : 1} />
      })}
    </svg>
  )
}

function HardwareSection({ picked }: { picked: Fitting[] }) {
  const next = useStore((s) => s.fitting)
  const tool = useStore((s) => s.accessoryTool)
  const { update, set } = useStore.getState()
  const kinds = new Set(picked.map((f) => f.kind))
  const kind: FittingKind | null = !picked.length ? next.kind : kinds.size === 1 ? picked[0].kind : null
  const sizes = new Set(picked.map((f) => f.size))
  const size = !kind ? null : !picked.length ? (next.sizes[kind] ?? FITTINGS[kind].start) : sizes.size === 1 ? picked[0].size : null
  const color = picked.find((f) => f.color)?.color ?? next.color
  const t = kind && FITTINGS[kind]
  const change = (patch: Partial<Fitting>, label: string, history = true) => {
    const ids = new Set(picked.map((f) => f.id))
    if (ids.size) update((p) => ({ ...p, fittings: (p.fittings ?? []).map((f) => (ids.has(f.id) ? { ...f, ...patch } : f)) }), history && { label, kind: 'fitting' })
  }
  return (
    <section>
      <h3>{picked.length === 1 ? `Selected ${t!.label.toLowerCase()}` : picked.length ? `${picked.length} selected` : 'Add hardware'}</h3>
      <div className="fitting-list" role="group" aria-label="Kinds of hardware">
        {FITTING_KINDS.map((k) => (
          <button key={k} className={(picked.length ? false : next.kind === k && tool === 'fitting') ? 'active' : ''} aria-pressed={!picked.length && next.kind === k && tool === 'fitting'} onClick={() => set({ fitting: { ...next, kind: k }, accessoryTool: 'fitting', selection: [] })}>
            <FittingIcon kind={k} />
            <span>{FITTINGS[k].label}</span>
          </button>
        ))}
      </div>
      {t && kind && (
        <div className="row">
          <label htmlFor="fitting-size">{t.measure}</label>
          <select
            id="fitting-size"
            value={size ?? ''}
            onChange={(e) => {
              const v = +e.target.value
              set({ fitting: { ...next, sizes: { ...next.sizes, [kind]: v } } })
              change({ size: v }, `${t.label}: ${fittingSize(kind, v)}`)
            }}
          >
            {size === null && <option value="">Mixed</option>}
            {t.sizes.map((s) => (
              <option key={s.size} value={s.size}>
                {s.label}
              </option>
            ))}
            {size !== null && !t.sizes.some((s) => s.size === size) && <option value={size}>{fittingSize(kind, size)}</option>}
          </select>
        </div>
      )}
      {kind === 'gem' && (
        <div className="row">
          <label htmlFor="gem-color">Colour</label>
          <input
            id="gem-color"
            type="color"
            value={color}
            onChange={(e) => {
              set({ fitting: { ...next, color: e.target.value } })
              change({ color: e.target.value }, 'Gem colour', false)
            }}
          />
        </div>
      )}
      {picked.length > 0 && (
        <PickedActions>
          {t?.edge && (
            <button title="Turn it an eighth of a turn" onClick={() => update((p) => ({ ...p, fittings: (p.fittings ?? []).map((f) => (picked.some((x) => x.id === f.id) ? { ...f, angle: ((f.angle + 45 + 180) % 360) - 180 } : f)) }), { label: `Turned ${t.label.toLowerCase()}`, kind: 'fitting' })}>
              Turn 45°
            </button>
          )}
        </PickedActions>
      )}
      <p className="hint">{t ? t.tip : 'Pick one kind to change its size.'}</p>
    </section>
  )
}
