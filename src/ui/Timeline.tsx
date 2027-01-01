import { TEXT_SIZES } from '../geometry/text'
import type { TextSettings } from '../store/features'
import { useEffect, useRef, useState } from 'react'
import { OBJECT_LABELS } from '../geometry/object3d'
import { SHAPE_LABELS, shapeParams } from '../geometry/outline'
import type { BorderDesign } from '../geometry/shapes'
import type { PanelShape } from '../model/types'
import { fmtIn } from '../model/units'
import { useStore } from '../store/store'
import type { Step, StepEdit, StepKind } from '../store/timeline'
import { InchInput } from './InchInput'
import { NumInput } from './NumInput'
import { FeatureFields } from './model/OpCard'
import { ObjectDialog } from './ObjectDialog'

/** Small icons per kind of step. */
const ICONS: Record<StepKind | 'start', string> = {
  start: 'M5 4v16M5 5h11l-3 4 3 4H5',
  line: 'M4 20L20 4',
  delete: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  glass: 'M12 3l7 9-7 9-7-9z',
  shape: 'M4 20V9a8 8 0 0116 0v11z',
  border: 'M3 3h18v18H3zM7 7h10v10H7z',
  object: 'M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7',
  fix: 'M14 6l4 4-9 9H5v-4zM12 8l4 4',
  import: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  picture: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6',
  copper: 'M3 16c3-10 6-10 6-4s4 8 6 0 3-6 6-4',
  fitting: 'M4 5h6v14H4zM14 5h6v14h-6zM12 4v16',
  text: 'M5 8V5h14v3M12 5v14M9 19h6',
  other: 'M5 12h14',
}

function StepIcon({ kind }: { kind: StepKind | 'start' }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      <path d={ICONS[kind]} />
    </svg>
  )
}

/**
 * The design timeline, along the bottom: every change in order. Click a step to
 * roll the design back to just after it; later steps stay, greyed, and come back
 * when you move forward again. Steps made by a feature with settings (panel
 * shape, border, 3D object sizes) can be edited; the steps after are replayed.
 */
