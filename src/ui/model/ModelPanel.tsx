import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { buildObject } from '../../geometry/object3d'
import { edgesWithoutJig, hasJig, jigAngle, jigsText, readJigs } from '../../geometry/jigs'
import { checkMesh, DEFAULT_CHECK, edgeAngle, edgeCorner, edgeEnds, edges, faceArea, faceBox, faceLabel, faceVerts, flatness, meshBounds } from '../../mesh/mesh'
import { moveVerts, noSel, resizeMesh, selFrom } from '../../mesh/ops'
import { parseOBJ, parseSTL, prepareImport, toOBJ, toSTL } from '../../mesh/io'
import { buildSurface, primitive, PRIMITIVES, PROFILE_NAMES, radiusForSide, type PrimitiveName, type ProfileName, type SurfaceSpec } from '../../mesh/shapes'
import { vadd, vdist, vmean } from '../../mesh/v3'
import type { Mesh, V3 } from '../../model/types'
import { fmtIn } from '../../model/units'
import { addShape } from '../../store/addShape'
import { adjustLast, applyModifiers, commitMesh, commitModifiers, runOp, setJigs, useModel } from '../../store/model'
import { evalModifiers, MODIFIER_NAMES } from '../../mesh/modifiers'
import type { Modifier } from '../../model/types'
import { useStore } from '../../store/store'
import { InchInput } from '../InchInput'
import { NextStep } from '../NextStep'
import { Section } from '../Section'
import { bodyId, bodyIds, bodyName } from '../../features/refs'
import { make } from '../../store/session'
import { doorsOf, HARDWARE, hardwareDetail, hardwareList, hardwareName, spotsOf } from '../../hardware/hardware'
import { combineParts, pickHardware, remove, selectBody, swingDoor } from './formOps'
import { PIECE_COL } from './editTool'
import { opById, OPERATORS, viewKey } from './operators'

const r3 = (x: number) => Math.round(x * 1000) / 1000

