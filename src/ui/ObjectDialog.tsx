import { useMemo, useState } from 'react'
import { buildObject, defaultParams, OBJECT_LABELS, overlappingFaces, toCustom } from '../geometry/object3d'
import { outlinePath } from '../geometry/outline'
import { shapeToSvgPath } from '../geometry/polygon'
import { newProject } from '../model/defaults'
import type { ObjectKind, ObjectParams, Project } from '../model/types'
import { fmtIn } from '../model/units'
import { CustomObjectEditor } from './CustomObjectEditor'
import { InchInput, justCorrected } from './InchInput'
import { NumInput } from './NumInput'
import { Modal } from './Modal'
import { Viewer3D } from './Viewer3D'

const KINDS: ObjectKind[] = ['box', 'lantern', 'lampshade', 'pyramid', 'terrarium', 'custom']

/** Make (or resize) a 3D object: choose a form or design your own, see it folded and flat. */
export function ObjectDialog({ onCreate, onClose, initial }: { onCreate: (p: Project) => void; onClose: () => void; initial?: ObjectParams }) {
  const [p, setP] = useState<ObjectParams>(initial ?? defaultParams('lantern'))
  const [name, setName] = useState('')
  const set = (patch: Partial<ObjectParams>) => setP((q) => ({ ...q, ...patch }))
  const built = useMemo(() => {
    try {
      return { ok: buildObject(p) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [p])
  const b = built.ok
  const faces = b?.shape.object?.faces ?? []
  const s = b ? 260 / Math.max(b.width, b.height) : 1
  const create = () => {
    if (!b || justCorrected()) return
    const proj = newProject(name.trim() || OBJECT_LABELS[p.kind], b.width, b.height)
    onCreate({ ...proj, shape: b.shape })
  }
  const pick = (k: ObjectKind) => setP(k === 'custom' && p.kind !== 'custom' ? toCustom(p) : defaultParams(k))
  const editing = !!initial
  return (
    <Modal title={editing ? `${OBJECT_LABELS[p.kind]} sizes` : 'New 3D object'} onClose={onClose} wide>
      <div className="object-dialog">
        <div className="object-options">
          {!editing && (
            <div className="seg object-kinds">
              {KINDS.map((k) => (
                <button key={k} className={p.kind === k ? 'active' : ''} onClick={() => pick(k)} title={k === 'custom' ? 'Design your own: draw the footprint, then shape the sides row by row' : undefined}>
                  {k === 'custom' ? 'Custom…' : OBJECT_LABELS[k]}
                </button>
              ))}
            </div>
          )}
          {!editing && (
            <button className="draw-own" onClick={() => {
              const none = buildObject({ ...defaultParams('mesh'), mesh: { verts: [], faces: [] } })
              onCreate({ ...newProject(name.trim() || '3D object', none.width, none.height), shape: none.shape })
            }}>
              <b>Draw it yourself</b>
              <span>Start on an empty floor: draw outlines, pull them up, cut and join.</span>
            </button>
          )}
          {!editing && (
            <label className="row">
              <span>Name</span>
              <input value={name} placeholder={OBJECT_LABELS[p.kind]} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {p.kind === 'custom' ? (
            <CustomObjectEditor p={p} onChange={set} />
          ) : (
            <TemplateFields p={p} set={set} onCustomise={() => setP(toCustom(p))} />
          )}
          {b && (
            <p className="hint">
              {faces.length} faces, laid flat in a {fmtIn(b.width)} × {fmtIn(b.height)} panel
              {b.parts > 1 ? `, in ${b.parts} separate parts (it doesn't lie flat in one piece)` : ''}. Fold lines are seams you solder; each face is designed in place and can be repeated on matching faces.
            </p>
          )}
          {b?.overlaps && <p className="warn-text">Some faces overlap when laid flat (red in the picture). Try fewer sides or a lower height.</p>}
          {built.error && <p className="warn-text">{built.error}</p>}
          <div className="row">
            <button className="primary" disabled={!b || b.overlaps} onClick={create}>
              {editing ? 'Apply' : `Create ${OBJECT_LABELS[p.kind].toLowerCase()}${p.kind === 'custom' ? ' shape' : ''}`}
            </button>
          </div>
        </div>
        <div className="object-previews">
          {b?.shape.object && <Viewer3D object={b.shape.object} pieces={[]} size={240} />}
          {b && (
            <svg width={b.width * s + 12} height={b.height * s + 12} viewBox={`${-6 / s} ${-6 / s} ${b.width + 12 / s} ${b.height + 12 / s}`} className="net-preview" aria-label="The object laid flat">
              <path d={outlinePath(b.shape.path ?? [])} fill="#f7f3ea" stroke="#2c2a28" strokeWidth={1.5 / s} />
              {b.overlaps &&
                b.shape.object &&
                overlappingFaces(b.shape.object).map((i) => (
                  <path key={'o' + i} d={shapeToSvgPath(b.shape.object!.faces[i].net)} fill="rgba(198,47,62,0.28)" stroke="#c62f3e" strokeWidth={2 / s} />
                ))}
              {(b.shape.folds ?? []).map((f, i) => (
                <line key={i} x1={f.p0.x} y1={f.p0.y} x2={f.p1.x} y2={f.p1.y} stroke="#2c2a28" strokeWidth={1 / s} strokeDasharray={`${4 / s} ${3 / s}`} />
              ))}
            </svg>
          )}
        </div>
      </div>
    </Modal>
  )
}

function TemplateFields({ p, set, onCustomise }: { p: ObjectParams; set: (patch: Partial<ObjectParams>) => void; onCustomise: () => void }) {
  return (
    <>
      {p.kind !== 'box' && (
        <label className="row">
          <span>Sides</span>
          <NumInput value={p.sides} min={3} max={12} whole onChange={(sides) => set({ sides })} />
        </label>
      )}
      <div className="row">
        <label>{p.kind === 'box' ? 'Width' : p.kind === 'lampshade' ? 'Side width at bottom' : 'Side width'}</label>
        <InchInput value={p.width} min={0.5} max={40} onChange={(v) => set({ width: v })} />
      </div>
      {p.kind === 'box' && (
        <div className="row">
          <label>Depth</label>
          <InchInput value={p.depth} min={0.5} max={40} onChange={(v) => set({ depth: v })} />
        </div>
      )}
      {p.kind === 'lampshade' && (
        <div className="row">
          <label>Side width at top</label>
          <InchInput value={p.topWidth} min={0.25} max={40} onChange={(v) => set({ topWidth: v })} />
        </div>
      )}
      <div className="row">
        <label>{p.kind === 'pyramid' ? 'Height to the tip' : 'Height'}</label>
        <InchInput value={p.height} min={0.5} max={40} onChange={(v) => set({ height: v })} />
      </div>
      {p.kind === 'terrarium' && (
        <div className="row">
          <label>Roof height</label>
          <InchInput value={p.roofHeight} min={0.25} max={40} onChange={(v) => set({ roofHeight: v })} />
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={p.bottom} onChange={(e) => set({ bottom: e.target.checked })} /> {p.kind === 'box' ? 'Bottom' : 'Base'}
      </label>
      {(p.kind === 'box' || p.kind === 'lantern' || p.kind === 'lampshade') && (
        <label className="check">
          <input type="checkbox" checked={p.top} onChange={(e) => set({ top: e.target.checked })} /> {p.kind === 'box' ? 'Lid' : 'Top'}
        </label>
      )}
      <p className="hint">
        Want a different footprint, more rows, a bell or a diamond pattern?{' '}
        <button className="link" onClick={onCustomise}>
          Customise this shape
        </button>
      </p>
    </>
  )
}
