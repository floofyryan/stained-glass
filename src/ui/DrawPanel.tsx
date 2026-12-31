import { moveStructure } from '../geometry/structure'
import { insidePanel, nearestOnEdge, loopFromLines, outlineLines, outlinePath, panelOf, shapeParams, SHAPE_LABELS } from '../geometry/outline'
import type { PanelShape } from '../model/types'
import { flattenLine, isCurve, lineLength } from '../geometry/bezier'
import { eachCopper, mapCopper, onGlass } from '../geometry/copper'
import { shiftFittings } from '../geometry/fittings'
import type { LeadLine } from '../model/types'
import { fmtIn } from '../model/units'
import { TextOptions } from './TextOptions'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { isMotif } from '../geometry/motifs'
import { MotifControls, ShapePicker } from './MotifControls'
import { InchInput, justCorrected } from './InchInput'
import { touch } from './keys'
import { NumInput } from './NumInput'
import { clipLinesToPanel, refitLines, type BorderDesign, type ShapeKind, type SymmetryMode } from '../geometry/shapes'
import { copyFaceDesign, matchingFaceMaps, OBJECT_LABELS, repeatCopies } from '../geometry/object3d'
import { ObjectDialog } from './ObjectDialog'
import { Section } from './Section'
import { NextStep } from './NextStep'
import { applyBorder, applyObject, applyShape, copperPatch, fittingPatch, refitAccessories } from '../store/features'
import { useMemo, useState } from 'react'
import { takeFiles } from './dropIn'
import { OpenLead } from './OpenLead'
import { ArrangeSection } from './ArrangeSection'
import { FillOptions } from './FillOptions'
import { BoughtSection, StarterShapes } from './PlaceSections'
import { PaintOptions } from './PaintOptions'
import { MyShapes } from './MyShapes'
import { LineSize, ParallelSection } from './PreciseSection'
import { cornerCount, roundSelection } from '../store/fill'
import { deleteChosen, useFace } from '../store/faces'
import { deleteMatching, disconnectOffer, disconnectSelection, setLocked, toggleLock, unlocked, splitMatching, toggleCurveMatching } from '../store/joints'

/** Nothing drawn yet: the panel's size, symmetry and pictures are what you want first. */
const useFresh = () => useStore((s) => s.project.lines.length === 0 && !(s.project.traces ?? []).length)

/** What Disconnect would do to the selection, if anything. */
function useApart() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  return useMemo(() => disconnectOffer(project, unlocked(selection)), [project, selection])
}

function LockSection() {
  const lines = useStore((s) => s.project.lines)
  const locked = useStore((s) => s.project.locked)
  const selection = useStore((s) => s.selection)
  const held = lines.filter((l) => locked?.includes(l.id)).map((l) => l.id)
  if (!selection.length && !held.length) return null
  const mine = selection.filter((id) => held.includes(id)).length
  return (
    <section>
      <div className="row small">
        {selection.length > 0 && (
          <button onClick={toggleLock} title="K">
            {mine === selection.length ? 'Unlock' : 'Lock'}
          </button>
        )}
        {held.length > 0 && mine < held.length && <button onClick={() => setLocked(held, false)}>Unlock all {held.length}</button>}
      </div>
      <p className="hint">{mine === selection.length && mine ? 'Locked: these can’t be moved, changed or deleted by hand.' : held.length ? `${held.length} line${held.length === 1 ? ' is' : 's are'} locked. Lines joined to them bend round them instead of pulling them along.` : 'Lock finished parts so they can’t be moved by accident.'}</p>
    </section>
  )
}

/** Two lines that meet at a corner, or a whole shape: swap its corners for curves. */
function RoundSection() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const n = useMemo(() => cornerCount(project, selection), [project, selection])
  const [radius, setRadius] = useState(0.5)
  if (!n) return null
  return (
    <section>
      <div className="row">
        <button onClick={() => roundSelection(radius)}>{n === 1 ? 'Round this corner' : `Round ${n} corners`}</button>
        <InchInput value={radius} min={0.05} max={24} onChange={setRadius} title="Radius of the curve" />
      </div>
      <p className="hint">Bigger is rounder. Where the lines are short the curve is made to fit.</p>
    </section>
  )
}

