/** Reinforcing bars and section breaks on the canvas. They show in every step, and are edited in Seams. */
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { lineToSvgPath } from '../geometry/bezier'
import { panelOf } from '../geometry/outline'
import { shapeToSvgPath } from '../geometry/polygon'
import { straightCut } from '../geometry/sections'
import { BAR_WIDTH } from '../geometry/structure'
import { add, dist, dot, norm, perp, scale, sub } from '../geometry/vec'
import type { Bar, Pt } from '../model/types'
import { useBars, useSections } from '../store/analysis'
import { useStore } from '../store/store'
import { addBar, moveBar, useStructure } from '../store/structure'
import { constrainAngle, snapPoint } from './snap'
import { useView } from './viewContext'

const HINTS = {
  bar: 'Drag from one end of the bar to the other, or click each end · Shift = 15° steps · Esc to stop',
  lines: 'Click the lead lines the break should follow, from edge to edge · Esc to stop',
  h: 'Click or drag to place the break · Esc to stop',
  v: 'Click or drag to place the break · Esc to stop',
}

export function StructureHint() {
  const tool = useStructure((s) => s.tool)
  return tool ? <div className="canvas-hint">{HINTS[tool]}</div> : null
}

type Drag = { id: string; part: 'a' | 'b' | 'all'; from: Pt; bar: Bar }

