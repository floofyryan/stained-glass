import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isCurve, lineToSvgPath, nearestOnLine, quadControlThrough, quadToCubic } from '../geometry/bezier'
import { pieceAt } from '../geometry/regions'
import { add, dist, sub } from '../geometry/vec'
import type { LeadLine, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { constrainAngle, snapPoint, type SnapResult } from './snap'
import { ViewContext } from './viewContext'

type Draft = { kind: 'line' | 'curve'; p0: Pt; p1?: Pt } | null

type Drag =
  | { type: 'pan'; start: Pt; pan: Pt }
  | { type: 'endpoint'; refs: { id: string; end: 'p0' | 'p1' }[]; origin: Pt; moved: boolean }
  | { type: 'control'; id: string; which: 'c1' | 'c2' }
  | { type: 'line'; id: string; start: Pt; orig: LeadLine; moved: boolean }
  | { type: 'image'; start: Pt; orig: Pt }
  | null

const SNAP_PX = 10
const HIT_PX = 7

export function Canvas({ children, onPieceClick }: { children?: ReactNode; onPieceClick?: (pieceId: string | null, p: Pt, mods: { shift: boolean }) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(40)
  const [pan, setPan] = useState<Pt>({ x: 40, y: 40 })
  const [cursor, setCursor] = useState<Pt | null>(null)
  const [snap, setSnap] = useState<SnapResult | null>(null)
  const [draft, setDraft] = useState<Draft>(null)
  const [spaceDown, setSpaceDown] = useState(false)
  const drag = useRef<Drag>(null)

  const project = useStore((s) => s.project)
  const mode = useStore((s) => s.mode)
  const tool = useStore((s) => s.tool)
  const selection = useStore((s) => s.selection)
  const snapGrid = useStore((s) => s.snapGrid)
  const gridSize = useStore((s) => s.gridSize)
  const focus = useStore((s) => s.focus)
  const { update, checkpoint, set, addLines } = useStore.getState()
  const { pieces } = usePieces()

  const W = project.width
  const H = project.height
  const px = 1 / zoom
  const drawing = mode === 'draw'

  // ---- view fitting -------------------------------------------------------
  const fit = useCallback(() => {
    const pad = 48
    const z = Math.max(2, Math.min((size.w - pad * 2) / W, (size.h - pad * 2) / H))
    setZoom(z)
    setPan({ x: (size.w - W * z) / 2, y: (size.h - H * z) / 2 })
  }, [size.w, size.h, W, H])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // refit when a different project is loaded or the panel is resized
  const fitKey = `${project.id}:${W}:${H}:${size.w > 0 ? 1 : 0}`
  const lastFitKey = useRef('')
  useEffect(() => {
    if (lastFitKey.current !== fitKey && size.w > 50) {
      lastFitKey.current = fitKey
      fit()
    }
  }, [fitKey, fit, size.w])

  useEffect(() => {
    if (!focus) return
    const z = Math.max(zoom, Math.min(size.w, size.h) / 6)
    setZoom(z)
    setPan({ x: size.w / 2 - focus.x * z, y: size.h / 2 - focus.y * z })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  useEffect(() => {
    const onFit = () => fit()
    window.addEventListener('gs-fit', onFit)
    const onZoom = (e: Event) => {
      const f = (e as CustomEvent<number>).detail
      zoomAt({ x: size.w / 2, y: size.h / 2 }, f)
    }
    window.addEventListener('gs-zoom', onZoom)
    return () => {
      window.removeEventListener('gs-fit', onFit)
      window.removeEventListener('gs-zoom', onZoom)
    }
  })

  // ---- coordinate helpers -------------------------------------------------
  const toWorld = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - pan.x) / zoom, y: (e.clientY - r.top - pan.y) / zoom }
  }
  const zoomAt = (screen: Pt, factor: number) => {
    const nz = Math.max(2, Math.min(2000, zoom * factor))
    const wx = (screen.x - pan.x) / zoom
    const wy = (screen.y - pan.y) / zoom
    setZoom(nz)
    setPan({ x: screen.x - wx * nz, y: screen.y - wy * nz })
  }

  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || !e.shiftKey) zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-e.deltaY * 0.0015))
      else setPan((p) => ({ x: p.x - e.deltaY, y: p.y }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        setSpaceDown(true)
        e.preventDefault()
      }
      if (e.key === 'Escape') setDraft(null)
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  useEffect(() => setDraft(null), [tool, mode])

  // ---- snapping -------------------------------------------------------------
  const doSnap = (p: Pt, exclude?: Pt[], shiftFrom?: Pt, excludeLines?: Set<string>): SnapResult => {
    const s = snapPoint(p, {
      lines: project.lines,
      width: W,
      height: H,
      radius: SNAP_PX * px,
      grid: snapGrid ? gridSize : undefined,
      exclude,
      excludeLines,
    })
    if (shiftFrom && (s.kind === 'none' || s.kind === 'grid')) return { p: constrainAngle(shiftFrom, p), kind: 'none' }
    return s
  }

  const hitLine = (p: Pt): LeadLine | null => {
    let best: LeadLine | null = null
    let bestD = HIT_PX * px
    for (const l of project.lines) {
      const d = nearestOnLine(l, p).d
      if (d < bestD) {
        bestD = d
        best = l
      }
    }
    return best
  }

  // ---- pointer handling ----------------------------------------------------
  const onPointerDown = (e: React.PointerEvent) => {
    const p = toWorld(e)
    svgRef.current!.setPointerCapture(e.pointerId)
    if (e.button === 1 || spaceDown || tool === 'pan' || (e.button === 0 && !drawing && e.altKey)) {
      drag.current = { type: 'pan', start: { x: e.clientX, y: e.clientY }, pan }
      return
    }
    if (e.button === 2) {
      setDraft(null)
      return
    }
    if (!drawing) {
      const pc = pieceAt(pieces, p)
      onPieceClick?.(pc?.id ?? null, p, { shift: e.shiftKey })
      return
    }
    if (tool === 'image' && project.trace && !project.trace.locked) {
      checkpoint()
      drag.current = { type: 'image', start: p, orig: { x: project.trace.x, y: project.trace.y } }
      return
    }
    if (tool === 'select') {
      // control handles of selected curves
      for (const id of selection) {
        const l = project.lines.find((x) => x.id === id)
        if (l && isCurve(l))
          for (const which of ['c1', 'c2'] as const)
            if (dist(l[which]!, p) < HIT_PX * px * 1.2) {
              checkpoint()
              drag.current = { type: 'control', id, which }
              return
            }
      }
      // endpoints (moves every coincident end)
      let endHit: Pt | null = null
      let bestD = HIT_PX * px * 1.2
      for (const l of project.lines)
        for (const q of [l.p0, l.p1]) {
          const d = dist(q, p)
          if (d < bestD) {
            bestD = d
            endHit = q
          }
        }
      if (endHit) {
        const refs: { id: string; end: 'p0' | 'p1' }[] = []
        for (const l of project.lines) {
          if (dist(l.p0, endHit) < 1e-6) refs.push({ id: l.id, end: 'p0' })
          if (dist(l.p1, endHit) < 1e-6) refs.push({ id: l.id, end: 'p1' })
        }
        checkpoint()
        drag.current = { type: 'endpoint', refs, origin: endHit, moved: false }
        if (!e.shiftKey) set({ selection: [...new Set(refs.map((r) => r.id))] })
        return
      }
      const l = hitLine(p)
      if (l) {
        if (e.shiftKey) set({ selection: selection.includes(l.id) ? selection.filter((x) => x !== l.id) : [...selection, l.id] })
        else if (!selection.includes(l.id)) set({ selection: [l.id] })
        checkpoint()
        drag.current = { type: 'line', id: l.id, start: p, orig: l, moved: false }
      } else set({ selection: [] })
      return
    }
    if (tool === 'line' || tool === 'curve') {
      const s = doSnap(p, undefined, e.shiftKey && draft ? draft.p1 ?? draft.p0 : undefined)
      if (!draft) {
        setDraft({ kind: tool, p0: s.p })
        return
      }
      if (tool === 'line' || !draft.p1) {
        if (tool === 'curve' && !draft.p1) {
          if (dist(draft.p0, s.p) < 0.02) return
          setDraft({ ...draft, p1: s.p })
          return
        }
        const end = s.p
        if (dist(draft.p0, end) < 0.02) return
        addLines([{ id: newLineId(), p0: draft.p0, p1: end }])
        const closes = s.kind === 'end' || s.kind === 'line' || s.kind === 'border'
        setDraft(closes ? null : { kind: 'line', p0: end })
        return
      }
      // curve, third click sets the bend
      const c = quadControlThrough(draft.p0, draft.p1, p)
      const { c1, c2 } = quadToCubic(draft.p0, c, draft.p1)
      addLines([{ id: newLineId(), p0: draft.p0, p1: draft.p1, c1, c2 }])
      const endSnap = doSnap(draft.p1)
      const closes = endSnap.kind === 'border' || project.lines.some((l) => dist(l.p0, draft.p1!) < 1e-6 || dist(l.p1, draft.p1!) < 1e-6) || endSnap.kind === 'line'
      setDraft(closes ? null : { kind: 'curve', p0: draft.p1 })
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toWorld(e)
    setCursor(p)
    const d = drag.current
    if (d?.type === 'pan') {
      setPan({ x: d.pan.x + e.clientX - d.start.x, y: d.pan.y + e.clientY - d.start.y })
      return
    }
    if (d?.type === 'image') {
      const delta = sub(p, d.start)
      update((pr) => (pr.trace ? { ...pr, trace: { ...pr.trace, x: d.orig.x + delta.x, y: d.orig.y + delta.y } } : pr), false)
      return
    }
    if (d?.type === 'endpoint') {
      const ids = new Set(d.refs.map((r) => r.id))
      const s = doSnap(p, [d.origin], undefined, ids)
      setSnap(s)
      d.moved = true
      update(
        (pr) => ({
          ...pr,
          lines: pr.lines.map((l) => {
            const refs = d.refs.filter((r) => r.id === l.id)
            if (!refs.length) return l
            const nl = { ...l }
            for (const r of refs) {
              const old = l[r.end]
              nl[r.end] = s.p
              // keep curve handles attached to their endpoint
              if (isCurve(l)) {
                const key = r.end === 'p0' ? 'c1' : 'c2'
                nl[key] = add(l[key]!, sub(s.p, old))
              }
            }
            return nl
          }),
        }),
        false,
      )
      return
    }
    if (d?.type === 'control') {
      update((pr) => ({ ...pr, lines: pr.lines.map((l) => (l.id === d.id ? { ...l, [d.which]: p } : l)) }), false)
      return
    }
    if (d?.type === 'line') {
      const delta = sub(p, d.start)
      if (!d.moved && Math.hypot(delta.x, delta.y) < 3 * px) return
      d.moved = true
      const o = d.orig
      const mv = (q?: Pt) => (q ? add(q, delta) : undefined)
      update((pr) => ({ ...pr, lines: pr.lines.map((l) => (l.id === d.id ? { ...l, p0: mv(o.p0)!, p1: mv(o.p1)!, c1: mv(o.c1), c2: mv(o.c2) } : l)) }), false)
      return
    }
    if (drawing && (tool === 'line' || tool === 'curve')) {
      if (draft?.kind === 'curve' && draft.p1) setSnap(null)
      else setSnap(doSnap(p, undefined, e.shiftKey && draft ? draft.p0 : undefined))
    } else setSnap(null)
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    // drop no-op history entries
    if (d && (d.type === 'endpoint' || d.type === 'line') && !d.moved) {
      const st = useStore.getState()
      if (st.past[st.past.length - 1]) set({ past: st.past.slice(0, -1) })
    }
    setSnap(null)
  }

  // ---- render ----------------------------------------------------------------
  const cursorStyle =
    spaceDown || tool === 'pan' || drag.current?.type === 'pan'
      ? 'grab'
      : !drawing
        ? 'pointer'
        : tool === 'line' || tool === 'curve'
          ? 'crosshair'
          : tool === 'image'
            ? 'move'
            : 'default'

  let preview: ReactNode = null
  if (draft && cursor && drawing) {
    const sp = snap?.p ?? cursor
    if (draft.kind === 'line') preview = <path className="draft" d={`M${draft.p0.x} ${draft.p0.y}L${sp.x} ${sp.y}`} />
    else if (!draft.p1) preview = <path className="draft" d={`M${draft.p0.x} ${draft.p0.y}L${sp.x} ${sp.y}`} />
    else {
      const c = quadControlThrough(draft.p0, draft.p1, cursor)
      preview = <path className="draft" d={`M${draft.p0.x} ${draft.p0.y}Q${c.x} ${c.y} ${draft.p1.x} ${draft.p1.y}`} />
    }
  }

  const grid: ReactNode[] = []
  if (snapGrid && drawing && gridSize * zoom >= 6) {
    for (let x = gridSize; x < W; x += gridSize) grid.push(<line key={'x' + x} x1={x} y1={0} x2={x} y2={H} />)
    for (let y = gridSize; y < H; y += gridSize) grid.push(<line key={'y' + y} x1={0} y1={y} x2={W} y2={y} />)
  }

  const selected = project.lines.filter((l) => selection.includes(l.id))
  const handleR = 5 * px

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        className="canvas"
        width={size.w}
        height={size.h}
        style={{ cursor: cursorStyle }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => setDraft(null)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern id="unassigned" width={0.25} height={0.25} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={0.25} height={0.25} fill="#f3f1ec" />
            <line x1={0} y1={0} x2={0} y2={0.25} stroke="#ddd8cc" strokeWidth={0.06} />
          </pattern>
        </defs>
        <ViewContext.Provider value={{ px, zoom }}>
          <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
            <rect className="panel-shadow" x={0.08} y={0.08} width={W} height={H} />
            <rect className="panel-bg" x={0} y={0} width={W} height={H} />
            {project.trace?.visible && (
              <image
                href={project.trace.dataUrl}
                x={project.trace.x}
                y={project.trace.y}
                width={project.trace.width}
                height={project.trace.width * project.trace.aspect}
                opacity={project.trace.opacity}
                preserveAspectRatio="none"
                style={{ pointerEvents: 'none' }}
              />
            )}
            {grid.length > 0 && <g className="grid">{grid}</g>}
            {children}
            {drawing && (
              <>
                <g className="lines">
                  {project.lines.map((l) => (
                    <path key={l.id} d={lineToSvgPath(l)} className={selection.includes(l.id) ? 'lead selected' : 'lead'} />
                  ))}
                </g>
                <rect className="panel-edge" x={0} y={0} width={W} height={H} />
                {selected.map((l) => (
                  <g key={l.id} className="handles">
                    {isCurve(l) && (
                      <>
                        <line x1={l.p0.x} y1={l.p0.y} x2={l.c1!.x} y2={l.c1!.y} className="handle-arm" />
                        <line x1={l.p1.x} y1={l.p1.y} x2={l.c2!.x} y2={l.c2!.y} className="handle-arm" />
                        <circle cx={l.c1!.x} cy={l.c1!.y} r={handleR} className="handle ctrl" />
                        <circle cx={l.c2!.x} cy={l.c2!.y} r={handleR} className="handle ctrl" />
                      </>
                    )}
                    <rect x={l.p0.x - handleR} y={l.p0.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                    <rect x={l.p1.x - handleR} y={l.p1.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                  </g>
                ))}
                {preview}
                {draft && <circle cx={draft.p0.x} cy={draft.p0.y} r={3 * px} className="draft-pt" />}
                {draft?.p1 && <circle cx={draft.p1.x} cy={draft.p1.y} r={3 * px} className="draft-pt" />}
                {snap && snap.kind !== 'none' && (
                  <circle cx={snap.p.x} cy={snap.p.y} r={(snap.kind === 'end' ? 7 : 5) * px} className={`snap snap-${snap.kind}`} />
                )}
              </>
            )}
          </g>
        </ViewContext.Provider>
      </svg>
      <div className="canvas-status">
        {cursor ? `x ${fmtIn(cursor.x)}  y ${fmtIn(cursor.y)}` : ' '}
        <span>{Math.round((zoom / 96) * 100)}%</span>
      </div>
      {drawing && (tool === 'line' || tool === 'curve') && (
        <div className="canvas-hint">
          {tool === 'curve'
            ? !draft
              ? 'Click to start a curve'
              : !draft.p1
                ? 'Click where the curve ends'
                : 'Move to bend, click to place'
            : !draft
              ? 'Click to start a line'
              : 'Click to place · ends automatically on lines · Esc to stop · Shift = 15° steps'}
        </div>
      )}
    </div>
  )
}