export function DrawPanel() {
  const fresh = useFresh()
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const { update } = useStore.getState()
  const [scaleTo, setScaleTo] = useState<number | null>(null)
  const { pieces } = usePieces()
  const face = useFace()
  const tool = useStore((s) => s.tool)
  const symmetry = useStore((s) => s.symmetry)

  const resize = (w: number, h: number, scaleLines: boolean) => {
    if (!scaleLines) {
      const from = panelOf(project.width, project.height, project.shape)
      const to = panelOf(w, h, project.shape)
      // lines that reached the old edge reach the new one; anything past it is cut off
      const lines = refitLines(project.lines, from, to, newLineId)
      const cut = (w < project.width - 1e-9 || h < project.height - 1e-9) && JSON.stringify(lines) !== JSON.stringify(project.lines)
      update((p) => ({ ...p, ...refitAccessories(p, to), width: w, height: h, lines, assignments: p.assignments.filter((a) => insidePanel(to, a.seed)) }), { label: `Size ${fmtIn(w)} × ${fmtIn(h)}`, kind: 'settings' })
      if (cut) window.dispatchEvent(new CustomEvent('gs-toast', { detail: 'Lines past the new edge were cut off. Undo brings them back, or use “Scale design” to resize it all.' }))
      return
    }
    update((p) => {
      const sx = w / p.width
      const sy = h / p.height
      const f = <T extends { x: number; y: number } | undefined>(q: T): T => (q ? ({ x: q.x * sx, y: q.y * sy } as T) : q)
      const sp = <T extends { p0: { x: number; y: number }; p1: { x: number; y: number }; c1?: { x: number; y: number }; c2?: { x: number; y: number } }>(l: T): T => ({ ...l, p0: f(l.p0), p1: f(l.p1), c1: f(l.c1), c2: f(l.c2) })
      const shape = p.shape && {
        ...p.shape,
        ...(p.shape.path ? { path: p.shape.path.map(sp) } : {}),
        ...(p.shape.folds ? { folds: p.shape.folds.map(sp) } : {}),
        ...(p.shape.object
          ? {
              object: {
                ...p.shape.object,
                faces: p.shape.object.faces.map((fc) => ({ ...fc, net: fc.net.map((q) => f(q)), xyz: fc.xyz.map((q) => q.map((c) => c * sx) as typeof q) })),
                params: { ...p.shape.object.params, ...(p.shape.object.params.footprint ? { footprint: p.shape.object.params.footprint.map((q) => ({ x: q.x * sx, y: q.y * sx })) } : {}), ...(p.shape.object.params.tiers ? { tiers: p.shape.object.params.tiers.map((t) => ({ ...t, height: t.height * sx })) } : {}), ...(p.shape.object.params.mesh ? { mesh: { ...p.shape.object.params.mesh, verts: p.shape.object.params.mesh.verts.map((v) => v.map((c) => c * sx) as typeof v) } } : {}), ...(p.shape.object.params.modifiers ? { modifiers: p.shape.object.params.modifiers.map((m) => (m.kind === 'linear' ? { ...m, gap: m.gap * sx } : m)) } : {}), width: p.shape.object.params.width * sx, depth: p.shape.object.params.depth * sx, height: p.shape.object.params.height * sx, topWidth: p.shape.object.params.topWidth * sx, roofHeight: p.shape.object.params.roofHeight * sx },
              },
            }
          : {}),
        ...(p.shape.rise !== undefined ? { rise: p.shape.rise * sy } : {}),
        ...(p.shape.radius !== undefined ? { radius: p.shape.radius * Math.min(sx, sy) } : {}),
      }
      return {
        ...p,
        width: w,
        height: h,
        ...(shape ? { shape } : {}),
        lines: p.lines.map((l) => ({
          ...l,
          p0: f(l.p0),
          p1: f(l.p1),
          c1: f(l.c1),
          c2: f(l.c2),
        })),
        assignments: p.assignments.map((a) => ({ ...a, seed: f(a.seed) })),
        ...copperPatch(p, (cu) => mapCopper(cu, f)),
        ...fittingPatch(p, (fs) => shiftFittings(fs, f)),
        ...(p.traces ? { traces: p.traces.map((t) => ({ ...t, x: t.x * sx, y: t.y * sy, width: t.width * sx })) } : {}),
        ...moveStructure(p, f),
      }
    }, { label: 'Scaled the design', kind: 'settings' })
  }

  const sel = useMemo(() => project.lines.filter((l) => selection.includes(l.id)), [project.lines, selection])
  const one = sel.length === 1 ? sel[0] : null

  const apart = useApart()

  return (
    <div className="side-panel">
      {tool === 'shape' && <ShapeOptions />}
      {tool === 'shape' && <StarterShapes />}
      {tool === 'shape' && <MyShapes />}
      {tool === 'shape' && <MotifSection />}
      {tool === 'shape' && <BoughtSection />}
      {tool === 'paint' && <PaintOptions />}
      {tool === 'fill' && <FillOptions />}
      {face && (
        <section>
          <h3>Piece {face.number} selected</h3>
          <div className="row small">
            <button className="danger" onClick={deleteChosen}>
              Delete piece
            </button>
          </div>
          <p className="hint">Its space goes to the background, or to the piece it shares most edge with, so no lead is left open.</p>
        </section>
      )}
      {one && !face && (
        <section>
          <h3>Selected {isCurve(one) ? 'curve' : 'line'}</h3>
          {isCurve(one) ? <p className="stat">Length {fmtIn(lineLength(one))}</p> : <LineSize line={one} />}
          <div className="row small">
            <button onClick={() => toggleCurveMatching(one.id)}>{isCurve(one) ? 'Make straight' : 'Make curve'}</button>
            <button onClick={() => splitMatching(one.id)}>Split</button>
            <button className="danger" onClick={() => deleteMatching([one.id])}>
              Delete
            </button>
          </div>
          <p className="hint">Drag it to move it: lines joined to it stretch to follow. {touch ? '' : 'Hold Alt to pull it free.'}</p>
        </section>
      )}
      {sel.length > 1 && (
        <section>
          <h3>{sel.length} lines selected</h3>
          <p className="hint">Drag any selected line to move them together: lines joined to them stretch to follow. {touch ? '' : 'Hold Alt to pull them free. '}Shift-click or Shift-drag a box to add more.</p>
          <button className="danger" onClick={() => deleteMatching(selection)}>
            Delete
          </button>
        </section>
      )}
      <LockSection />
      <RoundSection />
      <ArrangeSection sel={sel} />
      <ParallelSection />
      {apart && (
        <section>
          <button onClick={disconnectSelection} title="Opens the joint a little, so each end can be dragged by itself (U)">
            {apart.joint ? 'Disconnect this joint' : sel.length === 1 ? 'Disconnect from other lines' : 'Disconnect from the rest'}
          </button>
          <p className="hint">Or hold Alt and drag {apart.joint ? 'the way one of the lines runs, to pull just that one out' : 'to pull it away'}. Drag an end back onto a line to join it again.</p>
        </section>
      )}
      {sel.length > 0 && symmetry.mode !== 'off' && (
        <section>
          <button onClick={() => mirrorSelection(sel)}>Copy selection with symmetry</button>
          <p className="hint">Adds the symmetric copies of the selected lines, as if you had just drawn them.</p>
          <p className="hint">Symmetry is on, so any change here, Delete too, is made to matching lines as well.</p>
        </section>
      )}

      {tool === 'text' && <TextOptions />}
      <section>
        <h3>Pieces</h3>
        <p className="stat big">{pieces.length}</p>
        {pieces.length <= 1 && <p className="hint">Every closed region is a piece, numbered top to bottom, left to right.</p>}
        <OpenLead />
      </section>

      <Section id="panel" title="Panel shape & size" openWhen={fresh} note={`${fmtIn(project.width)} × ${fmtIn(project.height)}`}>
        {project.shape?.object ? <ObjectSection /> : <PanelShapePicker />}
        {project.shape?.kind === 'custom' ? (
          <p className="hint">
            {fmtIn(project.width)} × {fmtIn(project.height)}, set by {project.shape.object ? 'the object' : 'the custom edge'}. Scale design changes it.
          </p>
        ) : (
          <>
            <div className="row">
              <label>Width</label>
              <InchInput value={project.width} min={1} max={120} onChange={(w) => resize(w, project.height, false)} />
            </div>
            <div className="row">
              <label>Height</label>
              <InchInput value={project.height} min={1} max={120} onChange={(h) => resize(project.width, h, false)} />
            </div>
          </>
        )}
        <div className="row small">
          {project.shape?.kind !== 'custom' && <button onClick={() => resize(project.height, project.width, false)} title="Turn a tall panel into a wide one, or back">Swap width and height</button>}
          <button title="Scale the drawing to a new size" onClick={() => setScaleTo(scaleTo === null ? project.width : null)}>
            Scale design…
          </button>
        </div>
        {scaleTo !== null && (
          <>
            <div className="row">
              <label>New width</label>
              <InchInput value={scaleTo} min={1} max={120} onChange={setScaleTo} />
            </div>
            <p className="hint">Height becomes {fmtIn((project.height * scaleTo) / project.width)}. Lines and glass scale with it.</p>
            <div className="row small">
              <button
                className="primary"
                onClick={() => {
                  if (justCorrected()) return
                  resize(scaleTo, (project.height * scaleTo) / project.width, true)
                  setScaleTo(null)
                }}
              >
                Scale
              </button>
              <button onClick={() => setScaleTo(null)}>Cancel</button>
            </div>
          </>
        )}
      </Section>
      <SymmetrySection />
      <PicturesSection />
      <BorderSection />
      <SnapSection />
      <NextStep mode="draw" />
    </div>
  )
}