/** The Model step's side panel. */
export function ModelPanel({ mesh }: { mesh: Mesh }) {
  const md = useModel()
  const library = useStore((s) => s.library)
  const object = useStore((s) => s.project.shape?.object)
  // the largest sheet you have (most are 6 × 4)
  const sheet = useMemo<[number, number]>(() => {
    const big = library.filter((g) => !g.isScrap).sort((a, b) => b.width * b.height - a.width * a.height)[0]
    return big ? [Math.max(big.width, big.height), Math.min(big.width, big.height)] : [6, 4]
  }, [library])
  // the same room at a sheet's edges as Check allows, less what the seams take off a piece
  const waste = useStore((s) => Math.max(0, 2 * s.project.layout.edgeTrim + s.project.layout.cuttingRoom - 1 / 32))
  const mods = object?.params.kind === 'mesh' ? object.params.modifiers : undefined
  // the glass is checked as it will be made: with the live copies
  const full = useMemo(() => {
    const m = evalModifiers(mesh, mods)
    return m.faces.some((f) => f.open) ? { ...m, faces: m.faces.filter((f) => !f.open) } : m
  }, [mesh, mods])
  // until you change the shape itself, picking a starting shape is the first thing to do
  const untouched = useStore((s) => s.steps.slice(0, s.cursor).every((st) => st.label.startsWith('Shape') || st.label.startsWith('New')))
  const picked = md.sel.verts.length > 0
  const ids = useMemo(() => bodyIds(mesh), [mesh])
  // the shape shows first and its check catches up
  const checked = useDeferredValue(full)
  const issues = useMemo(() => checkMesh(checked, { ...DEFAULT_CHECK, sheet, waste }), [checked, sheet, waste])
  const jigs = md.jigs
  const noJig = edgesWithoutJig(full, jigs).length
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
      {untouched && <p className="hint">Make the shape here, then design its glass in Draw. Every face is one flat piece of glass.</p>}
      <Section id="model-sel" title={md.edit && picked ? 'Selection' : 'Size'}>
        {md.edit && picked ? <SelectionInfo mesh={mesh} sheet={sheet} waste={waste} /> : mesh.faces.length ? <SizeInfo mesh={full} /> : <p className="hint">Nothing here yet. Draw on the floor, or add a shape.</p>}
      </Section>
      {ids.length > 1 && (
        <Section id="model-parts" title="Parts" note={String(ids.length)}>
          <Parts mesh={mesh} ids={ids} />
        </Section>
      )}
      <Section id="model-add" title="Ready-made shapes" defaultOpen={false} openWhen={untouched && !!mesh.faces.length}>
        <AddShapes start={untouched} />
      </Section>
      <Section id="model-live" title="Live mirror and repeats" defaultOpen={false} openWhen={!!mods?.length} badge={mods?.some((x) => x.on) ? <span className="tab-badge">{mods.filter((x) => x.on).length}</span> : undefined}>
        <LiveChanges mods={mods ?? []} />
      </Section>
      {!!mesh.hardware?.length && (
        <Section id="model-hardware" title="Hardware" note={String(hardwareList(mesh).reduce((n, x) => n + x.count, 0))}>
          <ul className="hardware-list">
            {mesh.hardware.map((h) => {
              const n = spotsOf(mesh, h)?.length ?? 0
              return (
                <li key={h.id} className={md.hw === h.id ? 'on' : ''}>
                  <button className="link" onClick={() => (md.set({ edit: true }), pickHardware(h.id))}>
                    {h.kind === 'door' ? hardwareName(h) : n > 1 ? `${n} ${HARDWARE[h.kind].many.toLowerCase()}` : HARDWARE[h.kind].name}
                  </button>
                  <span className={n ? 'muted small' : 'warn-text small'}>{n ? hardwareDetail(h) : 'the glass it was on is gone'}</span>
                  {h.kind === 'door' && n > 0 && (
                    <button className="link" onClick={() => swingDoor(h.id)}>
                      {(md.ajar[h.id] ?? 0) > 50 ? 'Close' : 'Open'}
                    </button>
                  )}
                  <button className="link" aria-label={`Remove ${HARDWARE[h.kind].name.toLowerCase()}`} onClick={() => (pickHardware(h.id), remove())}>
                    ✕
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="hint">The assembly sheet in Print lists what to buy.</p>
        </Section>
      )}
      <Section id="model-check" title="Glass check" openWhen={issues.some((i) => i.severity === 'error')} note={issues.some((i) => i.severity === 'error') ? undefined : issues.length ? `${issues.length} to consider` : 'all good'} badge={issues.filter((i) => i.severity === 'error').length ? <span className="tab-badge todo">{issues.filter((i) => i.severity === 'error').length}</span> : undefined}>
        <GlassCheck mesh={full} issues={issues} sheet={sheet} />
      </Section>
      <Section id="model-jigs" title="Jigs" defaultOpen={false} note={noJig ? undefined : jigs.list.length ? 'all covered' : 'list yours'} badge={noJig ? <span className="tab-badge todo">{noJig}</span> : undefined}>
        <JigList mesh={mesh} full={full} />
      </Section>
      <Section id="model-pattern" title="Pattern" defaultOpen={false}>
        <p className="small">
          {full.faces.length} faces · {(mesh.seams ?? []).length} marked seam{(mesh.seams ?? []).length === 1 ? '' : 's'}
          {parts !== null && <> · the flat pattern is in {parts} part{parts === 1 ? '' : 's'}</>}
        </p>
        <p className="hint">The flat pattern is unfolded for you, folding along the longest edges. Mark seams (pick edges, then Ctrl E) where you want it cut apart.</p>
      </Section>
      <Section id="model-file" title="Import and export" defaultOpen={false}>
        <FileTools mesh={mesh} />
      </Section>
      <NextStep mode="model" />
    </div>
  )
}

function AddShapes({ start }: { start: boolean }) {
  const [surface, setSurface] = useState(false)
  const [swap, setSwap] = useState(start)
  // Add › Surface from a curve… (in the menus) opens the form here
  useEffect(() => {
    const on = () => setSurface(true)
    window.addEventListener('gs-open-surface', on)
    return () => window.removeEventListener('gs-open-surface', on)
  }, [])
  const put = (m: Mesh, label: string) => {
    addShape(m, label, swap ? 'replace' : 'add')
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
        <input type="checkbox" checked={swap} onChange={(e) => setSwap(e.target.checked)} /> Start again from it (instead of adding it)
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
      <input type="number" step={step} min={min} max={max} value={(s as Record<string, unknown>)[key] as number} onChange={(e) => setS({ ...s, [key]: Math.max(min, Math.min(max, +e.target.value || 0)) } as SurfaceSpec)} />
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

/** The separate solids: pick, name, hide, join. */
function Parts({ mesh, ids }: { mesh: Mesh; ids: string[] }) {
  const body = useModel((s) => s.body)
  const hidden = useModel((s) => s.hidden)
  const facesOf = (id: string) => mesh.faces.filter((f) => bodyId(f) === id).map((f) => f.id)
  return (
    <>
      <ul className="part-list">
        {ids.map((id) => {
          const name = bodyName(mesh, id)
          const fs = facesOf(id)
          const off = fs.every((f) => hidden.includes(f))
          return (
            <li key={id} className={body === id ? 'active' : ''}>
              <input key={name} defaultValue={name} aria-label="Name of the part" onFocus={() => selectBody(id)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => {
                const v = e.target.value.trim()
                if (v && v !== name && make({ kind: 'rename', body: id, name: v })) useModel.getState().set({ session: null })
              }} />
              <span className="muted small">{fs.length} faces</span>
              <button className="link" onClick={() => useModel.getState().set({ hidden: off ? hidden.filter((h) => !fs.includes(h)) : [...new Set([...hidden, ...fs])] })}>
                {off ? 'Show' : 'Hide'}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="op-buttons">
        {(['join', 'cut-away', 'overlap'] as const).map((id) => (
          <button key={id} title={opById(id).hint} onClick={opById(id).run}>
            {opById(id).label}
          </button>
        ))}
      </div>
      <p className="hint">Pick the part to keep first. With more than two, use Join on the toolbar and click both.</p>
    </>
  )
}

export function AdjustLast({ bare }: { bare?: boolean } = {}) {
  const op = useModel((s) => s.lastOp)!
  const [vals, setVals] = useState(op.params)
  const key = useRef(op)
  if (key.current !== op) {
    key.current = op
    setVals(op.params)
  }
  const changed = () => op.fields.some((f) => vals[f.key] !== op.params[f.key])
  return (
    <div className={`adjust-last ${bare ? 'bare' : ''}`} role="group" aria-label="Adjust last operation">
      {!bare && <h4>Adjust: {op.label}</h4>}
      {op.fields.map((f) => (
        <label key={f.key} className="field">
          <span>
            {f.label}
            {f.unit ? ` (${f.unit === 'in' ? '"' : f.unit})` : ''}
          </span>
          <input
            type="number"
            step={f.step}
            min={f.min}
            max={f.max}
            value={r3(vals[f.key] ?? 0)}
            onChange={(e) => setVals({ ...vals, [f.key]: +e.target.value })}
            onBlur={() => changed() && adjustLast(vals)}
            onKeyDown={(e) => e.key === 'Enter' && changed() && adjustLast(vals)}
          />
        </label>
      ))}
      <p className="hint">Change a number and press Enter: the step is redone with it.</p>
    </div>
  )
}

function SizeInfo({ mesh }: { mesh: Mesh }) {
  const b = meshBounds(mesh)
  const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const [lock, setLock] = useState(false)
  const scaleTo = (axis: number, v: number) => {
    if (!(v > 0) || size[axis] <= 0) return
    const k = v / size[axis]
    runOp('Resize', (m) => resizeMesh(m, b, [0, 1, 2].map((i) => (lock || i === axis ? k : 1)) as V3), undefined, 'stretch')
  }
  return (
    <>
      <div className="xyz">
        {['Width', 'Height', 'Depth'].map((l, i) => (
          <label key={l} className="field">
            <span>{l}</span>
            <InchInput value={size[i]} onChange={(v) => scaleTo(i, v)} />
          </label>
        ))}
      </div>
      <label className="chk-row">
        <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /> Keep proportions
      </label>
    </>
  )
}

function SelectionInfo({ mesh, sheet, waste }: { mesh: Mesh; sheet: [number, number]; waste: number }) {
  const md = useModel()
  const s = md.sel
  const sm = md.selectMode
  const verts = sm === 'face' ? [...new Set(mesh.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))] : sm === 'edge' ? [...new Set(s.edges.flatMap(edgeEnds))] : s.verts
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
            <input type="number" step={0.0625} value={r3(mid[i])} onChange={(e) => moveTo(i, +e.target.value)} />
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
      {sm === 'edge' && s.edges.length > 0 && <EdgeAngles mesh={mesh} keys={s.edges} />}
      {face && (() => {
        const ps = faceVerts(mesh, face)
        const [L, S] = faceBox(ps)
        const fits = L <= sheet[0] - waste + 1e-6 && S <= sheet[1] - waste + 1e-6
        const fl = flatness(ps)
        return (
          <div className="face-info">
            <div className="face-info-head">
              <strong>{faceLabel(face)}</strong>
              <button className="link" onClick={() => viewKey('Period')}>
                Face on
              </button>
            </div>
            <ul>
              <li>{ps.length} corners · {fmtIn(faceArea(mesh, face), 8)}² … about {fmtIn(L, 8)} × {fmtIn(S, 8)}</li>
              <li className={fits ? '' : 'warn-text'}>{fits ? `Fits a ${sheet[0]}×${sheet[1]}" sheet` : `Too big to cut from your ${sheet[0]}×${sheet[1]}" sheets: cut it smaller, or use a bigger sheet`}</li>
              <li className={fl > 1 / 32 ? 'warn-text' : ''}>{fl > 1 / 32 ? `Not flat: ${fmtIn(fl, 32)} off` : 'Flat'}</li>
            </ul>
          </div>
        )
      })()}
    </>
  )
}

function GlassCheck({ mesh, issues, sheet }: { mesh: Mesh; issues: ReturnType<typeof checkMesh>; sheet: [number, number] }) {
  const md = useModel()
  const select = (i: (typeof issues)[number]) => {
    if (i.faces) md.set({ edit: true, selectMode: 'face', sel: selFrom(mesh, 'face', { faces: i.faces }) })
    else if (i.edges) md.set({ edit: true, selectMode: 'edge', sel: selFrom(mesh, 'edge', { edges: i.edges }) })
  }
  /** the two parts a problem is between, if it is between parts */
  const pair = (faces?: string[]): [string, string] | null => {
    const ids = [...new Set(mesh.faces.filter((f) => faces?.includes(f.id)).map(bodyId))]
    return ids.length > 1 ? [ids[0], ids[1]] : null
  }
  if (!issues.length)
    return (
      <p className="ok-text small">
        Every face is flat glass that fits a {sheet[0]}×{sheet[1]}" sheet, and every joint can be soldered.
      </p>
    )
  return (
    <ul className="issue-list">
      {issues.map((i, k) => {
        const fix = FIXES[i.kind]
        return (
          <li key={k} className={i.severity}>
            <span>{i.text}</span>
            {(i.faces || i.edges) && (
              <button className="link" onClick={() => select(i)}>
                Show
              </button>
            )}
            {(i.kind === 'crossing' || i.kind === 'doubled') && pair(i.faces) && (
              <button className="link" title="Make them one shape" onClick={() => combineParts('join', ...pair(i.faces)!)}>
                Join them
              </button>
            )}
            {fix && (
              <button className="link" title={opById(fix[0]).hint} onClick={() => {
                select(i)
                opById(fix[0]).run()
              }}>
                {fix[1]}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
/** The one command that puts each kind of problem right. */
const FIXES: Record<string, [string, string]> = { bent: ['tri-bent', 'Split into triangles'], flipped: ['recalc', 'Turn them round'], big: ['subdivide', 'Cut smaller'], 'tiny-edge': ['merge-dist', 'Merge corners'] }

function FileTools({ mesh }: { mesh: Mesh }) {
  const input = useRef<HTMLInputElement>(null)
  const [units, setUnits] = useState<'in' | 'mm' | 'cm' | 'fit'>('in')
  const name = useStore((s) => s.project.name)
  const download = (data: BlobPart, file: string, type: string) => {
    const url = URL.createObjectURL(new Blob([data], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = file
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const onFile = async (f: File) => {
    try {
      const raw = /\.stl$/i.test(f.name) ? parseSTL(await f.arrayBuffer()) : parseOBJ(await f.text())
      const m = prepareImport(raw, units === 'fit' ? { unitsToInches: 1, fitTo: 8 } : { unitsToInches: units === 'mm' ? 1 / 25.4 : units === 'cm' ? 1 / 2.54 : 1 })
      if (m.faces.length > 2000) throw new Error(`That model has ${m.faces.length} faces after merging flat areas: too many pieces of glass. Simplify it first.`)
      commitMesh(m, `Import ${f.name}`, [], undefined, true)
      useModel.getState().set({ sel: noSel(), lastOp: null })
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

const LIVE_HINT: Record<Modifier['kind'], string> = {
  mirror: 'Edit one side; the other side copies it. Corners on the middle line stay on it.',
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
              <input type="number" min={2} max={64} value={x.count} onChange={(e) => Number(e.target.value) >= 2 && set(i, { count: Math.min(64, Math.round(Number(e.target.value))) }, 'Repeat round copies')} style={{ width: 60 }} />
            </div>
          )}
          {x.kind === 'linear' && (
            <div className="row">
              <span className="small">Copies</span>
              <input type="number" min={2} max={40} value={x.count} onChange={(e) => Number(e.target.value) >= 2 && set(i, { count: Math.min(40, Math.round(Number(e.target.value))) }, 'Repeat copies')} style={{ width: 60 }} />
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

/** What angle the glass meets at along the edges picked: what to set a jig to. */
function EdgeAngles({ mesh, keys }: { mesh: Mesh; keys: string[] }) {
  const jigs = useModel((s) => s.jigs)
  const counts = new Map<number, number>()
  for (const k of keys) {
    const a = edgeAngle(mesh, k)
    if (a !== null) counts.set(a, (counts.get(a) ?? 0) + 1)
  }
  if (!counts.size) return <p className="small">No jig needed: {keys.length === 1 ? 'only one piece of glass has this edge' : 'no two pieces of glass meet at these edges'}.</p>
  if (counts.size === 1 && jigAngle([...counts.keys()][0]) > 179.5) return <p className="small">No jig needed: these pieces lie flat against each other.</p>
  const door = doorsOf(mesh).some((d) => keys.length === 1 && edges(mesh).get(keys[0])?.faces.some((i) => mesh.faces[i].id === d.face))
  return (
    <>
      {keys.length === 1 && <JointDrawing mesh={mesh} edge={keys[0]} />}
      <ul className="edge-angles">
        {[...counts].sort((a, b) => b[1] - a[1]).map(([a, n]) => {
          const ok = hasJig(jigs, a)
          return (
            <li key={a}>
              <span>
                {jigAngle(a) > 179.5 ? 'Flat, no jig needed' : 'Set the jig to'}
                {keys.length > 1 && ` (${n} edge${n === 1 ? '' : 's'})`}
              </span>
              <strong>{jigAngle(a)}°</strong>
              {jigAngle(a) <= 179.5 && !door && ok !== null && <em className={ok ? 'have' : 'none'}>{ok ? 'You have it' : 'No jig'}</em>}
            </li>
          )
        })}
      </ul>
      {door && <p className="hint">This edge is round a door or lid, so it isn’t soldered.</p>}
      {[...counts.keys()].some((x) => x > 180) && <p className="hint">{keys.length === 1 ? 'This corner turns' : 'Some of these corners turn'} inwards, so the angle is the one outside the object, where the jig goes.</p>}
      {!jigs.list.length && <p className="hint">List the jigs you own under Jigs, below, and edges you have none for are marked.</p>}
    </>
  )
}

/** The joint seen straight along its edge: the two pieces of glass, and the angle between them. */
function JointDrawing({ mesh, edge }: { mesh: Mesh; edge: string }) {
  const c = edgeCorner(mesh, edge)
  if (!c) return null
  const a = jigAngle(c.angle), inward = c.angle > 180
  const half = (a * Math.PI) / 360
  // opening downwards, as if standing on the bench
  const O = { x: 120, y: a > 120 ? 46 : 26 }
  const at = (side: number, r: number) => ({ x: O.x + side * Math.sin(half) * r, y: O.y + Math.cos(half) * r })
  const L = 84, R = 40
  const [p, q] = [at(-1, R), at(1, R)]
  const H = Math.max(O.y + Math.cos(half) * L, O.y + R + 28) + 24
  return (
    <figure className="joint-drawing">
      <svg viewBox={`0 0 240 ${H}`} role="img" aria-label={`Seen along the edge, the two pieces of glass meet at ${a} degrees`}>
        <path d={`M${O.x} ${O.y}L${p.x} ${p.y}A${R} ${R} 0 0 0 ${q.x} ${q.y}Z`} className="wedge" />
        <path d={`M${p.x} ${p.y}A${R} ${R} 0 0 0 ${q.x} ${q.y}`} className="arc" />
        {[-1, 1].map((side, i) => {
          const e = at(side, L)
          return (
            <g key={side}>
              <line x1={O.x} y1={O.y} x2={e.x} y2={e.y} stroke={PIECE_COL[i]} strokeWidth={7} strokeLinecap="round" />
              <text x={Math.max(4, Math.min(236, e.x))} y={e.y + 18} fill={PIECE_COL[i]} textAnchor={e.x < 60 ? 'start' : e.x > 180 ? 'end' : side < 0 ? 'end' : 'start'}>
                {faceLabel(mesh.faces[c.faces[i]])}
              </text>
            </g>
          )
        })}
        <circle cx={O.x} cy={O.y} r={5} className="lead" />
        <text x={O.x} y={O.y + R + 20} textAnchor="middle" className="deg">
          {a}°
        </text>
      </svg>
      <figcaption>Looking straight along the edge. The arc is {inward ? 'outside' : 'inside'} the object.</figcaption>
    </figure>
  )
}

/** The jigs you own, and the edges you have none for. */
function JigList({ mesh, full }: { mesh: Mesh; full: Mesh }) {
  const jigs = useModel((s) => s.jigs)
  const mark = useModel((s) => s.markJigs)
  const [text, setText] = useState(() => jigsText(jigs.list))
  const [bad, setBad] = useState(false)
  const save = () => {
    const list = readJigs(text)
    setBad(!list)
    if (!list) return
    setText(jigsText(list))
    if (jigsText(list) !== jigsText(jigs.list)) setJigs({ ...jigs, list })
  }
  const counts = new Map<number, number>()
  for (const x of edgesWithoutJig(full, jigs)) counts.set(x.angle, (counts.get(x.angle) ?? 0) + 1)
  const pick = (angle: number) => {
    const ks = edgesWithoutJig(mesh, jigs).filter((x) => x.angle === angle).map((x) => x.edge)
    useModel.getState().set({ edit: true, tool: 'select', selectMode: 'edge', sel: selFrom(mesh, 'edge', { edges: ks }) })
  }
  return (
    <>
      <label className="field jig-field">
        <span>Angles you have</span>
        <input type="text" inputMode="text" value={text} placeholder="90, 135, 60-120" aria-invalid={bad} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
      </label>
      {bad ? <p className="warn-text">Type angles under 180, with commas between: 90, 135. For a jig that adjusts, type its range: 60-120.</p> : <p className="hint">Put commas between them. For a jig that adjusts, type its range, such as 60-120. Kept for all your projects.</p>}
      <label className="field">
        <span>Close enough within</span>
        <select value={jigs.slack} onChange={(e) => setJigs({ ...jigs, slack: +e.target.value })}>
          {[0, 0.5, 1, 2, 3, 5].map((d) => (
            <option key={d} value={d}>
              {d === 0 ? 'exact' : `${d}°`}
            </option>
          ))}
        </select>
      </label>
      {!!jigs.list.length && (counts.size ? (
        <>
          <p className="small">No jig for:</p>
          <ul className="edge-angles">
            {[...counts].sort((a, b) => b[1] - a[1]).map(([a, n]) => (
              <li key={a}>
                <strong>{a}°</strong>
                <span>
                  {n} edge{n === 1 ? '' : 's'}
                </span>
                <button className="link" onClick={() => pick(a)} aria-label={`Show the edges at ${a}°`}>
                  Show
                </button>
              </li>
            ))}
          </ul>
          <label className="chk-row">
            <input type="checkbox" checked={mark} onChange={(e) => useModel.getState().set({ markJigs: e.target.checked })} /> Mark them in pink on the model
          </label>
        </>
      ) : (
        <p className="small ok-text">You have a jig for every edge.</p>
      ))}
    </>
  )
}
