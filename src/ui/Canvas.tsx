import { outlinePath, panelOf } from '../geometry/outline'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { isCurve, lineToSvgPath, nearestOnLine, quadControlThrough, quadToCubic } from '../geometry/bezier'
import { pieceAt, type Piece } from '../geometry/regions'
import { faceAt } from '../geometry/object3d'
import { ObjectNetLayer } from './ObjectNetLayer'
import { dragJoint, dragLines, joinsOf, keepGlass, moveLine, type Joins } from '../geometry/drag'
import { shapeFromDrag, symmetryTransforms } from '../geometry/shapes'
import { takeFiles } from './dropIn'
import { isProjectFile } from './openFile'
import { add, dist, sub } from '../geometry/vec'
import { FITTINGS, fittingBox, fittingSize, onFitting, seat } from '../geometry/fittings'
import { nearestOnEdge } from '../geometry/outline'
import type { TextPlace } from '../geometry/text'
import type { CopperLine, Fitting, FittingKind, LeadLine, Pt } from '../model/types'
import { settleText } from '../store/features'
import { fmtIn } from '../model/units'
import { piecesOf, usePieces } from '../store/analysis'
import { newCopperId, newLineId, useStore } from '../store/store'
import { CopperLines } from './copperLayer'
import { FittingShapes } from './fittingLayer'
import { ProblemLayer } from './ProblemLayer'
import { ReviewCard } from './ReviewCard'
import { focusText, textMiddle } from './TextOptions'
import { pressedBySpace, takesLetters, touch } from './keys'
import { constrainAngle, snapPoint, type SnapResult } from './snap'
import { useView, ViewContext } from './viewContext'

/** Hints for the tool in use. Without a keyboard, only what fingers can do. */
const hint = (parts: string[]) =>
  touch
    ? [...parts.filter((h) => !/^(Shift|Alt|Enter|Esc)/.test(h)).map((h) => h.replace(/^Click/, 'Tap').replace('then click', 'then tap')), ...(parts.some((h) => /^(Enter|Esc)/.test(h)) ? ['double-tap to stop'] : [])].join(' · ')
    : parts.join(' · ')

type PenAnchor = { p: Pt; hIn: Pt; hOut: Pt }

type Draft = { kind: 'line' | 'curve'; p0: Pt; p1?: Pt } | null

type Drag =
  | { type: 'pan'; start: Pt; pan: Pt }
  | { type: 'endpoint'; joins: Joins; /** lines that move with it, never to be snapped to */ own: Set<string>; origin: Pt; moved: boolean }
  | { type: 'control'; id: string; which: 'c1' | 'c2'; anchor: Pt; partners: { id: string; which: 'c1' | 'c2'; len: number }[] }
  | { type: 'pen'; /** the path stops at this point */ ends: boolean }
  | { type: 'line'; ids: Set<string>; start: Pt; joins: Joins; fits: Map<string, Fitting>; moved: boolean }
  | { type: 'fitting'; id: string; grab: Pt; start: Pt; moved: boolean }
  | { type: 'image'; id: string; start: Pt; orig: Pt; moved: boolean }
  | { type: 'image-resize'; id: string; anchor: Pt; aspect: number }
  | { type: 'shape'; start: Pt; alt: boolean; shift: boolean }
  | null

const SNAP_PX = 10
const HIT_PX = 7
const NO_COPPER: CopperLine[] = []
const NO_FITTINGS: Fitting[] = []

/** The last place looked at, so a new canvas (another step) goes there only when asked to. */
let lastFocus = 0

