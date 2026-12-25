import { useRef, useState } from 'react'
import { PROFILE_LABELS, profileTiers, regularFootprint, type ProfileKind } from '../geometry/object3d'
import type { ObjectParams, ObjectTier, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { InchInput } from './InchInput'

const SNAP = 1 / 8
const snap = (v: number) => Math.round(v / SNAP) * SNAP

/**
 * Editing a custom 3D shape: its footprint (seen from above), and the tiers its
 * sides rise through, by hand or from a lampshade profile.
 */
export function CustomObjectEditor({ p, onChange }: { p: ObjectParams; onChange: (patch: Partial<ObjectParams>) => void }) {
  const [tab, setTab] = useState<'footprint' | 'sides'>('footprint')
  return (
    <div className="custom-object">
      <div className="seg">
        <button className={tab === 'footprint' ? 'active' : ''} onClick={() => setTab('footprint')}>
          1. Footprint
        </button>
        <button className={tab === 'sides' ? 'active' : ''} onClick={() => setTab('sides')}>
          2. Sides & profile
        </button>
      </div>
      {tab === 'footprint' ? <FootprintEditor footprint={p.footprint ?? []} onChange={(footprint) => onChange({ footprint, sides: footprint.length })} /> : <SidesEditor p={p} onChange={onChange} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// footprint

function FootprintEditor({ footprint, onChange }: { footprint: Pt[]; onChange: (f: Pt[]) => void }) {
  const SIZE = 260
  const svg = useRef<SVGSVGElement>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [n, setN] = useState(Math.max(3, footprint.length))
  const [side, setSide] = useState(3)
  const [rw, setRw] = useState(6)
  const [rd, setRd] = useState(4)
  // the view: fixed while dragging so the shape doesn't slide under the pointer
  const fitView = (f: Pt[]) => {
    const xs = f.map((q) => q.x)
    const ys = f.map((q) => q.y)
    const w = Math.max(2, Math.max(...xs) - Math.min(...xs))
    const h = Math.max(2, Math.max(...ys) - Math.min(...ys))
    const span = Math.max(w, h) * 1.35
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2 - span / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 - span / 2, span }
  }
  const [view, setView] = useState(() => fitView(footprint.length ? footprint : [{ x: 0, y: 0 }, { x: 4, y: 4 }]))
  const drag = useRef<number | null>(null)
  const k = SIZE / view.span
  const toPx = (q: Pt) => ({ x: (q.x - view.x) * k, y: (q.y - view.y) * k })
  const fromEvent = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: snap(view.x + ((e.clientX - r.left) / r.width) * view.span), y: snap(view.y + ((e.clientY - r.top) / r.height) * view.span) }
  }
  const replace = (f: Pt[]) => {
    onChange(f)
    setView(fitView(f))
    setSel(null)
  }
  const move = (i: number, q: Pt) => onChange(footprint.map((x, j) => (j === i ? q : x)))
  const insertAfter = (i: number) => {
    const a = footprint[i]
    const b = footprint[(i + 1) % footprint.length]
    const f = [...footprint.slice(0, i + 1), { x: snap((a.x + b.x) / 2), y: snap((a.y + b.y) / 2) }, ...footprint.slice(i + 1)]
    onChange(f)
    setSel(i + 1)
  }
  const remove = (i: number) => {
    if (footprint.length <= 3) return
    onChange(footprint.filter((_, j) => j !== i))
    setSel(null)
  }
  const grid: number[] = []
  for (let g = Math.ceil(view.x); g <= view.x + view.span; g++) grid.push(g)
  const gridY: number[] = []
  for (let g = Math.ceil(view.y); g <= view.y + view.span; g++) gridY.push(g)
  const pts = footprint.map(toPx)
  return (
    <div className="footprint-editor">
      <p className="hint">The shape seen from above. Drag corners (they snap to 1/8"), click a + to add a corner, select a corner and press Delete to remove it. The bottom edge is the front.</p>
      <svg
        ref={svg}
        className="footprint-svg"
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        onPointerMove={(e) => drag.current !== null && move(drag.current, fromEvent(e))}
        onPointerUp={() => {
          drag.current = null
          setView(fitView(footprint))
        }}
        onKeyDown={(e) => {
          if (sel === null) return
          const step = e.shiftKey ? 1 : SNAP
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
          if (d) {
            e.preventDefault()
            move(sel, { x: snap(footprint[sel].x + d[0]), y: snap(footprint[sel].y + d[1]) })
          } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault()
            remove(sel)
          }
        }}
        role="application"
        aria-label="Footprint editor"
      >
        {grid.map((g) => (
          <line key={'x' + g} x1={(g - view.x) * k} x2={(g - view.x) * k} y1={0} y2={SIZE} className="fp-grid" />
        ))}
        {gridY.map((g) => (
          <line key={'y' + g} y1={(g - view.y) * k} y2={(g - view.y) * k} x1={0} x2={SIZE} className="fp-grid" />
        ))}
        <polygon points={pts.map((q) => `${q.x},${q.y}`).join(' ')} className="fp-shape" />
        {footprint.map((a, i) => {
          const b = footprint[(i + 1) % footprint.length]
          const pa = pts[i]
          const pb = pts[(i + 1) % pts.length]
          const m = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }
          const len = Math.hypot(b.x - a.x, b.y - a.y)
          // label just outside the edge
          const nx = (pb.y - pa.y) / (Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1)
          const ny = -(pb.x - pa.x) / (Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1)
          return (
            <g key={'e' + i}>
              <text x={m.x + nx * 13} y={m.y + ny * 13 + 4} className="fp-len" textAnchor="middle">
                {fmtIn(len)}
              </text>
              <g className="fp-add" onClick={() => insertAfter(i)} role="button" aria-label={`Add a corner on side ${i + 1}`}>
                <circle cx={m.x} cy={m.y} r={7} />
                <path d={`M${m.x - 3.5} ${m.y}h7M${m.x} ${m.y - 3.5}v7`} />
              </g>
            </g>
          )
        })}
        {pts.map((q, i) => (
          <circle
            key={'v' + i}
            cx={q.x}
            cy={q.y}
            r={7}
            tabIndex={0}
            className={`fp-corner ${sel === i ? 'sel' : ''}`}
            aria-label={`Corner ${i + 1}`}
            onFocus={() => setSel(i)}
            onPointerDown={(e) => {
              e.preventDefault()
              setSel(i)
              drag.current = i
              ;(e.target as Element).setPointerCapture?.(e.pointerId)
              ;(e.target as SVGElement).focus()
            }}
            onDoubleClick={() => remove(i)}
          />
        ))}
      </svg>
      <div className="row small">
        <button disabled={sel === null || footprint.length <= 3} onClick={() => sel !== null && remove(sel)}>
          Remove corner
        </button>
        <span className="hint">{footprint.length} sides</span>
      </div>
      <div className="fp-starts">
        <span>Start from:</span>
        <div className="row small">
          <input type="number" min={3} max={48} value={n} aria-label="Number of sides" onChange={(e) => setN(Math.max(3, Math.min(48, Math.round(+e.target.value) || 3)))} />
          <span>sides of</span>
          <InchInput value={side} min={0.25} max={40} onChange={setSide} />
          <button onClick={() => replace(regularFootprint(n, side))}>Regular</button>
        </div>
        <div className="row small">
          <InchInput value={rw} min={0.5} max={60} onChange={setRw} />
          <span>×</span>
          <InchInput value={rd} min={0.5} max={60} onChange={setRd} />
          <button onClick={() => replace([{ x: 0, y: 0 }, { x: rw, y: 0 }, { x: rw, y: rd }, { x: 0, y: rd }])}>Rectangle</button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// sides: tiers, profile, roof, top and bottom

function SidesEditor({ p, onChange }: { p: ObjectParams; onChange: (patch: Partial<ObjectParams>) => void }) {
  const tiers = p.tiers ?? []
  const n = (p.footprint ?? []).length || 6
  const [kind, setKind] = useState<ProfileKind>('bell')
  const [rows, setRows] = useState(Math.max(1, tiers.length || 4))
  const [height, setHeight] = useState(tiers.length ? tiers[tiers.length - 1].height : 6)
  const [top, setTop] = useState(0.4)
  const [diamond, setDiamond] = useState(false)
  const setTier = (i: number, patch: Partial<ObjectTier>) => onChange({ tiers: tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  const addTier = () => {
    const last = tiers[tiers.length - 1]
    onChange({ tiers: [...tiers, { height: (last?.height ?? 0) + 2, scale: last?.scale ?? 1 }] })
  }
  const half = Math.round((180 / n) * 1e4) / 1e4
  return (
    <div className="sides-editor">
      <h4>Lampshade profile</h4>
      <p className="hint">Make the rows from a profile, then adjust any row below.</p>
      <div className="row">
        <label>Profile</label>
        <select value={kind} onChange={(e) => setKind(e.target.value as ProfileKind)}>
          {(Object.keys(PROFILE_LABELS) as ProfileKind[]).map((k) => (
            <option key={k} value={k}>
              {PROFILE_LABELS[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="row">
        <label>Rows</label>
        <input type="number" min={1} max={24} value={rows} onChange={(e) => setRows(Math.max(1, Math.min(24, Math.round(+e.target.value) || 1)))} />
      </div>
      <div className="row">
        <label>Height</label>
        <InchInput value={height} min={0.5} max={60} onChange={setHeight} />
      </div>
      {kind !== 'drum' && (
        <div className="row">
          <label title="Width at the top compared with the bottom">Top width</label>
          <input type="number" min={5} max={400} step={5} value={Math.round(top * 100)} onChange={(e) => setTop(Math.max(0.05, (+e.target.value || 5) / 100))} />
          <span className="unit">%</span>
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={diamond} onChange={(e) => setDiamond(e.target.checked)} /> Diamond pattern (turn every other row by half a panel)
      </label>
      <button onClick={() => onChange({ tiers: profileTiers(kind, { rows, height, topScale: top, diamond, sides: n }), roofHeight: 0 })}>Make rows</button>

      <h4 className="gap-top">Rows</h4>
      <ProfilePreview p={p} />
      <table className="tiers">
        <thead>
          <tr>
            <th>Row</th>
            <th>Up to</th>
            <th title="Width compared with the footprint">Width %</th>
            <th title="Turn this ring by degrees; a turn against the row below splits its panels into triangles">Turn °</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tiers.map((t, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td>
                <InchInput value={t.height} min={0.1} max={120} onChange={(h) => setTier(i, { height: h })} />
              </td>
              <td>
                <input type="number" min={5} max={2000} step={5} value={Math.round(t.scale * 1000) / 10} onChange={(e) => setTier(i, { scale: Math.max(0.05, (+e.target.value || 5) / 100) })} />
              </td>
              <td>
                <input type="number" min={-180} max={180} step={half} value={t.twist ?? 0} onChange={(e) => setTier(i, { twist: +e.target.value || 0 })} />
              </td>
              <td>
                <button className="link" aria-label={`Remove row ${i + 1}`} onClick={() => onChange({ tiers: tiers.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={addTier}>Add row</button>

      <h4 className="gap-top">Top & bottom</h4>
      <div className="row">
        <label title="A point above the top row (0 for none)">Roof height</label>
        <InchInput value={p.roofHeight} min={0} max={60} onChange={(v) => onChange({ roofHeight: v })} />
      </div>
      <label className="check">
        <input type="checkbox" checked={p.bottom} onChange={(e) => onChange({ bottom: e.target.checked })} /> Bottom
      </label>
      <label className="check">
        <input type="checkbox" checked={p.top && !(p.roofHeight > 0)} disabled={p.roofHeight > 0} onChange={(e) => onChange({ top: e.target.checked })} /> Top {p.roofHeight > 0 && <span className="hint">(the roof closes it)</span>}
      </label>
      <p className="hint">Leave the top and bottom off for a lampshade; the openings show in the 3D view.</p>
    </div>
  )
}

/** The side view of the rows: width at each height. */
function ProfilePreview({ p }: { p: ObjectParams }) {
  const f = p.footprint ?? []
  if (!f.length) return null
  const xs = f.map((q) => q.x)
  const halfW = (Math.max(...xs) - Math.min(...xs)) / 2
  const rings = [{ h: 0, s: 1 }, ...(p.tiers ?? []).map((t) => ({ h: t.height, s: t.scale }))]
  const maxH = Math.max(...rings.map((r) => r.h)) + (p.roofHeight || 0)
  const maxW = Math.max(...rings.map((r) => r.s * halfW))
  const W = 200
  const H = 120
  const k = Math.min((W / 2 - 6) / (maxW || 1), (H - 8) / (maxH || 1))
  const pt = (x: number, h: number) => `${W / 2 + x * k},${H - 4 - h * k}`
  const right = rings.map((r) => pt(r.s * halfW, r.h))
  const left = rings.map((r) => pt(-r.s * halfW, r.h)).reverse()
  const roof = p.roofHeight > 0 ? [pt(0, rings[rings.length - 1].h + p.roofHeight)] : []
  return (
    <svg className="profile-preview" width={W} height={H} aria-label="Side view of the rows">
      <polygon points={[...right, ...roof, ...left].join(' ')} />
      {rings.map((r, i) => (
        <line key={i} x1={W / 2 - r.s * halfW * k} x2={W / 2 + r.s * halfW * k} y1={H - 4 - r.h * k} y2={H - 4 - r.h * k} />
      ))}
    </svg>
  )
}