export function SnapSection() {
  const snapOn = useStore((s) => s.snapOn)
  const snapGrid = useStore((s) => s.snapGrid)
  const gridSize = useStore((s) => s.gridSize)
  const showNumbers = useStore((s) => s.showNumbers)
  const { set } = useStore.getState()
  return (
    <Section id="snap" title="Snapping & view" defaultOpen={false}>
      <label className="check">
        <input type="checkbox" checked={snapOn} onChange={(e) => set({ snapOn: e.target.checked })} /> Snap to corners, lines and edges
      </label>
      <label className="check">
        <input type="checkbox" disabled={!snapOn} checked={snapGrid} onChange={(e) => set({ snapGrid: e.target.checked })} /> Snap to grid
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
      <p className="hint">A label says what you have caught on. {touch ? '' : 'Hold Ctrl (⌘ on a Mac) to place something freely for a moment.'}</p>
    </Section>
  )
}

function mirrorSelection(sel: LeadLine[]) {
  const { update, symmetry, set } = useStore.getState()
  let added: string[] = []
  update((p) => {
    const copies = repeatCopies(sel, symmetry, panelOf(p.width, p.height, p.shape), p.lines, newLineId)
    added = copies.map((c) => c.id)
    return { ...p, lines: [...p.lines, ...copies] }
  })
  set({ selection: [...sel.map((l) => l.id), ...added] })
}

