import { useEffect, useMemo, useRef, useState } from 'react'
import { buildObject } from '../../geometry/object3d'
import { edgeEnds, edges, faceArea, faceBox, faceLabel, faceVerts, flatness, meshBounds, weld } from '../../mesh/mesh'
import { moveVerts, noSel } from '../../mesh/ops'
import { parseOBJ, parseSTL, prepareImport, toOBJ, toSTL } from '../../mesh/io'
import { buildSurface, primitive, PRIMITIVES, PROFILE_NAMES, radiusForSide, type PrimitiveName, type ProfileName, type SurfaceSpec } from '../../mesh/shapes'
import { vadd, vdist, vmean, vsub } from '../../mesh/v3'
import type { Mesh, Object3D, V3 } from '../../model/types'
import { fmtArea, fmtIn } from '../../model/units'
import { adjustLast, applyModifiers, commitMesh, commitModifiers, currentMesh, runOp, useModel, type Pivot, type SnapMode } from '../../store/model'
import { evalModifiers, MODIFIER_NAMES } from '../../mesh/modifiers'
import type { Modifier } from '../../model/types'
import { faceLimit, showMeshProblem, type FaceLimit, useMeshProblems, useMeshReview } from '../../store/meshReview'
import { useStore } from '../../store/store'
import { InchInput } from '../InchInput'
import { JigNote } from '../JigNote'
import { NumInput } from '../NumInput'
import { saveFileOrWarn } from '../save'
import { NextStep } from '../NextStep'
import { Section } from '../Section'
import { OPERATORS, type OpGroup } from './operators'

const r3 = (x: number) => Math.round(x * 1000) / 1000

/** The Model step's side panel. */
export function ModelPanel({ mesh, onFrame }: { mesh: Mesh; onFrame: (face: number) => void }) {
  const md = useModel()
  const library = useStore((s) => s.library)
  const object = useStore((s) => s.project.shape?.object)
  const most = faceLimit(library, useStore((s) => s.workshop.maxPiece))
  const mods = object?.params.kind === 'mesh' ? object.params.modifiers : undefined
  // the glass is checked as it will be made: with the live copies
  const full = useMemo(() => evalModifiers(mesh, mods), [mesh, mods])
  // until you change the shape itself, picking a starting shape is the first thing to do
  const untouched = useStore((s) => s.steps.slice(0, s.cursor).every((st) => st.label.startsWith('Shape') || st.label.startsWith('New')))
  const { all: found, left: undecided } = useMeshProblems()
  // what can't be made still counts when you leave it; the rest goes quiet
  const mustFix = found.filter((p) => p.severity === 'error').length
  const checkNote = mustFix ? undefined : undecided.length ? `${undecided.length} to consider` : found.length ? `${found.length} left as ${found.length === 1 ? 'it is' : 'they are'}` : 'all good'
  const parts = useMemo(() => {
    if (object?.params.kind !== 'mesh') return null
    try {
      return buildObject(object.params).parts
    } catch {
      return null
    }
  }, [object])

  return (
    <div className="side-panel model-panel">
      <h2>Model</h2>
      {untouched && <p className="hint">Shape the object here, then design its glass in Draw. Every face is one flat piece of glass.</p>}
      <Section id="model-add" title={untouched ? 'Start from a shape' : 'New shape'} openWhen={untouched && !md.edit} note={untouched ? undefined : 'replaces the model'}>
        <AddShapes />
      </Section>
      {md.edit && (
        <Section id="model-tools2" title="All tools" defaultOpen={false} note="as in the menus">
          <Tools />
        </Section>
      )}
      <Section id="model-sel" title={md.edit ? 'Selection' : 'Size'}>
        {md.edit ? <SelectionInfo mesh={mesh} most={most} onFrame={onFrame} /> : <SizeInfo mesh={full} object={object} />}
      </Section>
      {md.edit && (
        <Section id="model-moving" title="Moving" defaultOpen={false} note={md.snap === 'off' ? 'free' : md.snap === 'vertex' ? 'snaps to corners' : 'snaps to 1/16"'}>
          <div className="row">
            <label htmlFor="model-snap">Snap to</label>
            <select id="model-snap" value={md.snap} title="Hold Ctrl while moving to snap to 1/16&quot; steps any time" onChange={(e) => md.set({ snap: e.target.value as SnapMode })}>
              <option value="off">Nothing</option>
              <option value="increment">1/16" steps</option>
              <option value="vertex">Other corners</option>
            </select>
          </div>
          <div className="row">
            <label htmlFor="model-pivot">Turn about</label>
            <select id="model-pivot" value={md.pivot} title="The point things turn and scale about" onChange={(e) => md.set({ pivot: e.target.value as Pivot })}>
              <option value="median">The middle</option>
              <option value="active">The last one picked</option>
              <option value="cursor">The 3D cursor</option>
            </select>
          </div>
        </Section>
      )}
      <Section id="model-live" title="Live changes" openWhen={!!mods?.length} badge={mods?.some((x) => x.on) ? <span className="tab-badge">{mods.filter((x) => x.on).length}</span> : undefined}>
        <LiveChanges mods={mods ?? []} />
      </Section>
      <Section id="model-check" title="Glass check" openWhen={mustFix > 0 || !!md.review} note={checkNote} badge={mustFix ? <span className="tab-badge todo">{mustFix}</span> : undefined}>
        <GlassCheck most={most} />
      </Section>
      <Section id="model-pattern" title="Pattern" defaultOpen={false}>
        <p className="small">
          {full.faces.length} faces · {(mesh.seams ?? []).length} marked seam{(mesh.seams ?? []).length === 1 ? '' : 's'}
          {parts !== null && <> · the flat pattern is in {parts} part{parts === 1 ? '' : 's'}</>}
        </p>
        <p className="hint">The flat pattern is unfolded for you, folding along the longest edges. Mark seams (Edit mode, select edges, Ctrl+E) where you want it cut apart.</p>
      </Section>
      <Section id="model-file" title="Import and export" defaultOpen={false}>
        <FileTools mesh={full} />
      </Section>
      <NextStep mode="model" />
    </div>
  )
}