export function Timeline() {
  const steps = useStore((s) => s.steps)
  const cursor = useStore((s) => s.cursor)
  const start = useStore((s) => s.start)
  const pending = useStore((s) => !!s.pendingBase)
  const [open, setOpen] = useState<string | null>(null)
  // on a phone the room is needed for the drawing
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.('(max-width: 760px), (max-height: 520px)').matches ?? false)
  const strip = useRef<HTMLDivElement>(null)
  const { rollTo } = useStore.getState()

  // keep the marker in view
  useEffect(() => {
    const el = strip.current?.querySelector('.tl-marker') as HTMLElement | null
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [cursor, steps.length])

  // Esc closes the open step's settings
  useEffect(() => {
    if (!open || open === '__start') return
    const on = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal-backdrop') && setOpen(null)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [open])

  const later = steps.length - cursor
  const undone = useStore((s) => s.undone)
  const startObj = start.shape?.object
  // a modelled shape has no sizes to change, so its first step works like any other start
  const startSizes = !!startObj && startObj.params.kind !== 'mesh'
  const startLabel = startObj ? `${OBJECT_LABELS[startObj.params.kind]}` : 'Start'
  const openStep = open === '__start' ? null : steps.find((s) => s.id === open)

  return (
    <div className={`timeline ${collapsed ? 'collapsed' : ''}`} role="region" aria-label="Design timeline">
      <button className="tl-toggle" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed} title={collapsed ? 'Show the timeline' : 'Hide the timeline'}>
        Timeline <span className="tl-count">{steps.length}</span>
      </button>
      {!collapsed && (
        <>
          <div className="tl-nav">
            <button title="Back to the start" aria-label="Back to the start" disabled={cursor === 0 && !pending} onClick={() => rollTo(0)}>
              ⏮
            </button>
            <button title="Step back (Ctrl+Z)" aria-label="Step back" disabled={cursor === 0 && !pending} onClick={() => useStore.getState().undo()}>
              ◀
            </button>
            <button title="Step forward (Ctrl+Shift+Z)" aria-label="Step forward" disabled={!later} onClick={() => useStore.getState().redo()}>
              ▶
            </button>
            <button title="Forward to the latest step" aria-label="Forward to the latest step" disabled={!later} onClick={() => rollTo(steps.length)}>
              ⏭
            </button>
          </div>
          <div className="tl-strip" ref={strip}>
            <button className={`tl-step start ${open === '__start' ? 'open' : ''}`} title={startSizes ? 'The object as first made. Click to change its sizes.' : 'The design before any step. Click to go back to it.'} onClick={() => (startSizes ? setOpen(open === '__start' ? null : '__start') : (setOpen(null), rollTo(0)))}>
              <StepIcon kind={startObj ? 'object' : 'start'} />
              <span>{startLabel}</span>
            </button>
            {cursor === 0 && <span className="tl-marker" aria-label="Marker" />}
            {steps.map((s, i) => (
              <StepChip key={s.id} step={s} index={i} active={i < cursor} isOpen={open === s.id} marker={i === cursor - 1} onClick={(e) => {
                // double-click: change it with everything after it in view
                if (e.detail > 1) {
                  rollTo(steps.length)
                  return setOpen(s.id)
                }
                rollTo(i + 1)
                setOpen(s.id === open ? null : s.id)
              }} />
            ))}
            {!steps.length && <span className="tl-empty">Each change you make appears here. Click one to go back to it.</span>}
          </div>
          {later > 0 && (
            <div className="tl-later">
              {undone ? `${later} step${later > 1 ? 's' : ''} undone. Your next change replaces ${later > 1 ? 'them' : 'it'}.` : `${later} later step${later > 1 ? 's' : ''} rolled back.`}
              <button className="link" onClick={() => rollTo(steps.length)}>
                {undone ? `Bring ${later > 1 ? 'them' : 'it'} back` : 'Replay'}
              </button>
              <button className="link" onClick={() => useStore.getState().discardAfterMarker()}>
                Discard
              </button>
            </div>
          )}
        </>
      )}
      {open === '__start' && startSizes && <StartEditor onClose={() => setOpen(null)} />}
      {openStep && !collapsed && <StepPopover step={openStep} onClose={() => setOpen(null)} />}
    </div>
  )
}

function StepChip({ step, index, active, isOpen, marker, onClick }: { step: Step; index: number; active: boolean; isOpen: boolean; marker: boolean; onClick: (e: React.MouseEvent) => void }) {
  return (
    <>
      <button className={`tl-step ${active ? '' : 'rolled'} ${isOpen ? 'open' : ''} ${step.edit ? 'editable' : ''} ${step.problem ? 'problem' : ''}`} title={`${index + 1}. ${step.label}${step.problem ? `: skipped. ${step.problem}` : step.edit ? '. Click to go back to it, double-click to change it and see everything after it follow' : ''}`} onClick={onClick}>
        <StepIcon kind={step.kind} />
        <span>{step.problem ? '⚠ ' : ''}{step.label}</span>
      </button>
      {marker && <span className="tl-marker" aria-label="Marker" />}
    </>
  )
}

function StepPopover({ step, onClose }: { step: Step; onClose: () => void }) {
  const { deleteStep, editStep } = useStore.getState()
  const last = useStore((s) => s.steps[s.cursor - 1]?.id === step.id && s.cursor < s.steps.length)
  const [err, setErr] = useState<string | null>(null)
  const [objOpen, setObjOpen] = useState(false)
  const apply = (e: StepEdit) => setErr(editStep(step.id, e))
  return (
    <div className="tl-pop" role="dialog" aria-label={step.label}>
      <div className="tl-pop-head">
        <b>{step.label}</b>
        <button className="link" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      {step.problem ? <p className="warn-text small">This step is skipped. {step.problem}</p> : last && <p className="hint">Shown as it was just after this step. Later steps are greyed until you move forward.</p>}
      {step.edit?.kind === 'feature' && <FeatureFields feature={step.edit.feature} onChange={(feature) => apply({ kind: 'feature', feature })} />}
      {step.edit?.kind === 'shape' && <ShapeEdit value={step.edit.shape ?? { kind: 'rect' }} onApply={(shape) => apply({ kind: 'shape', shape })} />}
      {step.edit?.kind === 'border' && <BorderEdit value={step.edit} onApply={apply} />}
      {step.edit?.kind === 'text' && <TextEdit value={step.edit.text} onApply={(text) => apply({ kind: 'text', text })} />}
      {step.edit?.kind === 'object' && step.edit.params.kind !== 'mesh' && <button onClick={() => setObjOpen(true)}>Change sizes…</button>}
      {step.edit?.kind === 'object' && step.edit.params.kind === 'mesh' && <p className="hint">A change made in the Model step.</p>}
      {objOpen && step.edit?.kind === 'object' && (
        <ObjectDialog
          initial={step.edit.params}
          onClose={() => setObjOpen(false)}
          onCreate={(np) => {
            apply({ kind: 'object', params: np.shape!.object!.params })
            setObjOpen(false)
          }}
        />
      )}
      {err && <p className="warn-text">{err}</p>}
      <div className="row small tl-pop-actions">
        <button
          onClick={() => {
            deleteStep(step.id)
            onClose()
          }}
        >
          Delete step
        </button>
      </div>
      {step.edit && <p className="hint">Later steps are worked out again after any change here.</p>}
    </div>
  )
}

function StartEditor({ onClose }: { onClose: () => void }) {
  const params = useStore((s) => s.start.shape?.object?.params)
  if (!params || params.kind === 'mesh') return null
  return (
    <ObjectDialog
      initial={params}
      onClose={onClose}
      onCreate={(np) => {
        const err = useStore.getState().editStart({ kind: 'object', params: np.shape!.object!.params })
        // the dialog closes either way; a problem is shown as a toast
        if (err) window.dispatchEvent(new CustomEvent('gs-toast', { detail: err }))
        onClose()
      }}
    />
  )
}

const EDIT_SHAPES: PanelShape['kind'][] = ['rect', 'rounded', 'oval', 'arch', 'gothic', 'polygon']

function ShapeEdit({ value, onApply }: { value: PanelShape; onApply: (s: PanelShape) => void }) {
  const W = useStore((s) => s.project.width)
  const H = useStore((s) => s.project.height)
  const [v, setV] = useState<PanelShape>(value)
  const prm = shapeParams(W, H, v)
  if (value.kind === 'custom') return <p className="hint">A custom edge can't be edited here; use Edit the edge in the Draw panel.</p>
  return (
    <>
      <div className="row">
        <label>Shape</label>
        <select value={v.kind} onChange={(e) => setV({ kind: e.target.value as PanelShape['kind'] })}>
          {EDIT_SHAPES.map((k) => (
            <option key={k} value={k}>
              {SHAPE_LABELS[k]}
            </option>
          ))}
        </select>
      </div>
      {v.kind === 'rounded' && (
        <div className="row">
          <label>Corner radius</label>
          <InchInput value={prm.radius} min={0.25} max={Math.min(W, H) / 2} onChange={(r) => setV({ ...v, radius: r })} />
        </div>
      )}
      {(v.kind === 'arch' || v.kind === 'gothic') && (
        <div className="row">
          <label>Arch height</label>
          <InchInput value={prm.rise} min={v.kind === 'gothic' ? W / 2 : 0.5} max={H} onChange={(r) => setV({ ...v, rise: r })} />
        </div>
      )}
      {v.kind === 'polygon' && (
        <div className="row">
          <label>Sides</label>
          <NumInput value={prm.sides} min={3} max={16} whole onChange={(sides) => setV({ ...v, sides })} />
        </div>
      )}
      <button className="primary" onClick={() => onApply(v)}>
        Apply and replay
      </button>
    </>
  )
}

function BorderEdit({ value, onApply }: { value: Extract<StepEdit, { kind: 'border' }>; onApply: (e: StepEdit) => void }) {
  const [v, setV] = useState(value)
  return (
    <>
      <div className="row">
        <label>Width</label>
        <InchInput value={v.width} min={0.25} max={6} onChange={(w) => setV({ ...v, width: w })} />
      </div>
      <div className="row">
        <label>Corners</label>
        <select value={v.corners} onChange={(e) => setV({ ...v, corners: e.target.value as 'square' | 'mitre' })}>
          <option value="square">Squares</option>
          <option value="mitre">Mitred</option>
        </select>
      </div>
      <div className="row">
        <label>Design</label>
        <select value={v.design} onChange={(e) => setV({ ...v, design: e.target.value as BorderDesign })}>
          <option value="fit">Shrink to fit inside</option>
          <option value="clip">Cut off at the border</option>
          <option value="keep">Run through the border</option>
        </select>
      </div>
      <button className="primary" onClick={() => onApply({ ...v, kind: 'border' })}>
        Apply and replay
      </button>
      <p className="hint">Border {fmtIn(value.width)} now.</p>
    </>
  )
}

function TextEdit({ value, onApply }: { value: TextSettings; onApply: (t: TextSettings) => void }) {
  const [v, setV] = useState(value)
  const library = useStore((s) => s.library)
  const project = useStore((s) => s.project)
  const lead = v.on === 'lead'
  const size = TEXT_SIZES[v.on]
  return (
    <>
      <div className="row">
        <label htmlFor="tl-words">Words</label>
        <input id="tl-words" type="text" maxLength={60} value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />
      </div>
      <div className="row">
        <label>Height</label>
        <InchInput value={v.height} min={size.min} max={size.max} onChange={(height) => setV({ ...v, height })} />
      </div>
      <div className="row">
        <label>Turn</label>
        <NumInput value={v.turn} min={-180} max={180} step={15} onChange={(turn) => setV({ ...v, turn })} />
        <span>°</span>
      </div>
      <div className="row" title="The middle of the text, measured from the left edge">
        <label>From left</label>
        <InchInput value={v.at.x} min={0} max={project.width} onChange={(x) => setV({ ...v, at: { ...v.at, x } })} />
      </div>
      <div className="row" title="The middle of the text, measured from the top edge">
        <label>From top</label>
        <InchInput value={v.at.y} min={0} max={project.height} onChange={(y) => setV({ ...v, at: { ...v.at, y } })} />
      </div>
      {lead ? (
        <>
          <div className="row">
            <label htmlFor="tl-around">Letters go</label>
            <select id="tl-around" value={v.around} onChange={(e) => setV({ ...v, around: e.target.value as TextSettings['around'] })}>
              <option value="box">In a box</option>
              <option value="strip">In a strip</option>
            </select>
          </div>
          {([['glassId', 'Letter glass'], ['behindId', 'Glass behind']] as const).map(([k, label]) => (
            <div className="row" key={k}>
              <label htmlFor={`tl-${k}`}>{label}</label>
              <select id={`tl-${k}`} value={library.some((g) => g.id === v[k]) ? v[k] : ''} onChange={(e) => setV({ ...v, [k]: e.target.value || undefined })}>
                <option value="">None</option>
                {library.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </>
      ) : (
        <div className="row">
          <label htmlFor="tl-style">Lettering</label>
          <select id="tl-style" value={v.style} onChange={(e) => setV({ ...v, style: e.target.value as TextSettings['style'] })}>
            <option value="script">Joined-up</option>
            <option value="plain">Plain</option>
          </select>
        </div>
      )}
      <button className="primary" onClick={() => onApply(v)}>
        Apply and replay
      </button>
    </>
  )
}