const SHAPES: { id: ShapeKind; label: string }[] = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'star', label: 'Star' },
]

export function ShapeOptions() {
  const copper = useStore((s) => s.mode === 'accessories')
  const shape = useStore((s) => s.shape)
  const { set } = useStore.getState()
  const setShape = (patch: Partial<typeof shape>) => set({ shape: { ...shape, ...patch } })
  return (
    <section>
      <h3>Drag out a shape</h3>
      <ShapePicker plain={SHAPES} motifs={false} value={shape.kind} onChange={(kind) => setShape({ kind })} />
      {(shape.kind === 'polygon' || shape.kind === 'star') && (
        <div className="row">
          <label>{shape.kind === 'star' ? 'Points' : 'Sides'}</label>
          <NumInput value={shape.sides} min={3} max={24} whole onChange={(sides) => setShape({ sides })} />
        </div>
      )}
      {shape.kind === 'star' && (
        <div className="row">
          <label>Point depth</label>
          <input type="range" min={0.2} max={0.85} step={0.05} value={1.05 - shape.innerRatio} onChange={(e) => setShape({ innerRatio: 1.05 - +e.target.value })} />
        </div>
      )}
      <p className="hint">{copper ? 'Symmetry copies shapes too.' : 'Shapes join up with the lines they cross. Pick a curve with the select tool to bend it. Symmetry copies them too.'}</p>
    </section>
  )
}

/** The flowers and leaves of the 3D tools, folded away from the plain shapes. */
function MotifSection() {
  const shape = useStore((s) => s.shape)
  const setShape = (patch: Partial<typeof shape>) => useStore.getState().set({ shape: { ...shape, ...patch } })
  return (
    <Section id="motifs" title="Flowers & leaves" defaultOpen={false}>
      <ShapePicker plain={[]} value={shape.kind} onChange={(kind) => setShape({ kind })} />
      {isMotif(shape.kind) && <MotifControls value={shape.motif} flower={shape.kind === 'flower'} onChange={(c) => setShape({ motif: { ...shape.motif, ...c } })} />}
    </Section>
  )
}

const SYM_MODES: { id: SymmetryMode; label: string; title: string }[] = [
  { id: 'off', label: 'Off', title: 'No symmetry' },
  { id: 'mirror-x', label: '◧', title: 'Mirror left and right' },
  { id: 'mirror-y', label: '⬒', title: 'Mirror top and bottom' },
  { id: 'mirror-xy', label: '⊞', title: 'Mirror four ways' },
  { id: 'radial', label: '✳', title: 'Rotate around the centre' },
]