function AddShapes() {
  const [surface, setSurface] = useState(false)
  const [join, setJoin] = useState(false)
  // Add › Surface from a curve… (in the menus) opens the form here
  useEffect(() => {
    const on = () => setSurface(true)
    window.addEventListener('gs-open-surface', on)
    return () => window.removeEventListener('gs-open-surface', on)
  }, [])
  const put = (m: Mesh, label: string) => {
    const cur = useModel.getState()
    let next = m
    if (join) {
      const old = currentMesh()
      if (old) {
        const off = old.verts.length
        let k = old.faces.reduce((a, f) => Math.max(a, Number(f.id.replace(/\D/g, '')) || 0), 0)
        // place the new part beside the old one
        const b0 = meshBounds(old), b1 = meshBounds(m)
        const dx = b0.max[0] - b1.min[0] + 1
        next = weld({ verts: [...old.verts, ...m.verts.map((p) => [p[0] + dx, p[1], p[2]] as V3)], faces: [...old.faces, ...m.faces.map((f) => ({ ...f, id: `f${++k}`, loop: f.loop.map((v) => v + off) }))], seams: old.seams })
      }
    }
    // a new shape starts without live copies or hidden faces
    if (commitMesh(next, join ? `Add ${label.toLowerCase()}` : `Shape: ${label}`, join ? undefined : [])) cur.set({ sel: noSel(), lastOp: null, ...(join ? {} : { hidden: [] }) })
  }
  return (
    <>
      <div className="shape-grid">
        {(Object.keys(PRIMITIVES) as PrimitiveName[]).map((k) => (
          <button key={k} onClick={() => put(primitive(k), PRIMITIVES[k])}>
            {PRIMITIVES[k]}
          </button>
        ))}
        <button className="primary" onClick={() => setSurface(!surface)} aria-expanded={surface}>
          Surface from a curve…
        </button>
      </div>
      <label className="chk-row">
        <input type="checkbox" checked={join} onChange={(e) => setJoin(e.target.checked)} /> Add to the model (instead of replacing it)
      </label>
      {surface && <SurfaceForm onMake={(m, label) => put(m, label)} />}
    </>
  )
}

