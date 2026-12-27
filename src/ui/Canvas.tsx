import { hangerSpots } from '../hardware/panel'
import { outlinePath, panelOf } from '../geometry/outline'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isCurve, lineToSvgPath, nearestOnLine, quadControlThrough, quadToCubic } from '../geometry/bezier'
import { pieceAt } from '../geometry/regions'
import { faceAt } from '../geometry/object3d'
import { faceMarks, snapOnFace, type FaceMarks } from '../geometry/faceSnap'
import { isMotif, motifFromDrag } from '../geometry/motifs'
import { pointInPolygon } from '../geometry/polygon'
import { ObjectNetLayer } from './ObjectNetLayer'
import { shapeFromDrag, symmetryGuides, symmetryTransforms } from '../geometry/shapes'
import { takeFiles } from './dropIn'
import { add, dist, sub } from '../geometry/vec'
import type { LeadLine, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { constrainAngle, snapPoint, type SnapResult } from './snap'
import { ViewContext } from './viewContext'

type PenAnchor = { p: Pt; hIn: Pt; hOut: Pt }

type Draft = { kind: 'line' | 'curve'; p0: Pt; p1?: Pt } | null

type Drag =
  | { type: 'pan'; start: Pt; pan: Pt }
  | { type: 'endpoint'; refs: { id: string; end: 'p0' | 'p1' }[]; origin: Pt; moved: boolean }
  | { type: 'control'; id: string; which: 'c1' | 'c2'; anchor: Pt; partners: { id: string; which: 'c1' | 'c2'; len: number }[] }
  | { type: 'pen'; snapKind: SnapResult['kind']; closing: boolean }
  | { type: 'line'; ids: string[]; start: Pt; origs: Map<string, LeadLine>; moved: boolean }
  | { type: 'image'; id: string; start: Pt; orig: Pt; moved: boolean }
  | { type: 'image-resize'; id: string; anchor: Pt; aspect: number }
  | { type: 'shape'; start: Pt; alt: boolean; shift: boolean }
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
  /** Pen tool anchors: point with incoming and outgoing handle. */
  const [pen, setPen] = useState<PenAnchor[]>([])
  const [spaceDown, setSpaceDown] = useState(false)
  const [shapeEnd, setShapeEnd] = useState<Pt | null>(null)
  const [dropping, setDropping] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const drag = useRef<Drag>(null)

  const project = useStore((s) => s.project)
  const mode = useStore((s) => s.mode)
  const tool = useStore((s) => s.tool)
  const selection = useStore((s) => s.selection)
  const snapGrid = useStore((s) => s.snapGrid)
  const gridSize = useStore((s) => s.gridSize)
  const focus = useStore((s) => s.focus)
  const symmetry = useStore((s) => s.symmetry)
  const shape = useStore((s) => s.shape)
  const selectedTrace = useStore((s) => s.selectedTrace)
  const { update, checkpoint, set, addLines } = useStore.getState()
  const { pieces } = usePieces()

  const W = project.width
  const H = project.height
  const panel = panelOf(W, H, project.shape)
  const outlineD = outlinePath(panel.lines)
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

  // keep the middle of the view in the middle when the canvas changes size (window resized, 3D view docked)
  const lastSize = useRef({ w: 0, h: 0 })
  useEffect(() => {
    const prev = lastSize.current
    lastSize.current = { w: size.w, h: size.h }
    if (prev.w > 0 && (prev.w !== size.w || prev.h !== size.h)) setPan((p) => ({ x: p.x + (size.w - prev.w) / 2, y: p.y + (size.h - prev.h) / 2 }))
  }, [size.w, size.h])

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
      if (e.key === 'Escape' || e.key === 'Enter') {
        setDraft(null)
        setPen([])
        if (drag.current?.type === 'shape') {
          drag.current = null
          setShapeEnd(null)
        }
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  useEffect(() => {
    setDraft(null)
    setPen([])
    setShapeEnd(null)
  }, [tool, mode])

  // paste a picture or SVG from the clipboard while drawing
  useEffect(() => {
    if (!drawing) return
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (!files.length) return
      e.preventDefault()
      void takeFiles(files).then((msg) => msg && setToast(msg))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [drawing])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  const drawnShape = (a: Pt, b: Pt, fromCenter: boolean, constrain: boolean, id: () => string) =>
    isMotif(shape.kind) ? motifFromDrag(shape.kind, a, b, shape.motif, constrain, id) : shapeFromDrag(shape.kind, a, b, { sides: shape.sides, innerRatio: shape.innerRatio, fromCenter, constrain }, id)

  // ---- snapping -------------------------------------------------------------
  /** Centres and middles on the panel, or on the object's face under a point. */
  const marksKept = useRef<{ lines: unknown; size: string; shape: unknown; made: Map<number, FaceMarks> } | null>(null)
  const marksAt = (p: Pt, without?: Set<string>): FaceMarks => {
    const o = project.shape?.object, face = o ? faceAt(o, p) : 0
    const size = `${W}x${H}`
    if (marksKept.current?.lines !== project.lines || marksKept.current.size !== size || marksKept.current.shape !== project.shape) marksKept.current = { lines: project.lines, size, shape: project.shape, made: new Map() }
    const kept = without?.size ? undefined : marksKept.current.made.get(face)
    if (kept) return kept
    const net = o && face >= 0 ? o.faces[face].net : panel.poly
    const here = project.lines.filter((l) => !without?.has(l.id) && (!o || pointInPolygon(l.p0, net) || pointInPolygon(l.p1, net)))
    const m = faceMarks(net, [1, 0, 0, 1, 0, 0], here)
    // ends and corners are found already, and a curved edge has no middles worth having
    m.marks = m.marks.filter((k) => k.label !== 'end' && k.label !== 'corner' && (o || k.label !== 'middle of the edge'))
    if (!o) for (const l of panel.lines) if (!isCurve(l) && dist(l.p0, l.p1) > 0.3) m.marks.push({ p: { x: (l.p0.x + l.p1.x) / 2, y: (l.p0.y + l.p1.y) / 2 }, label: 'middle of the edge' })
    if (!without?.size) marksKept.current.made.set(face, m)
    return m
  }
  const doSnap = (p: Pt, exclude?: Pt[], shiftFrom?: Pt, excludeLines?: Set<string>): SnapResult => {
    const s = snapPoint(p, {
      lines: panel.folds.length ? [...panel.folds, ...project.lines] : project.lines,
      width: W,
      height: H,
      border: panel.lines,
      radius: SNAP_PX * px,
      grid: snapGrid ? gridSize : undefined,
      exclude,
      excludeLines,
    })
    if (s.kind !== 'end') {
      // centres and middles, and in line with centres
      const m = snapOnFace(p, marksAt(p, excludeLines), SNAP_PX * px)
      if (m.kind === 'end' || (m.guides.length && !shiftFrom && s.kind !== 'line' && s.kind !== 'border')) return { p: m.p, kind: m.kind === 'end' ? 'end' : 'line', label: m.label, guides: m.guides }
    }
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
      setPen([])
      return
    }
    if (!drawing) {
      const pc = pieceAt(pieces, p)
      onPieceClick?.(pc?.id ?? null, p, { shift: e.shiftKey })
      return
    }
    if (tool === 'image') {
      const traces = project.traces ?? []
      const sel = traces.find((t) => t.id === selectedTrace && t.visible && !t.locked)
      if (sel && dist(p, { x: sel.x + sel.width, y: sel.y + sel.width * sel.aspect }) < HIT_PX * px * 1.6) {
        checkpoint()
        drag.current = { type: 'image-resize', id: sel.id, anchor: { x: sel.x, y: sel.y }, aspect: sel.aspect }
        return
      }
      const hit = [...traces].reverse().find((t) => t.visible && !t.locked && p.x >= t.x && p.x <= t.x + t.width && p.y >= t.y && p.y <= t.y + t.width * t.aspect)
      if (hit) {
        set({ selectedTrace: hit.id })
        checkpoint({ label: 'Moved picture', kind: 'picture' })
        drag.current = { type: 'image', id: hit.id, start: p, orig: { x: hit.x, y: hit.y }, moved: false }
      } else set({ selectedTrace: null })
      return
    }
    if (tool === 'shape') {
      const s = doSnap(p)
      drag.current = { type: 'shape', start: s.p, alt: e.altKey, shift: e.shiftKey }
      setShapeEnd(s.p)
      return
    }
    if (tool === 'select') {
      // control handles of selected curves
      for (const id of selection) {
        const l = project.lines.find((x) => x.id === id)
        if (l && isCurve(l))
          for (const which of ['c1', 'c2'] as const)
            if (dist(l[which]!, p) < HIT_PX * px * 1.2) {
              checkpoint({ label: 'Reshaped curve', kind: 'move' })
              const anchor = which === 'c1' ? l.p0 : l.p1
              const dirMine = sub(l[which]!, anchor)
              // handles on other curves at the same joint that are aligned (smooth) stay aligned
              const partners: { id: string; which: 'c1' | 'c2'; len: number }[] = []
              for (const o of project.lines) {
                if (o.id === l.id || !isCurve(o)) continue
                for (const [end, w] of [['p0', 'c1'], ['p1', 'c2']] as const) {
                  if (dist(o[end], anchor) > 1e-6) continue
                  const v = sub(o[w]!, anchor)
                  const lm = Math.hypot(dirMine.x, dirMine.y)
                  const lo = Math.hypot(v.x, v.y)
                  if (lm < 1e-9 || lo < 1e-9) continue
                  const cos = (dirMine.x * v.x + dirMine.y * v.y) / (lm * lo)
                  if (cos < -0.995) partners.push({ id: o.id, which: w, len: lo })
                }
              }
              drag.current = { type: 'control', id, which, anchor, partners }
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
        checkpoint({ label: refs.length > 1 ? 'Moved a joint' : 'Moved a line end', kind: 'move' })
        drag.current = { type: 'endpoint', refs, origin: endHit, moved: false }
        if (!e.shiftKey) set({ selection: [...new Set(refs.map((r) => r.id))] })
        return
      }
      const l = hitLine(p)
      if (l) {
        let next = selection
        if (e.shiftKey) next = selection.includes(l.id) ? selection.filter((x) => x !== l.id) : [...selection, l.id]
        else if (!selection.includes(l.id)) next = [l.id]
        set({ selection: next })
        checkpoint()
        // dragging a selected line moves the whole selection
        const ids = next.includes(l.id) ? next : [l.id]
        drag.current = { type: 'line', ids, start: p, origs: new Map(project.lines.filter((x) => ids.includes(x.id)).map((x) => [x.id, x])), moved: false }
      } else set({ selection: [] })
      return
    }
    if (tool === 'pen') {
      const first = pen[0]
      if (first && pen.length >= 2 && dist(first.p, p) < SNAP_PX * px) {
        setPen([...pen, { p: first.p, hIn: first.p, hOut: first.p }])
        drag.current = { type: 'pen', snapKind: 'end', closing: true }
        return
      }
      const s = doSnap(p)
      setPen([...pen, { p: s.p, hIn: s.p, hOut: s.p }])
      drag.current = { type: 'pen', snapKind: s.kind, closing: false }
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
    const obj = project.shape?.object
    if (obj && !drag.current) {
      const f = faceAt(obj, p)
      const hf = f < 0 ? null : f
      if (hf !== useStore.getState().hoverFace) set({ hoverFace: hf })
    }
    const d = drag.current
    if (d?.type === 'pan') {
      setPan({ x: d.pan.x + e.clientX - d.start.x, y: d.pan.y + e.clientY - d.start.y })
      return
    }
    if (d?.type === 'image') {
      const delta = sub(p, d.start)
      d.moved = true
      update((pr) => ({ ...pr, traces: (pr.traces ?? []).map((t) => (t.id === d.id ? { ...t, x: d.orig.x + delta.x, y: d.orig.y + delta.y } : t)) }), false)
      return
    }
    if (d?.type === 'image-resize') {
      // keep the aspect ratio; the larger of the two drag directions wins
      const w = Math.max(0.25, Math.max(p.x - d.anchor.x, (p.y - d.anchor.y) / d.aspect))
      update((pr) => ({ ...pr, traces: (pr.traces ?? []).map((t) => (t.id === d.id ? { ...t, width: w } : t)) }), false)
      return
    }
    if (d?.type === 'shape') {
      d.alt = e.altKey
      d.shift = e.shiftKey
      const s = doSnap(p)
      setSnap(s)
      setShapeEnd(s.p)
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
    if (d?.type === 'pen') {
      setPen((list) => {
        if (!list.length) return list
        const last = list[list.length - 1]
        const h = Math.hypot(p.x - last.p.x, p.y - last.p.y) < 2 * px ? last.p : p
        const mirrored = { x: 2 * last.p.x - h.x, y: 2 * last.p.y - h.y }
        return [...list.slice(0, -1), { p: last.p, hOut: h, hIn: e.altKey ? last.hIn : mirrored }]
      })
      return
    }
    if (d?.type === 'control') {
      const v = sub(p, d.anchor)
      const lv = Math.hypot(v.x, v.y)
      update(
        (pr) => ({
          ...pr,
          lines: pr.lines.map((l) => {
            if (l.id === d.id) return { ...l, [d.which]: p }
            const partner = !e.altKey && lv > 1e-9 ? d.partners.find((q) => q.id === l.id) : undefined
            if (!partner) return l
            return { ...l, [partner.which]: { x: d.anchor.x - (v.x / lv) * partner.len, y: d.anchor.y - (v.y / lv) * partner.len } }
          }),
        }),
        false,
      )
      return
    }
    if (d?.type === 'line') {
      const delta = sub(p, d.start)
      if (!d.moved && Math.hypot(delta.x, delta.y) < 3 * px) return
      d.moved = true
      const mv = (q?: Pt) => (q ? add(q, delta) : undefined)
      update(
        (pr) => ({
          ...pr,
          lines: pr.lines.map((l) => {
            const o = d.origs.get(l.id)
            if (!o) return l
            const nl: LeadLine = { id: l.id, p0: mv(o.p0)!, p1: mv(o.p1)! }
            if (o.c1 && o.c2) {
              nl.c1 = mv(o.c1)
              nl.c2 = mv(o.c2)
            }
            return nl
          }),
        }),
        false,
      )
      return
    }
    if (drawing && tool === 'pen') {
      setSnap(pen.length >= 2 && dist(pen[0].p, p) < SNAP_PX * px ? { p: pen[0].p, kind: 'end' } : doSnap(p))
    } else if (drawing && (tool === 'line' || tool === 'curve')) {
      if (draft?.kind === 'curve' && draft.p1) setSnap(null)
      else setSnap(doSnap(p, undefined, e.shiftKey && draft ? draft.p0 : undefined))
    } else setSnap(null)
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.type === 'pen') {
      finishPenPoint(d.snapKind, d.closing)
      setSnap(null)
      return
    }
    if (d?.type === 'shape') {
      const end = shapeEnd ?? d.start
      const lines = drawnShape(d.start, end, d.alt, d.shift, newLineId)
      if (lines.length && dist(d.start, end) > 2 * px) addLines(lines)
      setShapeEnd(null)
      setSnap(null)
      return
    }
    // a drag becomes one timeline step (one that changed nothing is dropped)
    useStore.getState().commitPending()
    setSnap(null)
  }

  /** Commit the segment ending at the anchor just placed. */
  const finishPenPoint = (snapKind: SnapResult['kind'], closing: boolean) => {
    if (pen.length < 2) return
    const a = pen[pen.length - 2]
    const b = pen[pen.length - 1]
    if (dist(a.p, b.p) < 0.02) {
      setPen(pen.slice(0, -1))
      return
    }
    const straight = dist(a.hOut, a.p) < 1e-9 && dist(b.hIn, b.p) < 1e-9
    addLines([straight ? { id: newLineId(), p0: a.p, p1: b.p } : { id: newLineId(), p0: a.p, c1: a.hOut, c2: b.hIn, p1: b.p }])
    const ends = closing || snapKind === 'end' || snapKind === 'line' || snapKind === 'border'
    setPen(ends ? [] : [b])
  }

  // ---- render ----------------------------------------------------------------
  const cursorStyle =
    spaceDown || tool === 'pan' || drag.current?.type === 'pan'
      ? 'grab'
      : !drawing
        ? 'pointer'
        : tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape'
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

  if (drawing && tool === 'pen' && pen.length) {
    const last = pen[pen.length - 1]
    const dragging = drag.current?.type === 'pen'
    const parts: ReactNode[] = []
    if (dragging && pen.length >= 2) {
      const a = pen[pen.length - 2]
      parts.push(<path key="seg" className="draft" d={`M${a.p.x} ${a.p.y}C${a.hOut.x} ${a.hOut.y} ${last.hIn.x} ${last.hIn.y} ${last.p.x} ${last.p.y}`} />)
    } else if (!dragging && cursor) {
      const sp = snap?.p ?? cursor
      parts.push(<path key="seg" className="draft" d={`M${last.p.x} ${last.p.y}C${last.hOut.x} ${last.hOut.y} ${sp.x} ${sp.y} ${sp.x} ${sp.y}`} />)
    }
    const hr = 4 * px
    parts.push(
      <g key="h" className="handles">
        <line x1={last.hIn.x} y1={last.hIn.y} x2={last.hOut.x} y2={last.hOut.y} className="handle-arm" />
        <circle cx={last.hIn.x} cy={last.hIn.y} r={hr} className="handle ctrl" />
        <circle cx={last.hOut.x} cy={last.hOut.y} r={hr} className="handle ctrl" />
        {pen.map((a, i) => (
          <rect key={i} x={a.p.x - hr} y={a.p.y - hr} width={hr * 2} height={hr * 2} className="handle" />
        ))}
      </g>,
    )
    preview = <>{parts}</>
  }

  if (drawing && tool === 'shape' && drag.current?.type === 'shape' && shapeEnd) {
    const d = drag.current
    const ls = drawnShape(d.start, shapeEnd, d.alt, d.shift, () => '')
    preview = (
      <>
        {ls.map((l, i) => (
          <path key={i} className="draft" d={lineToSvgPath(l)} />
        ))}
      </>
    )
  }

  // symmetry: guides, and ghost copies of whatever is being drawn
  const symOn = drawing && symmetry.mode !== 'off'
  const center = { x: W / 2, y: H / 2 }
  const ghostTransforms = symOn ? symmetryTransforms(symmetry, center).slice(1) : []
  const guides = symOn ? symmetryGuides(symmetry, center, Math.hypot(W, H)) : []

  const grid: ReactNode[] = []
  if (snapGrid && drawing && gridSize * zoom >= 6) {
    for (let x = gridSize; x < W; x += gridSize) grid.push(<line key={'x' + x} x1={x} y1={0} x2={x} y2={H} />)
    for (let y = gridSize; y < H; y += gridSize) grid.push(<line key={'y' + y} x1={0} y1={y} x2={W} y2={y} />)
  }

  const selected = project.lines.filter((l) => selection.includes(l.id))
  const handleR = 5 * px

  return (
    <div
      className={`canvas-wrap ${dropping ? 'dropping' : ''}`}
      ref={wrapRef}
      onDragOver={(e) => {
        if (!drawing || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return
        setDropping(false)
      }}
      onDrop={(e) => {
        if (!drawing) return
        e.preventDefault()
        setDropping(false)
        const files = Array.from(e.dataTransfer.files)
        if (!files.length) return
        const at = toWorld(e)
        set({ tool: 'image' })
        void takeFiles(files, at).then((msg) => msg && setToast(msg))
      }}
    >
      <svg
        ref={svgRef}
        className="canvas"
        width={size.w}
        height={size.h}
        style={{ cursor: cursorStyle }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setCursor(null)
          if (useStore.getState().hoverFace !== null) set({ hoverFace: null })
        }}
        onDoubleClick={() => {
          setDraft(null)
          setPen([])
        }}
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
            {!panel.rect && <rect className="panel-box" x={0} y={0} width={W} height={H} />}
            <path className="panel-shadow" d={outlineD} transform="translate(0.08 0.08)" />
            <path className="panel-bg" d={outlineD} />
            {(project.traces ?? []).map(
              (t) =>
                t.visible && (
                  <image key={t.id} href={t.dataUrl} x={t.x} y={t.y} width={t.width} height={t.width * t.aspect} opacity={t.opacity} preserveAspectRatio="none" style={{ pointerEvents: 'none' }} />
                ),
            )}
            {symOn && (
              <g className="sym-guides">
                <clipPath id="panel-clip">
                  <path d={outlineD} />
                </clipPath>
                <g clipPath="url(#panel-clip)">
                  {guides.map(([a, b], i) => (
                    <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  ))}
                </g>
                <circle cx={center.x} cy={center.y} r={3 * px} />
              </g>
            )}
            {grid.length > 0 && <g className="grid">{grid}</g>}
            {children}
            {project.shape?.object && <ObjectNetLayer object={project.shape.object} px={px} />}
            {drawing && (
              <>
                <g className="lines">
                  {panel.folds.map((l) => (
                    <path key={l.id} d={lineToSvgPath(l)} className="lead fold" />
                  ))}
                  {project.lines.map((l) => (
                    <path key={l.id} d={lineToSvgPath(l)} className={selection.includes(l.id) ? 'lead selected' : 'lead'} />
                  ))}
                </g>
                <path className="panel-edge" d={outlineD} />
                {hangerSpots(project).map((h, i) => {
                  const { size, kind } = project.hangers!
                  return (
                    <g key={i} className="hanger" pointerEvents="none">
                      <rect x={h.x - size * 0.3} y={h.y - 0.09} width={size * 0.6} height={0.12} rx={0.05} />
                      {Array.from({ length: kind === 'chain' ? 4 : 1 }, (_, k) => (
                        <ellipse key={k} cx={h.x} cy={h.y - 0.06 - size / 2 - k * size * 0.8} rx={k % 2 ? size * 0.12 : size * (kind === 'chain' ? 0.32 : 0.5)} ry={size / 2} />
                      ))}
                    </g>
                  )
                })}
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
                {preview &&
                  ghostTransforms.map((m, i) => (
                    <g key={i} className="ghost" transform={`matrix(${m.join(' ')})`}>
                      {preview}
                    </g>
                  ))}
                {tool === 'image' &&
                  (project.traces ?? [])
                    .filter((t) => t.visible)
                    .map((t) => (
                      <g key={t.id} className={`trace-frame ${t.id === selectedTrace ? 'sel' : ''} ${t.locked ? 'locked' : ''}`}>
                        <rect x={t.x} y={t.y} width={t.width} height={t.width * t.aspect} />
                        {t.id === selectedTrace && !t.locked && <rect className="handle" x={t.x + t.width - handleR} y={t.y + t.width * t.aspect - handleR} width={handleR * 2} height={handleR * 2} />}
                      </g>
                    ))}
                {draft && <circle cx={draft.p0.x} cy={draft.p0.y} r={3 * px} className="draft-pt" />}
                {draft?.p1 && <circle cx={draft.p1.x} cy={draft.p1.y} r={3 * px} className="draft-pt" />}
                {snap?.guides?.map(([a, b], i) => <line key={`g${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="snap-guide" />)}
                {snap?.label && (
                  <text x={snap.p.x + 12 * px} y={snap.p.y + 24 * px} fontSize={11 * px} className="snap-label">
                    {snap.label}
                  </text>
                )}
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
      {dropping && <div className="drop-hint">Drop a picture to trace over, or an SVG drawing to turn into lead lines</div>}
      {toast && (
        <div className="canvas-toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {drawing && (tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape' || tool === 'image') && (
        <div className="canvas-hint">
          {tool === 'shape'
            ? shape.kind === 'polygon' || shape.kind === 'star' || isMotif(shape.kind)
              ? 'Drag out from the centre · Shift = 15° steps'
              : 'Drag corner to corner · Shift = square or circle · Alt = from the centre'
            : tool === 'image'
            ? (project.traces ?? []).length
              ? 'Drag a picture to move it, or its corner to resize · drop or paste more pictures'
              : 'Drop or paste a picture here to trace over it, or an SVG drawing to turn into lines'
            : tool === 'pen'
            ? !pen.length
              ? 'Click for a corner, or press and drag to pull out Bézier handles'
              : 'Click or drag the next point · Alt-drag = cusp · ends on lines or the first point · Enter/Esc to stop'
            : tool === 'curve'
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