export function StructureLayer({ panning }: { panning: boolean }) {
  const project = useStore((s) => s.project)
  const mode = useStore((s) => s.mode)
  const { sections, cuts } = useSections()
  const bars = useBars()
  const { tool, picked, path, at, bar: selected, section: looking } = useStructure()
  const { px } = useView()
  const root = useRef<SVGGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<{ a: Pt; b: Pt } | null>(null)
  const pressed = useRef<Pt | null>(null)

  if (project.shape?.object) return null
  const W = project.width
  const H = project.height
  const panel = panelOf(W, H, project.shape)
  const editing = mode === 'seams'
  const live = editing && !panning

  const world = (e: RPointerEvent): Pt => {
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(root.current!.getScreenCTM()!.inverse())
    return { x: q.x, y: q.y }
  }
  const snap = (p: Pt, from?: Pt): Pt => {
    const s = snapPoint(p, { lines: project.lines, width: W, height: H, border: panel.lines, radius: 10 * px })
    return from && s.kind === 'none' ? constrainAngle(from, p) : s.p
  }
  /** a plain left press is ours; the rest (panning) goes on to the canvas */
  const mine = (e: RPointerEvent) => {
    if (e.button !== 0 || e.altKey) return false
    e.stopPropagation()
    return true
  }

  // ---- moving bars
  const grab = (e: RPointerEvent, bar: Bar, part: Drag['part']) => {
    if (!mine(e)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    useStructure.setState({ bar: bar.id })
    useStore.getState().checkpoint({ label: 'Moved a bar', kind: 'move' })
    drag.current = { id: bar.id, part, from: world(e), bar }
  }
  const pull = (e: RPointerEvent) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    const p = world(e)
    if (d.part !== 'all') {
      const fixed = d.part === 'a' ? d.bar.b : d.bar.a
      const q = snap(p, e.shiftKey ? fixed : undefined)
      if (dist(q, fixed) >= 0.5) moveBar(d.id, d.part === 'a' ? q : d.bar.a, d.part === 'b' ? q : d.bar.b)
      return
    }
    // a bar slides sideways, so one that runs from edge to edge still does
    const n = perp(norm(sub(d.bar.b, d.bar.a)))
    const off = scale(n, dot(n, sub(p, d.from)))
    const a = add(d.bar.a, off)
    const b = add(d.bar.b, off)
    if ([a, b].every((q) => q.x > -0.01 && q.y > -0.01 && q.x < W + 0.01 && q.y < H + 0.01)) moveBar(d.id, a, b)
  }
  const drop = (e: RPointerEvent) => {
    if (!drag.current) return
    e.stopPropagation()
    drag.current = null
    useStore.getState().commitPending()
  }

  // ---- placing
  const placing = tool === 'bar' || tool === 'h' || tool === 'v'
  const setAt = (p: Pt) => {
    const size = tool === 'h' ? H : W
    useStructure.setState({ at: Math.max(0.5, Math.min(size - 0.5, Math.round((tool === 'h' ? p.y : p.x) * 8) / 8)) })
  }
  const sheet = {
    onPointerDown: (e: RPointerEvent) => {
      if (!mine(e)) return
      e.currentTarget.setPointerCapture(e.pointerId)
      const p = world(e)
      pressed.current = p
      if (tool !== 'bar') setAt(p)
      else if (!draft) {
        const q = snap(p)
        setDraft({ a: q, b: q })
      }
    },
    onPointerMove: (e: RPointerEvent) => {
      const p = world(e)
      if (tool === 'bar' && draft) setDraft({ a: draft.a, b: snap(p, e.shiftKey ? draft.a : undefined) })
      else if (tool !== 'bar' && pressed.current) setAt(p)
    },
    onPointerUp: () => {
      pressed.current = null
      if (tool !== 'bar' || !draft || dist(draft.a, draft.b) < 0.5) return // a click: wait for the other end
      addBar(draft.a, draft.b)
      setDraft(null)
    },
  }
  const preview = editing && (tool === 'h' || tool === 'v') ? straightCut(panel, tool, at) : []
  const shown = sections.length > 1 ? sections.find((s) => s.id === looking) : undefined
  const r = 5 * px

  return (
    <g className={`structure ${live ? 'live' : ''}`} ref={root}>
      {editing && shown && <path className="section-glow" d={shapeToSvgPath(shown.outer, shown.holes)} fillRule="evenodd" />}
      {cuts.length > 0 && <path className="section-cut" d={cuts.map(([a, b]) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join('')} />}
      {bars.map((b) => (
        <g key={b.id} className={`rebar ${editing && b.id === selected ? 'sel' : ''}`}>
          <line x1={b.a.x} y1={b.a.y} x2={b.b.x} y2={b.b.y} strokeWidth={Math.max(BAR_WIDTH, 3 * px)} />
          {live && !tool && <line className="grab" x1={b.a.x} y1={b.a.y} x2={b.b.x} y2={b.b.y} strokeWidth={14 * px} onPointerDown={(e) => grab(e, b, 'all')} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} />}
        </g>
      ))}
      {live &&
        !tool &&
        bars
          .filter((b) => b.id === selected)
          .flatMap((b) => (['a', 'b'] as const).map((end) => <circle key={end} className="rebar-end" cx={b[end].x} cy={b[end].y} r={r * 1.3} onPointerDown={(e) => grab(e, b, end)} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} />))}
      {editing &&
        tool === 'lines' &&
        project.lines.map((l) => (
          <g key={l.id} className={`pick-line ${!path && picked.includes(l.id) ? 'on' : ''}`}>
            <path d={lineToSvgPath(l)} className="shown" />
            {live && (
              <path
                d={lineToSvgPath(l)}
                className="hit"
                strokeWidth={12 * px}
                onPointerDown={(e) => {
                  if (mine(e)) useStructure.setState({ path: null, picked: picked.includes(l.id) ? picked.filter((x) => x !== l.id) : [...picked, l.id] })
                }}
              />
            )}
          </g>
        ))}
      {editing && tool === 'lines' && path && <path className="lead-path" d={path.map(([a, b]) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join('')} />}
      {preview.map(([a, b], i) => (
        <line key={i} className="cut-preview" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      ))}
      {live && placing && <rect className="place-sheet" x={-W * 20} y={-H * 20} width={W * 41} height={H * 41} {...sheet} />}
      {draft && tool === 'bar' && (
        <g className="rebar draft-bar">
          <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} strokeWidth={Math.max(BAR_WIDTH, 3 * px)} />
          <circle cx={draft.a.x} cy={draft.a.y} r={r} />
        </g>
      )}
    </g>
  )
}
