/**
 * The card by the pointer: what a step does, its sizes, how many pieces of
 * glass it makes, and any problem it brings. The same card changes a step that
 * is already on the timeline.
 */
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { featureName, fieldsOf, setField, type Field } from '../../features/describe'
import type { Feature } from '../../features/types'
import { checkMesh } from '../../mesh/mesh'
import type { Mesh } from '../../model/types'
import { fmtIn } from '../../model/units'
import { currentMesh, useModel } from '../../store/model'
import { change, closeCard, readField } from '../../store/session'
import { useStore } from '../../store/store'
import { pickHardware, remove, repeat, swingDoor, wholeSize } from './formOps'
import { TONE } from './formTool'

const problems = (m: Mesh) => checkMesh({ ...m, faces: m.faces.filter((f) => !f.open) }).filter((i) => i.severity === 'error')
const cache = new WeakMap<Mesh, ReturnType<typeof problems>>()
const problemsOf = (m: Mesh) => {
  let r = cache.get(m)
  if (!r) cache.set(m, (r = problems(m)))
  return r
}
const glass = (m: Mesh) => m.faces.filter((f) => !f.open).length

export function OpCard({ at, w, h }: { at: { x: number; y: number } | null; w: number; h: number }) {
  const s = useModel((x) => x.session)
  const ajar = useModel((x) => x.ajar)
  // checking the glass can take longer than a frame on a big model, so it catches up when the pointer rests
  const later = useDeferredValue(s)
  const now = later && (later.live ? later.out?.mesh : currentMesh())
  const info = useMemo(() => {
    if (!later || !now) return null
    const bad = problemsOf(now)
    const before = later.live ? problemsOf(later.base) : []
    return { pieces: glass(now), more: later.live ? glass(now) - glass(later.base) : 0, bad: bad.length > before.length ? bad[bad.length - 1].text : null }
  }, [later, now])
  if (!s) return null
  const op = s.out?.op
  // beside the pointer while it's being made; then in the corner, clear of the model
  const place = s.live ? { left: Math.max(8, Math.min(w - 236, (at?.x ?? w / 2 - 110) + 22)), top: Math.max(8, Math.min(h - 130, (at?.y ?? 40) + 22)) } : { left: 60, bottom: 12 }
  return (
    <div className={`op-card ${s.live ? 'live' : ''}`} style={{ ...place, borderColor: op ? TONE[op] : undefined }} role="group" aria-label={`${featureName(s.feature, op)} settings`}>
      <div className="op-card-head">
        <b>{featureName(s.feature, op)}</b>
        {s.live && s.note && <span className="op-note">{s.note}</span>}
        {!!s.out?.joins?.length && <span className="op-note">joins {s.out.joins.join(', ')}</span>}
        {!!s.out?.touches?.length && <span className="op-note">touches {s.out.touches.join(', ')}</span>}
        {!s.live && (
          <button className="link" aria-label="Close" onClick={closeCard}>
            ✕
          </button>
        )}
      </div>
      {s.live ? <LiveFields feature={s.feature} typed={s.typed} op={op} /> : <FeatureFields feature={s.feature} onChange={(f) => change(() => f)} />}
      {s.error ? <p className="warn-text small">{s.error}</p> : info && (
        <p className="small muted">
          {info.pieces} piece{info.pieces === 1 ? '' : 's'}
          {info.more ? ` (${info.more > 0 ? '+' : '−'}${Math.abs(info.more)})` : ''}
          {info.bad && <span className="warn-text"> · {info.bad}</span>}
        </p>
      )}
      {!s.live && s.feature.kind === 'hardware' && (
        <div className="op-card-more">
          {s.feature.item.kind === 'door' && <button className="primary" onClick={() => swingDoor(s.feature.key)}>{(ajar[s.feature.key] ?? 0) > 50 ? 'Close it' : 'Open it'}</button>}
          <button onClick={() => (pickHardware(s.feature.key), remove())}>Remove</button>
        </div>
      )}
      {!s.live && ['pull', 'shape', 'bevel'].includes(s.feature.kind) && (
        <div className="op-card-more">
          <button onClick={() => repeat('round')}>Repeat round</button>
          <button onClick={() => repeat('mirror')}>Mirror</button>
          <button onClick={() => repeat('row')}>In a row</button>
        </div>
      )}
    </div>
  )
}

const show = (x: Field) => (x.type === 'in' ? fmtIn(x.value, 16) : x.type === 'deg' ? `${Math.round(x.value * 100) / 100}°` : x.type === 'num' ? String(Math.round(x.value * 1000) / 1000) : x.type === 'choice' ? (x.options.find(([v]) => v === x.value)?.[1] ?? x.value) : x.value ? 'yes' : 'no')

/** The numbers while a step follows the pointer: typed ones are marked. */
function LiveFields({ feature, typed, op }: { feature: Feature; typed: { field: number; text: string } | null; op?: string }) {
  const list = fieldsOf(feature)
  return (
    <dl className="op-live">
      {list.map((x, i) =>
        (x.type === 'check' && !x.value) || x.key === 'connect' ? null : (x.key === 'x' || x.key === 'y' || x.key === 'lift' || x.key === 'turn' || x.key === 'extent') ? null : (
          <div key={x.key} className={typed?.field === i ? 'typing' : ''}>
            <dt>{x.label}</dt>
            <dd>{typed?.field === i ? `${typed.text}▏` : x.key === 'op' && x.type === 'choice' && x.value === 'auto' && op ? { join: 'Join', cut: 'Cut', intersect: 'Intersect', new: 'Separate part' }[op] : show(x)}</dd>
          </div>
        ),
      )}
    </dl>
  )
}