export function SymmetrySection() {
  const fresh = useFresh()
  const symmetry = useStore((s) => s.symmetry)
  const is3d = useStore((s) => !!s.project.shape?.object)
  const { set } = useStore.getState()
  const setSym = (patch: Partial<typeof symmetry>) => set({ symmetry: { ...symmetry, ...patch } })
  const flips = symmetry.mode.startsWith('mirror') || (symmetry.mode === 'radial' && symmetry.mirror)
  const modes = is3d ? [...SYM_MODES, { id: 'faces' as const, label: 'Faces', title: 'Repeat on every matching face of the 3D object' }] : SYM_MODES
  return (
    <Section id="symmetry" title="Symmetry" openWhen={fresh || !['off', 'faces'].includes(symmetry.mode)} badge={symmetry.mode !== 'off' ? <span className="fold-badge">On</span> : null}>
      <div className="seg">
        {modes.map((m) => (
          <button key={m.id} className={symmetry.mode === m.id ? 'active' : ''} title={m.title} aria-label={m.title} aria-pressed={symmetry.mode === m.id} onClick={() => setSym({ mode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      {symmetry.mode === 'radial' && (
        <>
          <div className="row">
            <label>Copies</label>
            <NumInput value={symmetry.count} min={2} max={36} whole onChange={(count) => setSym({ count })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={symmetry.mirror} onChange={(e) => setSym({ mirror: e.target.checked })} /> Mirror each copy (kaleidoscope)
          </label>
        </>
      )}
      <p className="hint">
        {symmetry.mode === 'off'
          ? 'Turn on to repeat every line you draw around the centre of the panel.'
          : symmetry.mode === 'faces'
            ? 'Every new line is repeated on each face the same shape as the one you draw on, in the same place. Fixes are repeated the same way.'
            : `${modes.find((m) => m.id === symmetry.mode)?.title}: every new line, curve and shape is copied to match.`}
        {flips ? (
          <>
            {' '}
            <span className="mirror-key">The pink line{symmetry.mode === 'mirror-xy' || symmetry.mode === 'radial' ? 's show' : ' shows'} where it flips over.</span>
          </>
        ) : (
          symmetry.mode === 'radial' && ' The dashed lines mark each turn; nothing is flipped.'
        )}
      </p>
    </Section>
  )
}

function PicturesSection() {
  const fresh = useStore((s) => s.project.lines.length === 0)
  const tool = useStore((s) => s.tool)
  const traces = useStore((s) => s.project.traces) ?? []
  const selectedTrace = useStore((s) => s.selectedTrace)
  const { update, set } = useStore.getState()
  const [msg, setMsg] = useState<string | null>(null)
  const patch = (id: string, ch: Partial<(typeof traces)[0]>, history = true) =>
    update(
      (p) => ({
        ...p,
        traces: (p.traces ?? []).map((t) => (t.id === id ? { ...t, ...ch } : t)),
      }),
      history,
    )
  const move = (id: string, dir: -1 | 1) =>
    update((p) => {
      const list = [...(p.traces ?? [])]
      const i = list.findIndex((t) => t.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= list.length) return p
      ;[list[i], list[j]] = [list[j], list[i]]
      return { ...p, traces: list }
    })
  return (
    <Section id="pictures" title="Pictures &amp; drawings" openWhen={fresh || tool === 'image'} badge={traces.length ? <span className="fold-badge">{traces.length}</span> : null}>
      <label className="button file">
        Add picture or drawing…
        <input
          type="file"
          accept="image/*,.svg"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (files.length) {
              set({ tool: 'image' })
              void takeFiles(files).then(setMsg)
            }
          }}
        />
      </label>
      <p className="hint">Or drop one on the canvas, or paste. A picture can be turned into a design, or sit under your lines to trace over. An SVG drawing can be turned straight into lead lines.</p>
      {msg && <p className="warn-text">{msg}</p>}
      {traces.length > 0 && (
        <ul className="layer-list">
          {[...traces].reverse().map((t) => (
            <li key={t.id} className={t.id === selectedTrace ? 'sel' : ''} onClick={() => set({ selectedTrace: t.id })}>
              <div className="layer-top">
                <img src={t.dataUrl} alt="" />
                <span className="layer-name" title={t.name}>
                  {t.name}
                </span>
                <button className="icon-btn" title={t.visible ? 'Hide' : 'Show'} onClick={() => patch(t.id, { visible: !t.visible })}>
                  {t.visible ? '👁' : '◌'}
                </button>
                <button className="icon-btn" title={t.locked ? 'Unlock' : 'Lock in place'} onClick={() => patch(t.id, { locked: !t.locked })}>
                  {t.locked ? '🔒' : '🔓'}
                </button>
              </div>
              {t.id === selectedTrace && (
                <div className="layer-body" onClick={(e) => e.stopPropagation()}>
                  <button className="wide-btn" onClick={() => set({ pendingPicture: { name: t.name, dataUrl: t.dataUrl, aspect: t.aspect, trace: t.id } })}>
                    Turn into a design…
                  </button>
                  <div className="row">
                    <label>Opacity</label>
                    <input type="range" min={0.05} max={1} step={0.05} value={t.opacity} onChange={(e) => patch(t.id, { opacity: +e.target.value }, false)} />
                  </div>
                  <div className="row">
                    <label>Width</label>
                    <InchInput value={t.width} min={0.25} onChange={(v) => patch(t.id, { width: v })} />
                  </div>
                  <div className="row">
                    <label>X / Y</label>
                    <InchInput value={t.x} min={-500} onChange={(v) => patch(t.id, { x: v })} />
                    <InchInput value={t.y} min={-500} onChange={(v) => patch(t.id, { y: v })} />
                  </div>
                  <div className="row small">
                    <button
                      onClick={() =>
                        update((p) => ({
                          ...p,
                          traces: (p.traces ?? []).map((x) => (x.id === t.id ? fitTrace(x, p.width, p.height) : x)),
                        }))
                      }
                    >
                      Fit panel
                    </button>
                    <button onClick={() => move(t.id, 1)} title="Bring forward">
                      ↑
                    </button>
                    <button onClick={() => move(t.id, -1)} title="Send back">
                      ↓
                    </button>
                    <button onClick={() => set({ tool: 'image' })} disabled={t.locked}>
                      Move
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        update((p) => ({
                          ...p,
                          traces: (p.traces ?? []).filter((x) => x.id !== t.id),
                        }))
                        set({ selectedTrace: null })
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function fitTrace<T extends { width: number; aspect: number; x: number; y: number }>(t: T, W: number, H: number): T {
  const width = Math.min(W, H / t.aspect)
  return { ...t, width, x: (W - width) / 2, y: (H - width * t.aspect) / 2 }
}

function BorderSection() {
  const [width, setWidth] = useState(1)
  const [corners, setCorners] = useState<'square' | 'mitre'>('square')
  const [design, setDesign] = useState<BorderDesign>('fit')
  const [pieces, setPieces] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const hasLines = useStore((s) => s.project.lines.length > 0)
  const shapeKind = useStore((s) => s.project.shape?.kind ?? 'rect')
  const isObject = useStore((s) => !!s.project.shape?.object)
  const curved = shapeKind === 'oval' || shapeKind === 'arch' || shapeKind === 'gothic'
  const apply = () => {
    const { update, project } = useStore.getState()
    setErr(null)
    const settings = { width, corners, design, pieces }
    const r = applyBorder(project, settings)
    if ('error' in r) return setErr(r.error)
    update(() => r, { label: `Border ${fmtIn(width)}`, kind: 'border', edit: { kind: 'border', ...settings } })
  }
  if (isObject) return null
  return (
    <Section id="border" title="Border" defaultOpen={false}>
      <div className="row">
        <label>Width</label>
        <InchInput value={width} min={0.25} max={6} onChange={setWidth} />
      </div>
      {curved && (
        <div className="row">
          <label title="How many pieces the curved part of the border is cut into">Pieces on curves</label>
          <input type="number" min={1} max={64} placeholder="auto" value={pieces ?? ''} onChange={(e) => setPieces(e.target.value ? Math.max(1, Math.min(64, Math.round(+e.target.value))) : null)} />
        </div>
      )}
      {shapeKind === 'rect' && (
        <div className="row">
          <label>Corners</label>
          <div className="seg">
            <button className={corners === 'square' ? 'active' : ''} onClick={() => setCorners('square')}>
              Squares
            </button>
            <button className={corners === 'mitre' ? 'active' : ''} onClick={() => setCorners('mitre')}>
              Mitred
            </button>
          </div>
        </div>
      )}
      {hasLines && (
        <div className="radio-list">
          <label>
            <input type="radio" checked={design === 'fit'} onChange={() => setDesign('fit')} /> Shrink the design to fit inside
          </label>
          <label>
            <input type="radio" checked={design === 'clip'} onChange={() => setDesign('clip')} /> Cut the design off at the border
          </label>
          <label>
            <input type="radio" checked={design === 'keep'} onChange={() => setDesign('keep')} /> Leave lines crossing the border
          </label>
        </div>
      )}
      <button onClick={apply}>Add border</button>
      {err && <p className="warn-text">{err}</p>}
      <p className="hint">The panel stays the same size. Undo removes the border again.</p>
    </Section>
  )
}

const SHAPE_KINDS: PanelShape['kind'][] = ['rect', 'rounded', 'oval', 'arch', 'gothic', 'polygon', 'custom']

/** Change the panel's outline; lines are stretched or cut to the new edge (undo restores them). */
function setShape(shape: PanelShape) {
  useStore.getState().update((p) => applyShape(p, shape), { label: `Shape: ${SHAPE_LABELS[shape.kind]}`, kind: 'shape', edit: { kind: 'shape', shape } })
}

function PanelShapePicker() {
  const project = useStore((s) => s.project)
  const { width: W, height: H } = project
  const shape: PanelShape = project.shape ?? { kind: 'rect' }
  const prm = shapeParams(W, H, shape)
  const [customOpen, setCustomOpen] = useState(false)
  const selection = useStore((s) => s.selection)
  const icon = (kind: PanelShape['kind']) => {
    const s = 18
    if (kind === 'custom')
      return (
        <svg viewBox="-1 -1 20 20" width="20" height="20">
          <path d="M3 15 C1 9 3 3 8 3 C11 3 11 6 14 6 C18 6 18 12 15 15 C12 17 6 17 3 15Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      )
    return (
      <svg viewBox={`-1 -1 ${s + 2} ${s + 2}`} width="20" height="20">
        <path
          d={outlinePath(
            outlineLines(s, s, {
              kind,
              sides: shape.kind === 'polygon' ? prm.sides : 8,
            }),
          )}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <>
      <div className="seg icons shape-picker">
        {SHAPE_KINDS.map((k) => (
          <button key={k} title={SHAPE_LABELS[k]} aria-label={SHAPE_LABELS[k]} className={shape.kind === k || (k === 'custom' && customOpen) ? 'active' : ''} onClick={() => (k === 'custom' ? setCustomOpen(true) : (setCustomOpen(false), shape.kind !== k && setShape({ kind: k })))}>
            {icon(k)}
          </button>
        ))}
      </div>
      {customOpen && shape.kind !== 'custom' && <CustomEdgeHelp selected={selection.length} onDone={() => setCustomOpen(false)} />}
      {shape.kind === 'custom' && (
        <div className="row small">
          <button onClick={editEdgeAsLines} title="Turn the edge into ordinary lines you can reshape, then make it the edge again">
            Edit the edge
          </button>
        </div>
      )}
      {shape.kind === 'rounded' && (
        <div className="row">
          <label>Corner radius</label>
          <InchInput value={prm.radius} min={0.25} max={Math.min(W, H) / 2} onChange={(v) => setShape({ ...shape, radius: v })} />
        </div>
      )}
      {(shape.kind === 'arch' || shape.kind === 'gothic') && (
        <div className="row">
          <label>Arch height</label>
          <InchInput value={prm.rise} min={shape.kind === 'gothic' ? W / 2 : 0.5} max={H} onChange={(v) => setShape({ ...shape, rise: v })} />
        </div>
      )}
      {shape.kind === 'polygon' && (
        <div className="row">
          <label>Sides</label>
          <NumInput value={prm.sides} min={3} max={16} whole onChange={(sides) => setShape({ ...shape, sides })} />
        </div>
      )}
      {shape.kind === 'oval' && Math.abs(W - H) > 1e-6 && (
        <div className="row small">
          <button
            onClick={() =>
              useStore.getState().update((p) => {
                const to = panelOf(p.width, p.width, p.shape)
                return { ...p, height: p.width, ...refitAccessories(p, to), lines: refitLines(p.lines, panelOf(p.width, p.height, p.shape), to, newLineId) }
              })
            }
          >
            Make it a circle
          </button>
        </div>
      )}
      {shape.kind !== 'rect' && (
        <p className="hint">
          {SHAPE_LABELS[shape.kind]} inside a {fmtIn(W)} × {fmtIn(H)} box. {shape.kind === 'polygon' && prm.sides === 4 ? 'Four sides make a diamond. ' : ''}
          {shape.kind === 'arch' && Math.abs(prm.rise - W / 2) < 1e-6 ? 'Arch height half the width makes a semicircle. ' : ''}
          Lines are cut at the new edge; Undo brings them back.
        </p>
      )}
    </>
  )
}

/** Make the selected lines (one closed loop) the panel's edge; the panel shrinks to fit it. */
function applySelectionAsEdge(): string | null {
  const { project, selection, update, set } = useStore.getState()
  const sel = project.lines.filter((l) => selection.includes(l.id))
  const loop = loopFromLines(sel)
  if (!loop) return sel.length < 2 ? 'Select the lines of the edge first (at least two).' : 'The selected lines must join end to end into one closed loop, with nothing branching off.'
  const pts = loop.flatMap((l) => flattenLine({ ...l, id: '' }, 0.002))
  const minX = Math.min(...pts.map((q) => q.x))
  const minY = Math.min(...pts.map((q) => q.y))
  const W = Math.max(...pts.map((q) => q.x)) - minX
  const H = Math.max(...pts.map((q) => q.y)) - minY
  if (W < 0.5 || H < 0.5) return 'That edge is too small for a panel.'
  const T = <Q extends { x: number; y: number } | undefined>(q: Q): Q => (q ? ({ x: q.x - minX, y: q.y - minY } as Q) : q)
  const tl = <L extends { p0: { x: number; y: number }; p1: { x: number; y: number }; c1?: { x: number; y: number }; c2?: { x: number; y: number } }>(l: L): L => ({ ...l, p0: T(l.p0), p1: T(l.p1), ...(l.c1 ? { c1: T(l.c1), c2: T(l.c2) } : {}) })
  const shape: PanelShape = { kind: 'custom', path: loop.map(tl) }
  const panel = panelOf(W, H, shape)
  const ids = new Set(selection)
  update((p) => ({
    ...p,
    width: W,
    height: H,
    shape,
    lines: clipLinesToPanel(p.lines.filter((l) => !ids.has(l.id)).map(tl), panel, 'inside', newLineId),
    ...copperPatch(p, (cu) => eachCopper(mapCopper(cu, T), (ls) => onGlass(ls, panel, newLineId))),
    ...fittingPatch(p, (fs) => shiftFittings(fs, T).filter((f) => insidePanel(panel, f.at) || nearestOnEdge(panel, f.at).d < 0.05)),
    assignments: p.assignments.map((a) => ({ ...a, seed: T(a.seed) })).filter((a) => insidePanel(panel, a.seed)),
    traces: p.traces?.map((t) => ({ ...t, x: t.x - minX, y: t.y - minY })),
  }))
  set({ selection: [] })
  return null
}

/** Turn a custom edge back into ordinary, selected lines on a rectangular panel. */
function editEdgeAsLines() {
  const { project, update, set } = useStore.getState()
  const path = project.shape?.path ?? []
  const lines = path.map((l) => ({ ...l, id: newLineId() }))
  update((p) => ({ ...p, shape: undefined, lines: [...p.lines, ...lines] }))
  set({ selection: lines.map((l) => l.id), tool: 'select' })
}

function CustomEdgeHelp({ selected, onDone }: { selected: number; onDone: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <div className="custom-help">
      <p className="hint">
        Draw the edge you want with any tool (lines, curves, shapes, or an imported drawing), so its lines join into one closed loop. Select all of them, then:
      </p>
      <button
        className="primary"
        disabled={selected < 2}
        onClick={() => {
          const err = applySelectionAsEdge()
          setMsg(err)
          if (!err) onDone()
        }}
      >
        Use selected lines as the edge
      </button>
      {msg && <p className="warn-text">{msg}</p>}
    </div>
  )
}

/** The 3D object behind this panel: what it is, face-to-face copying, new sizes. */
function ObjectSection() {
  const object = useStore((s) => s.project.shape!.object!)
  const [from, setFrom] = useState(() => Math.max(0, object.faces.findIndex((_, i) => matchingFaceMaps(object, i).length > 0)))
  const [resizing, setResizing] = useState(false)
  const matches = useMemo(() => matchingFaceMaps(object, from).length, [object, from])
  const pr = object.params
  const copy = () =>
    useStore.getState().update((p) => {
      const r = copyFaceDesign(p.lines, p.assignments, object, from, newLineId)
      return { ...p, ...copperPatch(p, (cu) => eachCopper(cu, (ls) => copyFaceDesign(ls, [], object, from, newLineId).lines)), lines: r.lines, assignments: r.assignments }
    })
  return (
    <>
      <p className="object-summary">
        <b>{OBJECT_LABELS[pr.kind]}</b> · {object.faces.length} faces{pr.kind !== 'box' && pr.kind !== 'mesh' ? ` · ${pr.sides} sides` : ''}
      </p>
      <div className="row">
        <label>Copy design of</label>
        <select value={from} onChange={(e) => setFrom(+e.target.value)}>
          {object.faces.map((f, i) => (
            <option key={i} value={i}>
              {f.name}
            </option>
          ))}
        </select>
      </div>
      <div className="row small">
        <button disabled={!matches} onClick={copy} title="Replace the lines and glass on every face of the same shape with this face's">
          {matches ? `Copy to ${matches} matching face${matches > 1 ? 's' : ''}` : 'No other face matches'}
        </button>
        {pr.kind === 'mesh' ? (
          <button onClick={() => useStore.getState().set({ mode: 'model' })} title="Change the shape in the Model step">
            Change the shape…
          </button>
        ) : (
          <button onClick={() => setResizing(true)}>Change sizes…</button>
        )}
      </div>
      {resizing && (
        <ObjectDialog
          initial={pr}
          onClose={() => setResizing(false)}
          onCreate={(np) => {
            const params = np.shape!.object!.params
            const r = applyObject(useStore.getState().project, params)
            if (!('error' in r)) useStore.getState().update(() => r, { label: `${OBJECT_LABELS[params.kind]} sizes`, kind: 'object', edit: { kind: 'object', params } })
            setResizing(false)
          }}
        />
      )}
      <p className="hint">Draw on any face; with symmetry set to Faces, lines repeat on matching faces as you draw. Changing sizes stretches each face's design to fit, and can be changed again later from the timeline.</p>
    </>
  )
}