/** Surfaces made into flat panels: turned (revolve), lofted between rings, or a geodesic ball. */
function SurfaceForm({ onMake }: { onMake: (m: Mesh, label: string) => void }) {
  const [s, setS] = useState<SurfaceSpec>({ kind: 'revolve', profile: 'bell', radius: 5, height: 6, rows: 4, sides: 8, topShare: 0.3, capBottom: false, capTop: true, twist: 0 })
  const preview = useMemo(() => {
    try {
      return buildSurface(s)
    } catch {
      return null
    }
  }, [s])
  const info = useMemo(() => {
    if (!preview) return null
    const boxes = preview.faces.map((f) => faceBox(faceVerts(preview, f)))
    const biggest = boxes.reduce((a, b) => (b[0] * b[1] > a[0] * a[1] ? b : a), [0, 0])
    return { faces: preview.faces.length, biggest, bent: preview.faces.filter((f) => flatness(faceVerts(preview, f)) > 1 / 32).length }
  }, [preview])
  const num = (label: string, key: string, step: number, min: number, max: number) => (
    <label className="field">
      <span>{label}</span>
      <NumInput step={step} min={min} max={max} whole={step === 1} value={(s as Record<string, unknown>)[key] as number} onChange={(v) => setS({ ...s, [key]: v } as SurfaceSpec)} />
    </label>
  )
  return (
    <div className="surface-form">
      <div className="seg">
        {(['revolve', 'loft', 'geodesic'] as const).map((k) => (
          <button key={k} className={s.kind === k ? 'active' : ''} onClick={() => setS(k === 'revolve' ? { kind: 'revolve', profile: 'bell', radius: 5, height: 6, rows: 4, sides: 8, topShare: 0.3, capBottom: false, capTop: true, twist: 0 } : k === 'loft' ? { kind: 'loft', sides: 6, bottom: radiusForSide(6, 4), top: radiusForSide(6, 2), height: 6, rows: 3, twist: 30, capBottom: true, capTop: false } : { kind: 'geodesic', radius: 4, detail: 1, half: true })}>
            {k === 'revolve' ? 'Turned' : k === 'loft' ? 'Twisted' : 'Geodesic'}
          </button>
        ))}
      </div>
      {s.kind === 'revolve' && (
        <>
          <label className="field">
            <span>Profile</span>
            <select value={s.profile} onChange={(e) => setS({ ...s, profile: e.target.value as ProfileName })}>
              {(Object.keys(PROFILE_NAMES) as ProfileName[]).map((p) => (
                <option key={p} value={p}>
                  {PROFILE_NAMES[p]}
                </option>
              ))}
            </select>
          </label>
          {num('Widest radius (in)', 'radius', 0.25, 0.5, 30)}
          {num('Height (in)', 'height', 0.25, 0.5, 40)}
          {num('Sides round', 'sides', 1, 3, 48)}
          {num('Rows up', 'rows', 1, 1, 30)}
          {(s.profile === 'cone' || s.profile === 'bell') && num('Top width (share of bottom)', 'topShare', 0.05, 0, 2)}
          {num('Twist per row (°)', 'twist', 1, -60, 60)}
          <label className="chk-row">
            <input type="checkbox" checked={s.capBottom} onChange={(e) => setS({ ...s, capBottom: e.target.checked })} /> Bottom
          </label>
          <label className="chk-row">
            <input type="checkbox" checked={s.capTop} onChange={(e) => setS({ ...s, capTop: e.target.checked })} /> Top
          </label>
        </>
      )}
      {s.kind === 'loft' && (
        <>
          {num('Sides', 'sides', 1, 3, 24)}
          {num('Bottom radius (in)', 'bottom', 0.25, 0, 30)}
          {num('Top radius (in)', 'top', 0.25, 0, 30)}
          {num('Height (in)', 'height', 0.25, 0.5, 40)}
          {num('Rows', 'rows', 1, 1, 20)}
          {num('Twist, bottom to top (°)', 'twist', 5, -180, 180)}
          <label className="chk-row">
            <input type="checkbox" checked={s.capBottom} onChange={(e) => setS({ ...s, capBottom: e.target.checked })} /> Bottom
          </label>
          <label className="chk-row">
            <input type="checkbox" checked={s.capTop} onChange={(e) => setS({ ...s, capTop: e.target.checked })} /> Top
          </label>
        </>
      )}
      {s.kind === 'geodesic' && (
        <>
          {num('Radius (in)', 'radius', 0.25, 0.5, 30)}
          {num('Detail (0–3)', 'detail', 1, 0, 3)}
          <label className="chk-row">
            <input type="checkbox" checked={s.half} onChange={(e) => setS({ ...s, half: e.target.checked })} /> Dome (half)
          </label>
        </>
      )}
      {info && (
        <p className={`small ${info.biggest[0] > 6 || info.biggest[1] > 4 ? 'warn-text' : ''}`}>
          {info.faces} flat pieces · biggest {fmtIn(info.biggest[0], 8)} × {fmtIn(info.biggest[1], 8)}
          {info.bent ? ` · ${info.bent} not flat` : ''}
        </p>
      )}
      <button className="primary" disabled={!preview} onClick={() => preview && onMake(preview, s.kind === 'revolve' ? PROFILE_NAMES[s.profile] : s.kind === 'loft' ? 'Twisted shape' : 'Geodesic')}>
        Make it
      </button>
    </div>
  )
}