export function Canvas({ children, overlay, onPieceClick }: { children?: ReactNode; /** a card shown over the drawing */ overlay?: ReactNode; onPieceClick?: (pieceId: string | null, p: Pt, mods: { shift: boolean }) => void }) {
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
  /** the design when a line was picked up */
  const before = useRef<{ lines: LeadLine[]; pieces: Piece[] } | null>(null)
  const fingers = useRef(new Map<number, Pt>())
  const waiting = useRef<React.PointerEvent | null>(null)
  const lastTap = useRef<{ at: Pt; time: number } | null>(null)
  const pinch = useRef<{ gap: number; zoom: number; /** the point of the panel held between the fingers */ mid: Pt } | null>(null)

  const project = useStore((s) => s.project)
  const mode = useStore((s) => s.mode)
  // Draw works on the lead, Accessories on the copper over it, with the same tools
  const copper = mode === 'accessories'
  const tool = useStore((s) => (s.mode === 'accessories' ? s.accessoryTool : s.tool))
  const selection = useStore((s) => s.selection)
  const snapGrid = useStore((s) => s.snapGrid)
  const gridSize = useStore((s) => s.gridSize)
  const focus = useStore((s) => s.focus)
  const symmetry = useStore((s) => s.symmetry)
  const shape = useStore((s) => s.shape)
  const selectedTrace = useStore((s) => s.selectedTrace)
  const copperWidth = useStore((s) => s.copperPen[s.copperPen.kind])
  const fitting = useStore((s) => s.fitting)
  const text = useStore((s) => s.text)
  const pickedFace = useStore((s) => s.pickedFace)
  const { update, checkpoint, set } = useStore.getState()
  const lines: LeadLine[] = copper ? (project.copper ?? NO_COPPER) : project.lines
  const addLines = copper ? useStore.getState().addCopper : useStore.getState().addLines
  const newId = copper ? newCopperId : newLineId
  const fittings = project.fittings ?? NO_FITTINGS
  /** Change the lines being drawn, as part of a drag. */
  const changeLines = (fn: <T extends LeadLine>(l: T) => T) => update((p) => (copper ? { ...p, copper: (p.copper ?? []).map(fn) } : { ...p, lines: p.lines.map(fn) }), false)
  const dragFittings = (fn: (f: Fitting) => Fitting) => update((p) => ({ ...p, fittings: (p.fittings ?? []).map(fn) }), false)
  const { pieces } = usePieces()

  const W = project.width
  const H = project.height
  const panel = panelOf(W, H, project.shape)
  const outlineD = outlinePath(panel.lines)
  const px = 1 / zoom
  const drawing = mode === 'draw' || copper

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

  const ready = size.w > 50
  useEffect(() => {
    if (!focus || !ready || focus.nonce === lastFocus) return
    lastFocus = focus.nonce
    // a problem is shown whole, above the card that goes with it
    const over = useStore.getState().review ? document.querySelector('.review-card') : null
    const card = over ? Math.max(0, Math.min(size.h * 0.7, wrapRef.current!.getBoundingClientRect().bottom - over.getBoundingClientRect().top)) : 0
    const z = focus.span === undefined ? Math.max(zoom, Math.min(size.w, size.h) / 6) : Math.min(260, (Math.min(size.w, size.h - card) * 0.8) / (focus.span + 1.5))
    setZoom(z)
    setPan({ x: size.w / 2 - focus.x * z, y: (size.h - card) / 2 + (card ? 14 : 0) - focus.y * z })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, ready])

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
      if (e.code === 'Space' && !takesLetters(e.target) && !pressedBySpace(e.target)) {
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
    if (mode !== 'draw') return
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
  }, [mode])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  // ---- snapping -------------------------------------------------------------
  const doSnap = (p: Pt, exclude?: Pt[], shiftFrom?: Pt, excludeLines?: Set<string>): SnapResult => {
    const s = snapPoint(p, {
      lines: [...(copper ? lines : []), ...panel.folds, ...project.lines],
      width: W,
      height: H,
      border: panel.lines,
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
    for (const l of lines) {
      // wide tape can be picked anywhere across it
      const d = Math.max(0, nearestOnLine(l, p).d - (copper ? (l as CopperLine).width / 2 : 0))
      if (d < bestD) {
        bestD = d
        best = l
      }
    }
    return best
  }

  // ---- hardware and text -----------------------------------------------------
  /** Where hardware goes for a pointer here: on a joint or line close by, or square on the edge. */
  const land = (kind: FittingKind, size: number, p: Pt, angle: number): { at: Pt; angle: number; s: SnapResult } => {
    const reach = SNAP_PX * 1.6 * px
    const s = doSnap(p)
    const offEdge = (q: Pt) => Math.min(nearestOnEdge(panel, q).d, ...panel.folds.map((l) => nearestOnLine(l, q).d))
    const edgy = FITTINGS[kind].edge && offEdge(s.p) > 1e-3 && offEdge(p) <= reach
    return { ...seat(kind, size, edgy ? p : s.p, panel, reach, angle), s: edgy ? { p, kind: 'none' } : s }
  }
  const nextFitting = (p: Pt): { f: Fitting; s: SnapResult } => {
    const { kind } = fitting
    const size = fitting.sizes[kind] ?? FITTINGS[kind].start
    const { s, ...at } = land(kind, size, p, 0)
    return { f: { id: '', kind, size, ...at, ...(kind === 'gem' ? { color: fitting.color } : {}) }, s }
  }
  const selected = lines.filter((l) => selection.includes(l.id))
  /** Text keeps its letters: it has no handles to bend them by. */
  const groupOf = (l: LeadLine) => (l as CopperLine).group
  const handled = selected.filter((l) => !groupOf(l))
  const fittingAt = (p: Pt) => (copper ? [...fittings].reverse().find((f) => onFitting(f, p, 3 * px)) : undefined)
  /** Pick a fitting up, ready to be moved. */
  const grabFitting = (f: Fitting, p: Pt, more: boolean) => {
    const next = more ? (selection.includes(f.id) ? selection.filter((x) => x !== f.id) : [...selection, f.id]) : selection.includes(f.id) ? selection : [f.id]
    set({ selection: next, ...(more ? {} : { fitting: { ...fitting, kind: f.kind } }) })
    checkpoint({ label: `Moved ${FITTINGS[f.kind].label.toLowerCase()}`, kind: 'fitting' })
    if (next.length > 1 && next.includes(f.id)) grabAll(next, p)
    else drag.current = { type: 'fitting', id: f.id, grab: sub(f.at, p), start: p, moved: false }
  }
  /** What is joined to what. Copper lies on top, so only copper holds copper; text keeps its letters. */
  const joins = () => joinsOf(lines, copper ? [] : [...panel.lines, ...panel.folds], new Set(lines.filter(groupOf).map((l) => l.id)))
  /** The lines as a drag leaves them: some changed, the rest as they were when it began. */
  const become = (from: Joins, changed: Map<string, LeadLine>) => {
    const was = new Map(from.lines.map((l) => [l.id, l]))
    changeLines(<T extends LeadLine>(l: T) => (changed.get(l.id) ?? was.get(l.id) ?? l) as T)
  }
  /** Dragging one of several picked things moves them all. */
  const grabAll = (ids: string[], p: Pt) => {
    const picked = new Set(ids)
    drag.current = {
      type: 'line',
      ids: picked,
      start: p,
      joins: joins(),
      fits: new Map(copper ? fittings.filter((x) => picked.has(x.id)).map((x) => [x.id, x]) : []),
      moved: false,
    }
  }
  /** The text, where it would go for a pointer here (or in the middle, while it is being typed). */
  const nextText = (p: Pt | null): TextPlace | null => settleText(project, useStore.getState().textAt(p ?? textMiddle(project, pickedFace)), p ? SNAP_PX * px : 0)

  // ---- pointer handling ----------------------------------------------------
  const onPointerDown = (e: React.PointerEvent) => {
    const p = toWorld(e)
    if (e.button === 1 || spaceDown || (drawing && tool === 'pan') || (e.button === 0 && !drawing && e.altKey)) {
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
    if (tool === 'text') {
      const place = nextText(p)
      // after the press itself, which would take the typing cursor away again
      if (!place) return void setTimeout(focusText)
      const err = useStore.getState().addText({ x: place.m[4], y: place.m[5] })
      if (err) setToast(err)
      return
    }
    if (tool === 'fitting') {
      const hit = fittingAt(p)
      if (hit) return grabFitting(hit, p, e.shiftKey)
      set({ selection: [useStore.getState().addFitting(nextFitting(p).f)] })
      return
    }
    if (tool === 'select') {
      before.current = { lines: project.lines, pieces }
      // the nearest joint (dragging it moves every line that meets there)
      let endHit: Pt | null = null
      let bestD = HIT_PX * px * 1.2
      for (const l of lines.filter((x) => !groupOf(x)))
        for (const q of [l.p0, l.p1]) {
          const d = dist(q, p)
          if (d < bestD) {
            bestD = d
            endHit = q
          }
        }
      // one on show always wins over a handle beside it; any other, when it is the nearer
      const shown = !!endHit && handled.some((l) => dist(l.p0, endHit!) < 1e-6 || dist(l.p1, endHit!) < 1e-6)
      // control handles of selected curves
      for (const { id } of shown ? [] : handled) {
        const l = lines.find((x) => x.id === id)
        if (l && isCurve(l))
          for (const which of ['c1', 'c2'] as const)
            if (dist(l[which]!, p) < Math.min(HIT_PX * px * 1.2, endHit ? bestD : Infinity)) {
              checkpoint({ label: 'Reshaped curve', kind: 'move' })
              const anchor = which === 'c1' ? l.p0 : l.p1
              const dirMine = sub(l[which]!, anchor)
              // handles on other curves at the same joint that are aligned (smooth) stay aligned
              const partners: { id: string; which: 'c1' | 'c2'; len: number }[] = []
              for (const o of lines) {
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
      const fit = fittingAt(p)
      if (fit) return grabFitting(fit, p, e.shiftKey)
      if (endHit) {
        const at = endHit
        const own = lines.filter((l) => !groupOf(l) && (dist(l.p0, at) < 1e-3 || dist(l.p1, at) < 1e-3)).map((l) => l.id)
        checkpoint({ label: own.length > 1 ? 'Moved a joint' : 'Moved a line end', kind: 'move' })
        const from = joins()
        drag.current = { type: 'endpoint', joins: from, own: new Set(dragJoint(from, at, add(at, { x: 0.01, y: 0.01 })).keys()), origin: at, moved: false }
        if (!e.shiftKey) set({ selection: own })
        return
      }
      const l = hitLine(p)
      if (l) {
        // the whole word, for text
        const g = groupOf(l)
        const own = g ? lines.filter((x) => groupOf(x) === g).map((x) => x.id) : [l.id]
        let next = selection
        if (e.shiftKey) next = selection.includes(l.id) ? selection.filter((x) => !own.includes(x)) : [...selection, ...own]
        else if (!selection.includes(l.id)) next = own
        set({ selection: next })
        // dragging a selected line moves the whole selection
        const all = next.includes(l.id) ? next : [l.id]
        checkpoint(copper ? undefined : { label: `Moved ${all.length} line${all.length === 1 ? '' : 's'}`, kind: 'move' })
        grabAll(all, p)
      } else set({ selection: [] })
      return
    }
    if (tool === 'pen') {
      const first = pen[0]
      if (first && pen.length >= 2 && dist(first.p, p) < SNAP_PX * px) {
        setPen([...pen, { p: first.p, hIn: first.p, hOut: first.p }])
        drag.current = { type: 'pen', ends: true }
        return
      }
      const s = doSnap(p)
      setPen([...pen, { p: s.p, hIn: s.p, hOut: s.p }])
      // copper runs over the lead and on; only the edge, or other copper, stops it
      const ends = s.kind === 'border' || ((s.kind === 'end' || s.kind === 'line') && (!copper || !s.lineId || lines.some((l) => l.id === s.lineId)))
      drag.current = { type: 'pen', ends }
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
        const id = newId()
        addLines([{ id, p0: draft.p0, p1: end }])
        const closes = s.kind === 'border' || meetsLine(end, id)
        setDraft(closes ? null : { kind: 'line', p0: end })
        return
      }
      // curve, third click sets the bend
      const c = quadControlThrough(draft.p0, draft.p1, p)
      const { c1, c2 } = quadToCubic(draft.p0, c, draft.p1)
      const id = newId()
      addLines([{ id, p0: draft.p0, p1: draft.p1, c1, c2 }])
      const closes = doSnap(draft.p1).kind === 'border' || meetsLine(draft.p1, id)
      setDraft(closes ? null : { kind: 'curve', p0: draft.p1 })
    }
  }

  /** Has the line just drawn ended on another one, its own mirrored copy included? Then it is finished. */
  const meetsLine = (p: Pt, id: string) => {
    const pr = useStore.getState().project
    return [...pr.lines, ...(copper ? (pr.copper ?? []) : [])].some((l) => l.id !== id && nearestOnLine(l, p).d < 1e-3)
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
      const s = doSnap(p, [d.origin], undefined, d.own)
      setSnap(s)
      d.moved = true
      become(d.joins, dragJoint(d.joins, d.origin, s.p))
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
      changeLines((l) => {
        if (l.id === d.id) return { ...l, [d.which]: p }
        const partner = !e.altKey && lv > 1e-9 ? d.partners.find((q) => q.id === l.id) : undefined
        if (!partner) return l
        return { ...l, [partner.which]: { x: d.anchor.x - (v.x / lv) * partner.len, y: d.anchor.y - (v.y / lv) * partner.len } }
      })
      return
    }
    if (d?.type === 'line') {
      const delta = sub(p, d.start)
      if (!d.moved && Math.hypot(delta.x, delta.y) < 3 * px) return
      d.moved = true
      // Alt pulls them free of whatever they are joined to
      become(d.joins, e.altKey ? new Map(d.joins.lines.filter((l) => d.ids.has(l.id)).map((l) => [l.id, moveLine(l, delta)])) : dragLines(d.joins, d.ids, delta))
      if (d.fits.size) dragFittings((f) => (d.fits.has(f.id) ? { ...f, at: add(d.fits.get(f.id)!.at, delta) } : f))
      return
    }
    if (d?.type === 'fitting') {
      if (!d.moved && dist(p, d.start) < 3 * px) return
      d.moved = true
      const f = fittings.find((x) => x.id === d.id)
      if (!f) return
      const { s, ...at } = land(f.kind, f.size, add(p, d.grab), f.angle)
      setSnap(s)
      dragFittings((x) => (x.id === d.id ? { ...x, ...at } : x))
      return
    }
    if (drawing && tool === 'pen') {
      setSnap(pen.length >= 2 && dist(pen[0].p, p) < SNAP_PX * px ? { p: pen[0].p, kind: 'end' } : doSnap(p))
    } else if (drawing && (tool === 'line' || tool === 'curve')) {
      if (draft?.kind === 'curve' && draft.p1) setSnap(null)
      else setSnap(doSnap(p, undefined, e.shiftKey && draft ? draft.p0 : undefined))
    } else if (drawing && tool === 'fitting') setSnap(fittingAt(p) ? null : nextFitting(p).s)
    else setSnap(null)
  }

  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.type === 'pen') {
      finishPenPoint(d.ends)
      setSnap(null)
      return
    }
    if (d?.type === 'shape') {
      const end = shapeEnd ?? d.start
      const lines = shapeFromDrag(shape.kind, d.start, end, { sides: shape.sides, innerRatio: shape.innerRatio, fromCenter: d.alt, constrain: d.shift }, newId)
      if (lines.length && dist(d.start, end) > 2 * px) addLines(lines)
      setShapeEnd(null)
      setSnap(null)
      return
    }
    if (!copper && before.current && (d?.type === 'line' || d?.type === 'endpoint' || d?.type === 'control')) {
      const { lines: was, pieces: had } = before.current
      const p = useStore.getState().project
      if (p.lines !== was && p.assignments.length) {
        const assignments = keepGlass(p.assignments, had, was, p.lines, piecesOf(p).result.pieces)
        if (assignments.some((a, i) => a !== p.assignments[i])) update((x) => ({ ...x, assignments }), false)
      }
    }
    before.current = null
    // a drag becomes one timeline step (one that changed nothing is dropped)
    useStore.getState().commitPending()
    setSnap(null)
  }

  /** Commit the segment ending at the anchor just placed. */
  const finishPenPoint = (ends: boolean) => {
    if (pen.length < 2) return
    const a = pen[pen.length - 2]
    const b = pen[pen.length - 1]
    if (dist(a.p, b.p) < 0.02) {
      setPen(pen.slice(0, -1))
      return
    }
    const straight = dist(a.hOut, a.p) < 1e-9 && dist(b.hIn, b.p) < 1e-9
    addLines([straight ? { id: newId(), p0: a.p, p1: b.p } : { id: newId(), p0: a.p, c1: a.hOut, c2: b.hIn, p1: b.p }])
    setPen(ends ? [] : [b])
  }

  // ---- fingers ---------------------------------------------------------------
  // One finger works like the mouse, two pinch to zoom and move the view. The
  // first touch waits until it moves or lifts, so a pinch never draws anything.
  const latest = useRef({ move: onPointerMove, up: onPointerUp })
  useLayoutEffect(() => {
    latest.current = { move: onPointerMove, up: onPointerUp }
  })
  const start = () => {
    const e = waiting.current
    waiting.current = null
    if (e) flushSync(() => onPointerDown(e))
  }
  const down = (e: React.PointerEvent) => {
    svgRef.current!.setPointerCapture(e.pointerId)
    if (e.pointerType !== 'touch') return onPointerDown(e)
    if (e.isPrimary) fingers.current.clear()
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.current.size === 1) {
      pinch.current = null
      waiting.current = e
    } else if (fingers.current.size === 2) {
      // whatever one finger was already dragging stops here
      if (drag.current) onPointerUp()
      waiting.current = null
      const [a, b] = [...fingers.current.values()]
      const mid = toWorld({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 })
      pinch.current = { gap: Math.max(20, dist(a, b)), zoom, mid }
    }
  }
  const moveTo = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return onPointerMove(e)
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pc = pinch.current
    if (pc) {
      if (fingers.current.size !== 2) return
      const [a, b] = [...fingers.current.values()]
      const r = svgRef.current!.getBoundingClientRect()
      const z = Math.max(2, Math.min(2000, (pc.zoom * dist(a, b)) / pc.gap))
      setZoom(z)
      setPan({ x: (a.x + b.x) / 2 - r.left - pc.mid.x * z, y: (a.y + b.y) / 2 - r.top - pc.mid.y * z })
      return
    }
    const w = waiting.current
    if (w && dist({ x: w.clientX, y: w.clientY }, { x: e.clientX, y: e.clientY }) < 5) return
    start()
    latest.current.move(e)
  }
  const lift = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return onPointerUp()
    fingers.current.delete(e.pointerId)
    if (pinch.current) {
      if (!fingers.current.size) pinch.current = null
      return
    }
    if (e.type === 'pointercancel') waiting.current = null
    if (waiting.current && (draft || pen.length)) {
      // two quick taps in one place finish the line, as Esc does
      const tap = { at: { x: e.clientX, y: e.clientY }, time: e.timeStamp }
      const last = lastTap.current
      lastTap.current = tap
      if (last && tap.time - last.time < 350 && dist(last.at, tap.at) < 24) {
        waiting.current = lastTap.current = null
        setDraft(null)
        setPen([])
        return
      }
    }
    start()
    latest.current.up()
    // no finger, no pointer: nothing more is about to be put down there
    if (tool === 'text' || tool === 'fitting') setCursor(null)
  }

  // ---- render ----------------------------------------------------------------
  const cursorStyle =
    spaceDown || (drawing && tool === 'pan') || drag.current?.type === 'pan'
      ? 'grab'
      : !drawing
        ? 'pointer'
        : tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape' || tool === 'text' || (tool === 'fitting' && !(cursor && fittingAt(cursor)))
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
    const ls = shapeFromDrag(shape.kind, d.start, shapeEnd, { sides: shape.sides, innerRatio: shape.innerRatio, fromCenter: d.alt, constrain: d.shift }, () => '')
    preview = (
      <>
        {ls.map((l, i) => (
          <path key={i} className="draft" d={lineToSvgPath(l)} />
        ))}
      </>
    )
  }

  // hardware about to be put down, shown in place
  if (copper && tool === 'fitting' && cursor && !drag.current && !fittingAt(cursor))
    preview = (
      <g className="fitting-ghost">
        <FittingShapes fittings={[nextFitting(cursor).f]} px={px} />
      </g>
    )
  const placing = drawing && tool === 'text' && (cursor || !text.placed) ? nextText(cursor) : null

  if (copper && preview && tool !== 'fitting')
    preview = (
      <>
        <g className="copper-ghost" style={{ strokeWidth: Math.max(copperWidth, 2.5 * px) }}>
          {preview}
        </g>
        {preview}
      </>
    )

  // symmetry: ghost copies of whatever is being drawn (SymmetryLayer shows where they flip)
  const symOn = drawing && symmetry.mode !== 'off'
  const center = { x: W / 2, y: H / 2 }
  const ghostTransforms = symOn ? symmetryTransforms(symmetry, center).slice(1) : []

  const grid: ReactNode[] = []
  if (snapGrid && drawing && gridSize * zoom >= 6) {
    for (let x = gridSize; x < W; x += gridSize) grid.push(<line key={'x' + x} x1={x} y1={0} x2={x} y2={H} />)
    for (let y = gridSize; y < H; y += gridSize) grid.push(<line key={'y' + y} x1={0} y1={y} x2={W} y2={y} />)
  }

  const selectedFittings = copper ? fittings.filter((f) => selection.includes(f.id)) : []
  const handleR = 5 * px

  return (
    <div
      className={`canvas-wrap ${dropping ? 'dropping' : ''}`}
      ref={wrapRef}
      onDragOver={(e) => {
        if (mode !== 'draw' || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return
        setDropping(false)
      }}
      onDrop={(e) => {
        if (mode !== 'draw') return
        e.preventDefault()
        setDropping(false)
        const files = Array.from(e.dataTransfer.files)
        if (!files.length) return
        const at = toWorld(e)
        if (files.some((f) => !isProjectFile(f))) set({ tool: 'image' })
        void takeFiles(files, at).then((msg) => msg && setToast(msg))
      }}
    >
      <svg
        ref={svgRef}
        className="canvas"
        width={size.w}
        height={size.h}
        style={{ cursor: cursorStyle }}
        onPointerDown={down}
        onPointerMove={moveTo}
        onPointerUp={lift}
        onPointerCancel={lift}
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
            {grid.length > 0 && <g className="grid">{grid}</g>}
            {children}
            {project.shape?.object && <ObjectNetLayer object={project.shape.object} px={px} />}
            {drawing && (
              <>
                {copper ? (
                  <>
                    <CopperLines copper={lines as CopperLine[]} />
                    {selected.map((l) => (
                      <path key={l.id} d={lineToSvgPath(l)} className="copper-picked" />
                    ))}
                    <FittingShapes fittings={fittings} object={project.shape?.object} px={px} />
                    {selectedFittings.map((f) => {
                      const b = fittingBox(f.kind, f.size)
                      const m = 4 * px
                      return <rect key={f.id} className="fitting-picked" x={b.x0 - m} y={b.y0 - m} width={b.x1 - b.x0 + 2 * m} height={b.y1 - b.y0 + 2 * m} rx={3 * px} transform={`translate(${f.at.x} ${f.at.y}) rotate(${f.angle})`} />
                    })}
                  </>
                ) : (
                  <>
                    <CopperLines copper={project.copper ?? NO_COPPER} faint />
                    <FittingShapes fittings={fittings} object={project.shape?.object} px={px} faint />
                    <g className="lines">
                      {panel.folds.map((l) => (
                        <path key={l.id} d={lineToSvgPath(l)} className="lead fold" />
                      ))}
                      {project.lines.map((l) => (
                        <path key={l.id} d={lineToSvgPath(l)} className={selection.includes(l.id) ? 'lead selected' : 'lead'} />
                      ))}
                    </g>
                    <path className="panel-edge" d={outlineD} />
                  </>
                )}
                {handled.map((l) => (
                  <g key={l.id} className="handles">
                    {isCurve(l) && (
                      <>
                        <line x1={l.p0.x} y1={l.p0.y} x2={l.c1!.x} y2={l.c1!.y} className="handle-arm" />
                        <line x1={l.p1.x} y1={l.p1.y} x2={l.c2!.x} y2={l.c2!.y} className="handle-arm" />
                        <circle cx={l.c1!.x} cy={l.c1!.y} r={handleR} className="handle ctrl" />
                        <circle cx={l.c2!.x} cy={l.c2!.y} r={handleR} className="handle ctrl" />
                      </>
                    )}
                  </g>
                ))}
                {handled.map((l) => (
                  <g key={l.id} className="handles">
                    <rect x={l.p0.x - handleR} y={l.p0.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                    <rect x={l.p1.x - handleR} y={l.p1.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                  </g>
                ))}
                {placing && <TextGhost place={placing} outline={outlineD} reach={W + H} copper={copper ? copperWidth : null} waiting={!cursor} />}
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
                {snap && snap.kind !== 'none' && (
                  <circle cx={snap.p.x} cy={snap.p.y} r={(snap.kind === 'end' ? 7 : 5) * px} className={`snap snap-${snap.kind}`} />
                )}
              </>
            )}
            <ProblemLayer />
          </g>
        </ViewContext.Provider>
      </svg>
      <div className="canvas-status">
        {cursor ? `x ${fmtIn(cursor.x)}  y ${fmtIn(cursor.y)}` : ' '}
        <span>{Math.round((zoom / 96) * 100)}%</span>
      </div>
      {overlay}
      <ReviewCard />
      {dropping && <div className="drop-hint">Drop a picture to turn into a design or trace over, or an SVG drawing to turn into lead lines</div>}
      {toast && (
        <div className="canvas-toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {drawing && (tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape' || tool === 'image' || tool === 'text' || tool === 'fitting') && (
        <div className="canvas-hint">
          {hint(
            tool === 'text'
              ? placing
                ? ['Click where the text should go']
                : ['Type your words in the panel first']
              : tool === 'fitting'
                ? [`Click ${FITTINGS[fitting.kind].edge ? 'an edge' : 'the glass'} to add a ${fittingSize(fitting.kind, fitting.sizes[fitting.kind] ?? FITTINGS[fitting.kind].start)} ${FITTINGS[fitting.kind].label.toLowerCase()}`, 'Drag one to move it']
                : tool === 'shape'
              ? shape.kind === 'polygon' || shape.kind === 'star'
                ? ['Drag out from the centre', 'Shift for 15° steps']
                : ['Drag corner to corner', 'Shift for a square or circle', 'Alt from the centre']
              : tool === 'image'
                ? (project.traces ?? []).length
                  ? ['Drag a picture to move it, or its corner to resize it']
                  : ['Drop or paste a picture here to turn it into a design or trace over it, or an SVG drawing to turn into lines']
                : tool === 'pen'
                  ? !pen.length
                    ? ['Click for a corner, or drag for a curve']
                    : ['Click or drag the next point', 'Enter to finish', 'Alt-drag for a sharp bend']
                  : tool === 'curve'
                    ? !draft
                      ? ['Click to start a curve']
                      : [!draft.p1 ? 'Click where the curve ends' : 'Move to bend it, then click', 'Esc to stop']
                    : !draft
                      ? ['Click to start a line']
                      : ['Click where it ends', 'Esc to stop', 'Shift for 15° steps'],
          )}
        </div>
      )}
    </div>
  )
}

/** Text about to be put down: solid letters for glass, bent lines for copper. */
function TextGhost({ place, outline, reach, copper, waiting }: { place: TextPlace; outline: string; reach: number; /** width of the wire or tape, or null for glass */ copper: number | null; /** still being typed */ waiting: boolean }) {
  const { px } = useView()
  const around = useStore((s) => s.text.lead.around)
  const { layout, box: b, m } = place
  const at = `matrix(${m.join(' ')})`
  const mid = `M0 ${-reach}V${reach}`
  return (
    <g className={`text-ghost ${waiting ? 'waiting' : ''}`}>
      <clipPath id="text-clip">
        <path d={outline} />
      </clipPath>
      {copper === null ? (
        <g clipPath="url(#text-clip)">
          <g transform={at}>
            {layout.parts.map((p, i) => (
              <path key={i} className="text-fill" d={p.map((l, k) => (k ? lineToSvgPath(l).replace(/^M[^LC]*/, '') : lineToSvgPath(l))).join('') + 'Z'} />
            ))}
            {layout.lines.map((l, i) => (
              <path key={i} className="draft" d={lineToSvgPath(l)} />
            ))}
            <path className="draft" d={around === 'box' ? `M${b.x0} ${b.y0}H${b.x1}V${b.y1}H${b.x0}Z` : `M${-reach} ${b.y0}H${reach}M${-reach} ${b.y1}H${reach}`} />
          </g>
        </g>
      ) : (
        <g transform={at}>
          <g className="copper-ghost" style={{ strokeWidth: Math.max(copper, 2.5 * px) }}>
            {layout.lines.map((l, i) => (
              <path key={i} className="draft" d={lineToSvgPath(l)} />
            ))}
          </g>
        </g>
      )}
      {!waiting && place.centred.x && (
        <g clipPath="url(#text-clip)">
          <path className="centre-line" d={mid} transform={at} />
        </g>
      )}
    </g>
  )
}