/** A step's settings, each changed at once. */
export function FeatureFields({ feature, onChange }: { feature: Feature; onChange: (f: Feature) => void }) {
  const list = fieldsOf(feature)
  if (!list.length) return <p className="hint">Nothing to set for this step.</p>
  return (
    <div className="op-fields">
      {list.map((x) => (
        <label key={x.key} className="field">
          <span>{x.label}</span>
          {x.type === 'choice' ? (
            <select value={x.value} onChange={(e) => onChange(setField(feature, x.key, e.target.value))}>
              {x.options.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          ) : x.type === 'check' ? (
            <input type="checkbox" checked={x.value} onChange={(e) => onChange(setField(feature, x.key, e.target.checked))} />
          ) : (
            <NumField field={x} onChange={(v) => onChange(setField(feature, x.key, v))} />
          )}
        </label>
      ))}
    </div>
  )
}

function NumField({ field, onChange }: { field: Extract<Field, { type: 'in' | 'deg' | 'num' }>; onChange: (v: number) => void }) {
  const text = field.type === 'in' ? fmtIn(field.value, 16) : String(Math.round(field.value * 1000) / 1000)
  const [v, setV] = useState(text)
  const last = useRef(text)
  useEffect(() => {
    if (last.current !== text) setV(text)
    last.current = text
  }, [text])
  const put = () => {
    if (v === text) return
    const n = readField(field, v.replace(/["”°]/g, ''))
    const ok = n !== null && (field.min === undefined || n >= field.min) && (field.max === undefined || n <= field.max) && !(field.type === 'in' && field.min === undefined && n <= 0)
    if (ok) onChange(n)
    else setV(text)
  }
  return <input value={v} inputMode="decimal" onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onBlur={put} onKeyDown={(e) => {
    if (e.key === 'Enter') put()
    else if (e.key === 'Escape') setV(text)
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      onChange(field.value + (e.key === 'ArrowUp' ? 1 : -1) * (field.type === 'in' ? 1 / 8 : field.type === 'deg' ? 5 : (field.step ?? 1)))
    }
    e.stopPropagation()
  }} />
}

/** Click a length to type a new one, and say which end moves. */
export function LengthPopup({ edge, x, y, onDone }: { edge: string; x: number; y: number; onDone: (len?: number, end?: 'a' | 'b' | 'both') => void }) {
  const m = useStore(() => currentMesh())
  const [a, b] = edge.split('-').map(Number)
  const p = m?.verts[a], q = m?.verts[b]
  const L = p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : 0
  const [v, setV] = useState(fmtIn(L, 16))
  if (!p || !q) return null
  // name the ends by where they are, not by letters
  const k = [0, 1, 2].reduce((best, i) => (Math.abs(p[i] - q[i]) > Math.abs(p[best] - q[best]) + 1e-6 ? i : best), 0)
  const names = [['left', 'right'], ['bottom', 'top'], ['back', 'front']][k]
  const nameA = p[k] < q[k] ? names[0] : names[1], nameB = p[k] < q[k] ? names[1] : names[0]
  const go = (end: 'a' | 'b' | 'both') => {
    const n = readField({ key: '', label: '', type: 'in', value: L }, v.replace(/["”]/g, ''))
    onDone(n ?? undefined, end)
  }
  const first = p[k] < q[k] ? 'b' : 'a'
  return (
    <div className="op-card length-card" style={{ left: x, top: y }} role="dialog" aria-label="Edge length" onKeyDown={(e) => {
      if (e.key === 'Escape') onDone()
      if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') go(first)
      e.stopPropagation()
    }}>
      <label className="field">
        <span>Length</span>
        <input autoFocus value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} />
      </label>
      <span className="small muted">Which end moves?</span>
      <div className="op-card-more">
        <button className={first === 'a' ? 'primary' : ''} onClick={() => go('a')}>{nameA}</button>
        <button className={first === 'b' ? 'primary' : ''} onClick={() => go('b')}>{nameB}</button>
        <button onClick={() => go('both')}>both</button>
      </div>
    </div>
  )
}

/** Type a new width, height or depth for the whole shape. */
export function SizePopup({ axis, x, y, onDone }: { axis: number; x: number; y: number; onDone: (v?: number) => void }) {
  const m = useStore(() => currentMesh())
  const [v, setV] = useState(() => (m ? fmtIn(wholeSize(m)[axis], 16) : ''))
  return (
    <div className="op-card length-card" style={{ left: x, top: y }} role="dialog" aria-label="Size" onKeyDown={(e) => {
      if (e.key === 'Escape') onDone()
      if (e.key === 'Enter') onDone(readField({ key: '', label: '', type: 'in', value: 0 }, v.replace(/["”]/g, '')) ?? undefined)
      e.stopPropagation()
    }}>
      <label className="field">
        <span>{['Width', 'Height', 'Depth'][axis]}</span>
        <input autoFocus value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} />
      </label>
    </div>
  )
}