const GROUPS: OpGroup[] = ['Faces', 'Edges', 'Corners', 'Mesh', 'Glass', 'Select']

function Tools() {
  const sm = useModel((s) => s.selectMode)
  const order = sm === 'face' ? GROUPS : sm === 'edge' ? ['Edges', 'Faces', 'Corners', 'Mesh', 'Glass', 'Select'] : ['Corners', 'Edges', 'Faces', 'Mesh', 'Glass', 'Select']
  return (
    <div className="op-groups">
      {(order as OpGroup[]).map((g) => (
        <div key={g} className="op-group">
          <h4>{g}</h4>
          <div className="op-buttons">
            {OPERATORS.filter((o) => o.group === g).map((o) => (
              <button key={o.id} title={`${o.hint ?? o.label}${o.key ? ` (${o.key})` : ''}`} onClick={o.run}>
                {o.label}
                {o.key && <kbd>{o.key}</kbd>}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function AdjustLast({ bare }: { bare?: boolean } = {}) {
  const op = useModel((s) => s.lastOp)!
  return (
    <div className={`adjust-last ${bare ? 'bare' : ''}`} role="group" aria-label="Adjust last operation">
      {!bare && <h4>Adjust: {op.label}</h4>}
      {op.fields.map((f) => (
        <label key={f.key} className="field">
          <span>
            {f.label}
            {f.unit ? ` (${f.unit === 'in' ? '"' : f.unit})` : ''}
          </span>
          <NumInput step={f.step} min={f.min} max={f.max} value={r3(op.params[f.key] ?? 0)} onChange={(v) => adjustLast({ ...op.params, [f.key]: v })} />
        </label>
      ))}
      <p className="hint">Change a number and press Enter: the step is redone with it.</p>
    </div>
  )
}

function SizeInfo({ mesh, object }: { mesh: Mesh; object?: Object3D }) {
  const b = meshBounds(mesh)
  const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const scaleTo = (axis: number, v: number) => {
    if (!(v > 0) || size[axis] <= 0) return
    const k = v / size[axis]
    runOp('Resize', (m) => ({ mesh: moveVerts(m, m.verts.map((_, i) => i), (p) => [b.centre[0] + (p[0] - b.centre[0]) * k, b.min[1] + (p[1] - b.min[1]) * k, b.centre[2] + (p[2] - b.centre[2]) * k] as V3), sel: noSel() }))
  }
  return (
    <>
      <div className="xyz">
        {['Width', 'Height', 'Depth'].map((l, i) => (
          <label key={l} className="field">
            <span>{l}</span>
            <InchInput value={size[i]} min={0.25} max={120} onChange={(v) => scaleTo(i, v)} />
          </label>
        ))}
      </div>
      <p className="hint">Changing one size scales the whole object evenly. G, R and S in the view move, turn and scale it freely.</p>
      {object && <JigNote object={object} />}
    </>
  )
}

function SelectionInfo({ mesh, most, onFrame }: { mesh: Mesh; most: FaceLimit; onFrame: (face: number) => void }) {
  const md = useModel()
  const s = md.sel
  const sm = md.selectMode
  const verts = sm === 'face' ? [...new Set(mesh.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))] : sm === 'edge' ? [...new Set(s.edges.flatMap(edgeEnds))] : s.verts
  if (!verts.length) return <p className="hint">Nothing selected. Click a {sm === 'vert' ? 'corner' : sm === 'edge' ? 'edge' : 'face'}, or press A for everything.</p>
  const mid = vmean(verts.map((v) => mesh.verts[v]))
  const moveTo = (axis: number, val: number) => {
    const d: V3 = [0, 0, 0]
    d[axis] = val - mid[axis]
    runOp('Move', (m, ss) => ({ mesh: moveVerts(m, verts, (p) => vadd(p, d)), sel: ss }))
  }
  const face = sm === 'face' && s.faces.length === 1 ? mesh.faces.find((f) => f.id === s.faces[0]) : null
  const edge = sm === 'edge' && s.edges.length === 1 ? s.edges[0] : null
  return (
    <>
      <p className="small">
        {sm === 'face' ? `${s.faces.length} face${s.faces.length === 1 ? '' : 's'}` : sm === 'edge' ? `${s.edges.length} edge${s.edges.length === 1 ? '' : 's'}` : `${s.verts.length} corner${s.verts.length === 1 ? '' : 's'}`}
        {verts.length > 1 ? ' · middle at' : ' at'}
      </p>
      <div className="xyz">
        {(['X', 'Y (up)', 'Z'] as const).map((l, i) => (
          <label key={l} className="field">
            <span>{l}</span>
            <NumInput step={0.0625} value={r3(mid[i])} onChange={(v) => moveTo(i, v)} />
          </label>
        ))}
      </div>
      {edge && (() => {
        const [a, b] = edgeEnds(edge)
        const len = vdist(mesh.verts[a], mesh.verts[b])
        const info = edges(mesh).get(edge)
        return (
          <p className="small">
            Length {fmtIn(len, 16)}
            {info?.faces.length === 1 ? ' · open edge (rim)' : ''}
            {(mesh.seams ?? []).includes(edge) ? ' · seam' : ''}
          </p>
        )
      })()}
      {face && (() => {
        const ps = faceVerts(mesh, face)
        const [L, S] = faceBox(ps)
        const [long, short] = most.size
        const fits = L <= long + 1e-6 && S <= short + 1e-6
        const fl = flatness(ps)
        const i = mesh.faces.indexOf(face)
        return (
          <div className="face-info">
            <div className="face-info-head">
              <strong>{faceLabel(face)}</strong>
              <button className="link" onClick={() => onFrame(i)}>
                Face on
              </button>
            </div>
            <ul>
              <li>
                {ps.length} corners · about {fmtIn(L, 8)} × {fmtIn(S, 8)} · {fmtArea(faceArea(mesh, face))}
              </li>
              <li className={fits ? '' : 'warn-text'}>{most.by === 'limit' ? `${fits ? 'Within' : 'Over'} your ${long}×${short}" size limit${fits ? '' : ': cut it smaller'}` : fits ? `Fits a ${long}×${short}" sheet` : `Bigger than your ${long}×${short}" sheets: cut it smaller`}</li>
              <li className={fl > 1 / 32 ? 'warn-text' : ''}>{fl > 1 / 32 ? `Not flat: ${fmtIn(fl, 32)} off` : 'Flat'}</li>
            </ul>
          </div>
        )
      })()}
    </>
  )
}

function GlassCheck({ most }: { most: FaceLimit }) {
  const { all, left, declined } = useMeshProblems()
  const shown = useMeshReview().problem
  const again = declined.length > 0 && (
    <p className="hint">
      {declined.length} left as {declined.length === 1 ? 'it is' : 'they are'}.{' '}
      <button className="link" onClick={() => {
          useStore.getState().decline(declined.map((p) => p.key), false)
          const { review, set } = useModel.getState()
          if (review) set({ review: { ...review, no: 0 } })
        }}>
        Ask me again
      </button>
    </p>
  )
  if (!all.length)
    return (
      <p className="ok-text small">
        Every face is flat glass {most.by === 'limit' ? `within your ${most.size[0]}×${most.size[1]}" size limit` : `that fits a ${most.size[0]}×${most.size[1]}" sheet`}, and every joint can be soldered.
      </p>
    )
  // one row for each kind of problem; the card in the view goes through them
  const kinds = [...new Set(left.map((p) => p.title))].map((title) => left.filter((p) => p.title === title))
  return (
    <>
      <ul className="issue-list">
        {kinds.map((ps) => (
          <li key={ps[0].title} className={`${ps[0].severity} ${ps.some((p) => p.key === shown?.key) ? 'picked' : ''}`}>
            <span>
              {ps[0].title}
              {ps.length > 1 && ` · ${ps.length}`}
            </span>
            <button className="link" onClick={() => showMeshProblem(ps[0], left)} title="Show it on the model, and what would fix it">
              Show
            </button>
          </li>
        ))}
      </ul>
      {left.length > 0 && (
        <button className="small-btn" onClick={() => showMeshProblem(left[0], left, { yes: 0, no: 0 })} title="See each one on the model, and accept or decline its fix">
          {left.length === 1 ? 'Show me' : `Go through all ${left.length}, one at a time`}
        </button>
      )}
      {again}
    </>
  )
}

/** Export takes the whole object, live copies included; an import replaces it, so it starts without any. */
function FileTools({ mesh }: { mesh: Mesh }) {
  const input = useRef<HTMLInputElement>(null)
  const [units, setUnits] = useState<'in' | 'mm' | 'cm' | 'fit'>('in')
  const name = useStore((s) => s.project.name)
  const download = (data: BlobPart, file: string, type: string) => saveFileOrWarn(file, new Blob([data], { type }))
  const onFile = async (f: File) => {
    try {
      const raw = /\.stl$/i.test(f.name) ? parseSTL(await f.arrayBuffer()) : parseOBJ(await f.text())
      const m = prepareImport(raw, units === 'fit' ? { unitsToInches: 1, fitTo: 8 } : { unitsToInches: units === 'mm' ? 1 / 25.4 : units === 'cm' ? 1 / 2.54 : 1 })
      if (m.faces.length > 2000) throw new Error(`That model has ${m.faces.length} faces after merging flat areas: too many pieces of glass. Simplify it first.`)
      if (commitMesh(m, `Import ${f.name}`, [])) useModel.getState().set({ sel: noSel(), lastOp: null, hidden: [] })
    } catch (e) {
      window.dispatchEvent(new CustomEvent('gs-toast', { detail: (e as Error).message }))
    }
  }
  const safe = name.replace(/[^\w-]+/g, '_') || 'model'
  return (
    <>
      <div className="row small">
        <button onClick={() => input.current?.click()}>Import OBJ or STL…</button>
        <select value={units} onChange={(e) => setUnits(e.target.value as typeof units)} aria-label="Units in the file">
          <option value="in">in inches</option>
          <option value="mm">in mm</option>
          <option value="cm">in cm</option>
          <option value="fit">fit to 8"</option>
        </select>
        <input ref={input} type="file" accept=".obj,.stl" hidden onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void onFile(f)
          e.target.value = ''
        }} />
      </div>
      <p className="hint">Flat areas made of triangles are joined back into single pieces.</p>
      <div className="row small">
        <button onClick={() => download(toOBJ(mesh, name), `${safe}.obj`, 'text/plain')}>Export OBJ</button>
        <button onClick={() => download(toSTL(mesh), `${safe}.stl`, 'model/stl')}>Export STL</button>
      </div>
    </>
  )
}

export { vsub }

const LIVE_HINT: Record<Modifier['kind'], string> = {
  mirror: 'Edit one side; the other side copies it, flipped across the pink sheet. Corners on it stay on it.',
  radial: 'Edit one slice; the copies round the middle follow.',
  linear: 'Edit the first one; the copies in the row follow.',
}

/** Live modifiers: the copies follow every edit until you apply them. */
function LiveChanges({ mods }: { mods: Modifier[] }) {
  const set = (i: number, patch: Partial<Modifier>, label: string) => commitModifiers(mods.map((x, k) => (k === i ? ({ ...x, ...patch } as Modifier) : x)), label)
  const has = (k: Modifier['kind']) => mods.some((x) => x.kind === k)
  const add = (id: string) => OPERATORS.find((o) => o.id === id)?.run()
  return (
    <div className="live-mods">
      {!mods.length && <p className="hint">Make one part and let the rest copy it. Edit a half and see the whole: change one panel of a lampshade and every panel changes with it.</p>}
      {mods.map((x, i) => (
        <div key={x.id} className={`live-mod ${x.on ? '' : 'off'}`}>
          <div className="live-mod-head">
            <label>
              <input type="checkbox" checked={x.on} onChange={() => set(i, { on: !x.on }, x.on ? `Turn off ${MODIFIER_NAMES[x.kind].toLowerCase()}` : `Turn on ${MODIFIER_NAMES[x.kind].toLowerCase()}`)} />
              <b>{MODIFIER_NAMES[x.kind]}</b>
            </label>
            <button className="link" title="Remove (the copies go; your part stays)" onClick={() => commitModifiers(mods.filter((_, k) => k !== i), `Remove ${MODIFIER_NAMES[x.kind].toLowerCase()}`)}>
              Remove
            </button>
          </div>
          {x.kind === 'mirror' && (
            <div className="row">
              <span className="small">Across</span>
              <select value={x.axis} onChange={(e) => set(i, { axis: Number(e.target.value) as 0 | 2 }, 'Mirror axis')}>
                <option value={0}>left–right</option>
                <option value={2}>front–back</option>
              </select>
              <label className="small">
                <input type="checkbox" checked={x.clip} onChange={() => set(i, { clip: !x.clip }, 'Mirror clipping')} /> keep the middle joined
              </label>
            </div>
          )}
          {x.kind === 'radial' && (
            <div className="row">
              <span className="small">Copies</span>
              <NumInput min={2} max={64} whole value={x.count} onChange={(count) => set(i, { count }, 'Repeat round copies')} style={{ width: 60 }} />
            </div>
          )}
          {x.kind === 'linear' && (
            <div className="row">
              <span className="small">Copies</span>
              <NumInput min={2} max={40} whole value={x.count} onChange={(count) => set(i, { count }, 'Repeat copies')} style={{ width: 60 }} />
              <span className="small">Gap</span>
              <InchInput value={x.gap} onChange={(v) => set(i, { gap: v }, 'Repeat gap')} />
            </div>
          )}
          <p className="hint">{LIVE_HINT[x.kind]}</p>
        </div>
      ))}
      <div className="row wrap">
        {!has('mirror') && <button onClick={() => add('live-mirror')}>+ Mirror</button>}
        {!has('radial') && <button onClick={() => add('live-radial')}>+ Repeat round</button>}
        {!has('linear') && <button onClick={() => add('live-linear')}>+ Repeat in a row</button>}
      </div>
      <div className="row wrap">
        <button className="link" title="Delete faces left of the middle, ready for a live mirror" onClick={() => add('keep-half')}>Keep the right half</button>
        <button className="link" title="Keep one wedge of a round shape, ready for a live repeat" onClick={() => add('keep-slice')}>Keep one slice</button>
        {mods.length > 0 && (
          <button className="link" title="Make the copies part of the model, to edit them one by one" onClick={() => applyModifiers()}>
            Apply (make copies real)
          </button>
        )}
      </div>
    </div>
  )
}
