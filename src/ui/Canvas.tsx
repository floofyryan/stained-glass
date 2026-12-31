import { nearestOnEdge, outlinePath, panelOf } from '../geometry/outline'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isCurve, lineToSvgPath, nearestOnLine, quadControlThrough, quadToCubic } from '../geometry/bezier'
import { detectPieces, pieceAt, type Piece } from '../geometry/regions'
import { bendTwins, carryGlass, carryPaint, changeOf, dragAlone, dragJoint, dragLines, endTowards, keepGlass, networkOf, reshapeLines, pullEnd, restingOn, sidesOf, twinsOf, type Design, type Network, type Twin } from '../geometry/joints'
import { symmetryMaps } from '../geometry/slivers'
import { faceAt } from '../geometry/object3d'
import { StructureHint, StructureLayer } from './StructureLayer'
import { faceMarks, snapOnFace, type FaceMarks } from '../geometry/faceSnap'
import { isMotif, motifFromDrag } from '../geometry/motifs'
import { pointInPolygon } from '../geometry/polygon'
import { ObjectNetLayer } from './ObjectNetLayer'
import { applyAffine, IDENTITY, type Affine, shapeFromDrag, symmetryTransforms } from '../geometry/shapes'
import { takeFiles } from './dropIn'
import { isProjectFile } from './openFile'
import { add, dist, scale, sub } from '../geometry/vec'
import { FITTINGS, fittingBox, movedFittings, onFitting, seat, twinFittings, type FittingTwin } from '../geometry/fittings'
import type { TextPlace } from '../geometry/text'
import type { CopperLine, Fitting, FittingKind, LeadLine, Pt } from '../model/types'
import { settleText } from '../store/features'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newCopperId, newLineId, useStore } from '../store/store'
import { clipText, isLoose, pasteLines, readClipText } from '../store/arrange'
import { boxOf, linesInBox, middleOf, moveBy, sizeBy, turnBy } from '../geometry/arrange'
import type { BBox } from '../geometry/polygon'
import { catchFor, constrainAngle, joins, SNAP_NAME, snapMove, snapPoint, type Catch, type SnapResult } from './snap'
import { setFace, useFace } from '../store/faces'
import { cutAt, faceOf, facesLike, joinedTo, type Face } from '../geometry/faces'
import { shapeToSvgPath } from '../geometry/polygon'
import { ViewContext } from './viewContext'
import { TypedPoint, type Typed } from './TypedPoint'
import { angleOf, atAngle } from '../geometry/parallel'
import { parseInches } from '../model/units'
import { flushSync } from 'react-dom'
import { strokePath } from '../geometry/paint'
import { addStroke, eraseStroke } from '../store/paint'
import { PaintLayer } from './layers'
import { CopperLines } from './copperLayer'
import { FittingShapes } from './fittingLayer'
import { HangerShapes } from './HangerShapes'
import { pressedBySpace, takesLetters } from './keys'
import { ProblemLayer } from './ProblemLayer'
import { ReviewCard } from './ReviewCard'
import { TextGhost } from './TextGhost'
import { focusText, textMiddle } from './TextOptions'
import { toolHint } from './toolHint'
import { TouchBar } from './TouchBar'
import { fillAt, fillPiece } from '../store/fill'

type PenAnchor = { p: Pt; hIn: Pt; hOut: Pt }

type Draft = { kind: 'line' | 'curve'; p0: Pt; p1?: Pt } | null

type Drag =
  | { type: 'pan'; start: Pt; pan: Pt }
  | { type: 'endpoint'; net: Network; joint: number; pieces: Piece[]; /** the line to pull out with Alt */ one: { id: string; end: 'p0' | 'p1' } | null; moved: boolean }
  | { type: 'control'; id: string; which: 'c1' | 'c2'; anchor: Pt; twins: Twin[]; was: Design; partners: { id: string; which: 'c1' | 'c2'; len: number }[] }
  | { type: 'pen'; /** the path stops at this point */ ends: boolean }
  | { type: 'fitting'; id: string; grab: Pt; start: Pt; twins: FittingTwin[]; moved: boolean }
  | { type: 'line'; ids: string[]; start: Pt; net: Network; twins: Twin[]; pieces: Piece[]; moved: boolean; /** freshly pasted: catches on nothing */ loose: boolean; m: Affine; /** hardware picked with them, as it was */ fits: Fits; /** started in empty space inside the frame, so a plain click deselects */ inside?: boolean; /** a piece picked up by its middle */ face?: Face; catches?: Catch }
  | { type: 'reshape'; how: 'turn' | 'size'; ids: string[]; net: Network; twins: Twin[]; pieces: Piece[]; moved: boolean; loose: boolean; m: Affine; fits: Fits; start: Pt; box: BBox; /** the corner that stays put */ fixed: Pt }
  | { type: 'locked'; start: Pt }
  | { type: 'box'; start: Pt; add: boolean; moved: boolean }
  | { type: 'image'; id: string; start: Pt; orig: Pt; moved: boolean }
  | { type: 'image-resize'; id: string; anchor: Pt; aspect: number }
  | { type: 'shape'; start: Pt; alt: boolean; shift: boolean }
  | { type: 'paint'; erase: boolean; pts: Pt[] }
  /** a finger or stylus drawing a line in one go: letting go places the end */
  | { type: 'draw'; start: Pt; fresh: boolean; moved: boolean }
  | null

/** Hardware before a drag, and the matching pieces that move as its mirror images. */
type Fits = { own: Fitting[]; twins: FittingTwin[] }

const NO_COPPER: CopperLine[] = []
const NO_FITTINGS: Fitting[] = []

/** The parts of a pointer event that the tools use. */
type Press = { clientX: number; clientY: number; button: number; shiftKey: boolean; altKey: boolean; /** Ctrl or ⌘: no snapping */ free?: boolean }

/** how far a finger has to go before it is a drag, not a tap */
const TAP_PX = 8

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
  const [box, setBox] = useState<{ a: Pt; b: Pt } | null>(null)
  /** the selection made by clicking a corner: its lines are not a group to turn or resize */
  const [corner, setCorner] = useState<string[] | null>(null)
  /** length and angle being typed for the next point */
  const [typed, setTyped] = useState<Typed | null>(null)
  const [measured, setMeasured] = useState<{ a: Pt; b?: Pt } | null>(null)
  /** what a drag has come to so far, said by the pointer */
  const [readout, setReadout] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const drag = useRef<Drag>(null)
  const [painting, setPainting] = useState<Pt[] | null>(null)
  /** fingers on the glass; a second one turns whatever is going on into a pinch */
  const fingers = useRef(new Map<number, Pt>())
  const waiting = useRef<Press | null>(null)
  const pinch = useRef<{ d: number; mid: Pt; zoom: number; pan: Pt } | null>(null)
  const spent = useRef(false)
  const lastPress = useRef<Press | null>(null)
  /** once a stylus has been used, a finger (or the side of a hand) doesn't draw */
  const [palm, setPalm] = useState(false)
  /** where the pointer is right now, for pasting */
  const pointer = useRef<Pt | null>(null)

  const project = useStore((s) => s.project)
  const mode = useStore((s) => s.mode)
  // Draw works on the lead, Accessories on the copper over it, with the same tools
  const copper = mode === 'accessories'
  const tool = useStore((s) => (s.mode === 'accessories' ? s.accessoryTool : s.tool))
  const selection = useStore((s) => s.selection)
  const snapGrid = useStore((s) => s.snapGrid)
  const snapOn = useStore((s) => s.snapOn)
  const gridSize = useStore((s) => s.gridSize)
  const focus = useStore((s) => s.focus)
  const symmetry = useStore((s) => s.symmetry)
  const shape = useStore((s) => s.shape)
  const selectedTrace = useStore((s) => s.selectedTrace)
  const copperWidth = useStore((s) => s.copperPen[s.copperPen.kind])
  const fitting = useStore((s) => s.fitting)
  const text = useStore((s) => s.text)
  const pickedFace = useStore((s) => s.pickedFace)
  const brush = useStore((s) => s.brush)
  const pointerKind = useStore((s) => s.pointerKind)
  const reviewing = useStore((s) => !!s.review)
  const reach = pointerKind === 'touch' ? 2.2 : pointerKind === 'pen' ? 1.4 : 1
  const SNAP_PX = 13 * Math.min(reach, 1.8)
  const HIT_PX = 7 * reach
  const { update, checkpoint, set } = useStore.getState()
  // the lines being worked on
  const lines: LeadLine[] = copper ? (project.copper ?? NO_COPPER) : project.lines
  const addLines = copper ? useStore.getState().addCopper : useStore.getState().addLines
  const newId = copper ? newCopperId : newLineId
  const fittings = project.fittings ?? NO_FITTINGS
  /** Change them, as part of a drag. */
  const changeLines = (fn: (ls: LeadLine[]) => LeadLine[]) => update((p) => (copper ? { ...p, copper: fn(p.copper ?? []) as CopperLine[] } : { ...p, lines: fn(p.lines) }), false)
  const changeFittings = (fn: (f: Fitting) => Fitting) => update((p) => (p.fittings?.length ? { ...p, fittings: p.fittings.map(fn) } : p), false)
  const { pieces } = usePieces()

  const W = project.width
  const H = project.height
  const panel = panelOf(W, H, project.shape)
  const outlineD = outlinePath(panel.lines)
  const px = 1 / zoom
  const drawing = mode === 'draw' || copper

  // ---- view fitting -------------------------------------------------------
  // on a touch screen there are buttons along the bottom, and less room to waste
  const touchBar = drawing && pointerKind !== 'mouse'
  /** the view as it was last fitted, to tell whether anyone has moved it since */
  const fitted = useRef<{ z: number; x: number; y: number } | null>(null)
  const fit = useCallback(() => {
    const small = Math.min(size.w, size.h) < 480
    const side = small ? 24 : 48
    const top = small ? (drawing ? 42 : 24) : 48
    const foot = touchBar ? 66 : top
    const z = Math.max(2, Math.min((size.w - side * 2) / W, (size.h - top - foot) / H))
    const p = { x: (size.w - W * z) / 2, y: top + (size.h - top - foot - H * z) / 2 }
    fitted.current = { z, ...p }
    setZoom(z)
    setPan(p)
  }, [size.w, size.h, W, H, drawing, touchBar])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // when the canvas changes size (window resized, options opened, 3D view docked) a fitted view is fitted
  // again; otherwise the middle of the view stays in the middle
  const lastSize = useRef({ w: 0, h: 0 })
  useEffect(() => {
    const prev = lastSize.current
    lastSize.current = { w: size.w, h: size.h }
    if (!(prev.w > 0) || (prev.w === size.w && prev.h === size.h)) return
    const was = fitted.current
    if (was && was.z === zoom && was.x === pan.x && was.y === pan.y) fit()
    else setPan((p) => ({ x: p.x + (size.w - prev.w) / 2, y: p.y + (size.h - prev.h) / 2 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        setTyped(null)
        setMeasured(null)
        setDraft(null)
        setPen([])
        if (drag.current?.type === 'shape') {
          drag.current = null
          setShapeEnd(null)
          setReadout(null)
        }
        const t = e.target as HTMLElement
        if (e.key === 'Escape' && !drag.current && !t.closest?.('input, textarea, select, [role="dialog"], .modal') && !document.querySelector('.modal-backdrop')) useStore.getState().set({ selection: [] })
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
    setTyped(null)
    setMeasured(null)
    useStore.getState().set({ held: { shift: false, alt: false, step: false } })
  }, [tool, mode])

  // copied lines go to the system clipboard too, so they can be pasted in another tab
  useEffect(() => {
    if (mode !== 'draw') return
    const onCopy = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement
      const { clip } = useStore.getState()
      if (!clip || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || window.getSelection()?.toString()) return
      e.clipboardData?.setData('text/plain', clipText(clip))
      e.preventDefault()
    }
    window.addEventListener('copy', onCopy)
    window.addEventListener('cut', onCopy)
    return () => {
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('cut', onCopy)
    }
  }, [mode])

  // paste a picture, SVG or copied lines from the clipboard while drawing
  useEffect(() => {
    if (mode !== 'draw') return
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (!files.length) {
        if (t.closest?.('[role="dialog"], .modal')) return
        const clip = readClipText(e.clipboardData?.getData('text/plain') ?? '')
        const st = useStore.getState()
        // the same lines as were copied here
        const same = clip && st.clip && clipText(clip) === clipText(st.clip)
        if (clip && !same) st.set({ clip })
        pasteLines(pointer.current, same ? st.clip : clip ?? st.clip)
        return
      }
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

  const drawnShape = (a: Pt, b: Pt, fromCenter: boolean, constrain: boolean, id: () => string) =>
    isMotif(shape.kind) ? motifFromDrag(shape.kind, a, b, shape.motif, constrain, id) : shapeFromDrag(shape.kind, a, b, { sides: shape.sides, innerRatio: shape.innerRatio, fromCenter, constrain }, id)

  // ---- snapping -------------------------------------------------------------
  const free = useRef(false)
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
    if (!snapOn || free.current) return { p: shiftFrom ? constrainAngle(shiftFrom, p) : p, kind: 'none' }
    const from = draft ? [draft.p0] : pen.map((a) => a.p)
    const align = [...from, ...(copper ? lines : []).flatMap((l) => [l.p0, l.p1]), ...project.lines.flatMap((l) => [l.p0, l.p1]), ...panel.lines.map((l) => l.p0)].filter((q) => !exclude?.some((o) => dist(o, q) < 0.03))
    const s = snapPoint(p, {
      lines: [...(copper ? lines : []), ...panel.folds, ...project.lines],
      width: W,
      height: H,
      border: panel.lines,
      radius: SNAP_PX * px,
      grid: snapGrid ? gridSize : undefined,
      exclude,
      excludeLines,
      fine: { align: shiftFrom ? [] : align, middle: !project.shape?.object },
    })
    if (s.kind === 'line' || s.kind === 'border' || !joins(s.kind)) {
      // the middles of shapes and faces, and in line with them
      const m = snapOnFace(p, marksAt(p, excludeLines), SNAP_PX * px)
      if (m.kind === 'end') return { p: m.p, kind: m.label?.startsWith('middle') ? 'mid' : 'centre', label: m.label && m.label[0].toUpperCase() + m.label.slice(1) }
      if (m.guides.length && !shiftFrom && (s.kind === 'none' || s.kind === 'grid')) return { p: m.p, kind: 'align', guides: m.guides }
    }
    if (shiftFrom && !joins(s.kind)) return { p: constrainAngle(shiftFrom, p), kind: 'none' }
    return s
  }

  const isLocked = (id: string) => !copper && !!project.locked?.includes(id)
  const twinsFor = (n: Network, ids: string[]) => twinsOf(n, ids, maps).filter((t) => !isLocked(t.id))
  const LOCKED = 'Those lines are locked. Press K to unlock them.'
  /** where symmetry repeats whatever is at a point */
  const maps = (at: Pt) => symmetryMaps(at, symmetry, panel)
  /** a joint on a mirror line stays on it, and one brought close to its own mirror image meets it */
  const onAxis = (p: Pt, origin: Pt) => {
    const own = maps(origin).slice(1).filter((m) => dist(applyAffine(m, origin), origin) < 0.03 || dist(applyAffine(m, p), p) < SNAP_PX * px * 1.5)
    const ps = [p, ...own.map((m) => applyAffine(m, p))]
    return { x: ps.reduce((t, q) => t + q.x, 0) / ps.length, y: ps.reduce((t, q) => t + q.y, 0) / ps.length }
  }

  const hitLine = (p: Pt): LeadLine | null => {
    let best: LeadLine | null = null
    // under a finger, leave room between the lines of a small piece to pick up the piece
    let bestD = HIT_PX * px * (pointerKind === 'touch' ? 0.65 : 1)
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
    const near = SNAP_PX * 1.3 * px
    const s = doSnap(p)
    const offEdge = (q: Pt) => Math.min(nearestOnEdge(panel, q).d, ...panel.folds.map((l) => nearestOnLine(l, q).d))
    const edgy = FITTINGS[kind].edge && offEdge(s.p) > 1e-3 && offEdge(p) <= near
    return { ...seat(kind, size, edgy ? p : s.p, panel, near, angle), s: edgy ? { p, kind: 'none' } : s }
  }
  const nextFitting = (p: Pt): { f: Fitting; s: SnapResult } => {
    const { kind } = fitting
    const size = fitting.sizes[kind] ?? FITTINGS[kind].start
    const { s, ...at } = land(kind, size, p, 0)
    return { f: { id: '', kind, size, ...at, ...(kind === 'gem' ? { color: fitting.color } : {}) }, s }
  }
  /** Text keeps its letters: it has no handles to bend them by. */
  const groupOf = (l: LeadLine) => (l as CopperLine).group
  const fittingAt = (p: Pt) => (copper ? [...fittings].reverse().find((f) => onFitting(f, p, 3 * reach * px)) : undefined)
  const twinsOfFittings = (own: Fitting[]) => twinFittings(own, fittings, symmetry, panel, project.shape?.object)
  const fitsIn = (ids: string[]): Fits => {
    const own = copper ? fittings.filter((f) => ids.includes(f.id)) : []
    return { own, twins: twinsOfFittings(own) }
  }
  /** Hardware taken along by a map, matching pieces the matching way. */
  const carryFits = (fits: Fits, m: Affine) => {
    if (!fits.own.length) return
    const now = new Map(movedFittings(fits.own, m).map((f) => [f.id, f]))
    for (const t of fits.twins) now.set(t.id, t.follow(now.get(t.from)!))
    changeFittings((f) => now.get(f.id) ?? f)
  }
  const selected = lines.filter((l) => selection.includes(l.id))
  const handled = selected.filter((l) => !groupOf(l))
  /** The text, where it would go for a pointer here (or in the middle, while it is being typed). */
  const nextText = (p: Pt | null): TextPlace | null => settleText(project, useStore.getState().textAt(p ?? textMiddle(project, pickedFace)), p ? SNAP_PX * px : 0)

  const faceHere = (p: Pt): Face | null => {
    if (copper) return null
    const pc = pieceAt(pieces, p)
    return pc ? faceOf(pc, project.lines) : null
  }
  const chosenFace = useFace()
  const picked = !!chosenFace

  /** the frame round several selected lines (not the ones that merely meet at the corner just clicked) */
  const frame = useMemo(() => {
    if (!drawing || tool !== 'select' || selection.length < 2 || selection === corner) return null
    const ls = lines.filter((l) => selection.includes(l.id))
    return ls.length < 2 ? null : boxOf(ls)
  }, [drawing, tool, selection, corner, lines])
  const FRAME_PAD = 14
  const grips = frame && {
    corners: [
      { x: frame.minX - FRAME_PAD * px, y: frame.minY - FRAME_PAD * px },
      { x: frame.maxX + FRAME_PAD * px, y: frame.minY - FRAME_PAD * px },
      { x: frame.maxX + FRAME_PAD * px, y: frame.maxY + FRAME_PAD * px },
      { x: frame.minX - FRAME_PAD * px, y: frame.maxY + FRAME_PAD * px },
    ],
    turn: { x: (frame.minX + frame.maxX) / 2, y: frame.minY - (FRAME_PAD + 22) * px },
  }

  const fill = useStore((s) => s.fill)
  const ghost = useStore((s) => s.ghost)
  const under = drawing && tool === 'fill' && cursor ? pieceAt(pieces, cursor) : undefined
  // rays follow the pointer; the other patterns stay put within a piece
  const aim = under && (fill.kind === 'ray' && fill.from === 'click' ? cursor : under.label)
  const fillGhost = useMemo(
    () => (aim ? fillAt(aim, () => '').flatMap((a) => a.lines) : []),
    // what fillAt reads from the store
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aim?.x, aim?.y, fill, symmetry, project.lines, project.shape, W, H],
  )

  /** the point the next one is measured from, while drawing lines */
  const base = !drawing ? null : tool === 'pen' ? (pen.length ? pen[pen.length - 1].p : null) : (tool === 'line' || tool === 'curve') && draft && !draft.p1 ? draft.p0 : null
  /** where the typed length and angle lead; the pointer gives whatever isn't typed */
  const typedAt = (() => {
    if (!typed || !base) return null
    const toward = cursor && dist(cursor, base) > 1e-6 ? sub(snap?.p ?? cursor, base) : { x: 1, y: 0 }
    const length = typed.length.trim() ? parseInches(typed.length) : Math.hypot(toward.x, toward.y)
    const angle = typed.angle.trim() ? Number(typed.angle.replace('°', '')) : null
    if (!length || length <= 0 || length > 500 || (angle !== null && !Number.isFinite(angle))) return null
    const way = angle === null ? scale(toward, 1 / Math.hypot(toward.x, toward.y)) : atAngle(angle)
    return add(base, scale(way, length))
  })()
  // a number typed while a line is being drawn is its length, not a step to go to
  const canType = !!base && !typed
  useEffect(() => {
    if (!canType) return
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (!/^[0-9.]$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || document.querySelector('.modal-backdrop, .cmdk')) return
      e.preventDefault()
      e.stopPropagation()
      setTyped({ length: e.key, angle: '' })
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [canType])
  const placeTyped = () => {
    if (!typedAt || !base) return
    // exactly on other lead when it is as good as there
    const s = snapPoint(typedAt, { lines: [...(copper ? lines : []), ...panel.folds, ...project.lines], width: W, height: H, border: panel.lines, radius: 0.02 })
    const closes = copper && tool === 'pen' ? stopsCopper(s) : joins(s.kind)
    setTyped(null)
    if (dist(base, s.p) < 0.02) return
    if (tool === 'curve') return setDraft({ kind: 'curve', p0: base, p1: s.p })
    const last = pen[pen.length - 1]
    const bent = tool === 'pen' && dist(last.hOut, last.p) > 1e-9
    addLines([{ id: newId(), p0: base, p1: s.p, ...(bent ? { c1: last.hOut, c2: s.p } : {}) }])
    if (tool === 'pen') setPen(closes ? [] : [{ p: s.p, hIn: s.p, hOut: s.p }])
    else setDraft(closes ? null : { kind: 'line', p0: s.p })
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
  /** Copper runs over the lead and on; only the edge, or other copper, stops it. */
  const stopsCopper = (s: SnapResult) => s.kind === 'border' || (joins(s.kind) && (!s.lineId || lines.some((l) => l.id === s.lineId)))
  /** Has the line just drawn ended on another one, its own mirrored copy included? Then it is finished. */
  const meetsLine = (p: Pt, id: string) => {
    const pr = useStore.getState().project
    return [...pr.lines, ...(copper ? (pr.copper ?? []) : [])].some((l) => l.id !== id && nearestOnLine(l, p).d < 1e-3)
  }

  // ---- pointer handling ----------------------------------------------------
  /** What is joined to what. Copper lies on top, so only copper holds copper; text keeps its letters. */
  const net = () => (copper ? networkOf(lines, [], [], lines.filter(groupOf).map((l) => l.id)) : networkOf(project.lines, [...panel.lines, ...panel.folds], project.locked))
  const startMove = (all: string[], p: Pt, inside = false) => {
    const ids = lines.filter((l) => all.includes(l.id) && !isLocked(l.id)).map((l) => l.id)
    const fits = fitsIn(all)
    if (!ids.length && !fits.own.length) {
      drag.current = { type: 'locked', start: p }
      return
    }
    const n = net()
    checkpoint(isLoose(ids) ? { label: 'Moved pasted lines', kind: 'move' } : undefined)
    drag.current = { type: 'line', ids, start: p, net: n, twins: twinsFor(n, ids), pieces, moved: false, loose: isLoose(ids), m: IDENTITY, fits, inside }
  }
  /** Pick a fitting up, ready to be moved. */
  const grabFitting = (f: Fitting, p: Pt, more: boolean) => {
    const next = more ? (selection.includes(f.id) ? selection.filter((x) => x !== f.id) : [...selection, f.id]) : selection.includes(f.id) ? selection : [f.id]
    set({ selection: next, ...(more ? {} : { fitting: { ...fitting, kind: f.kind } }) })
    if (next.length > 1 && next.includes(f.id)) return startMove(next, p)
    checkpoint({ label: `Moved ${FITTINGS[f.kind].label.toLowerCase()}`, kind: 'fitting' })
    drag.current = { type: 'fitting', id: f.id, grab: sub(f.at, p), start: p, twins: twinsOfFittings([f]), moved: false }
  }

  const press = (e: Press) => {
    free.current = !!e.free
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
    if (tool === 'paint') {
      const erase = brush.erase || e.button === 5
      drag.current = { type: 'paint', erase, pts: [p] }
      if (erase) {
        checkpoint({ label: 'Erased painted details', kind: 'delete' })
        eraseStroke(p, HIT_PX * px)
      } else setPainting([p])
      return
    }
    if (tool === 'measure') {
      const q = doSnap(p, undefined, e.shiftKey && measured && !measured.b ? measured.a : undefined).p
      setMeasured(measured && !measured.b ? { a: measured.a, b: q } : { a: q })
      return
    }
    setTyped(null)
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
    if (tool === 'fill') {
      if (!fillPiece(p)) setToast(pieceAt(pieces, p) ? 'Nothing to draw there: the pattern is bigger than the piece, or far too small. Change its size on the right.' : 'Click inside the panel to fill a piece.')
      return
    }
    if (tool === 'select') {
      // the nearest joint (dragging it moves every line that meets there)
      let endHit: Pt | null = null
      let endOf = ''
      let bestD = HIT_PX * px * 1.2
      for (const l of lines.filter((x) => !groupOf(x)))
        for (const q of [l.p0, l.p1]) {
          const d = dist(q, p)
          if (d < bestD) {
            bestD = d
            endHit = q
            endOf = l.id
          }
        }
      if (frame && grips) {
        const k = grips.corners.findIndex((c) => dist(c, p) < HIT_PX * px * 1.4)
        const turning = dist(grips.turn, p) < HIT_PX * px * 1.6
        if (k >= 0 || turning) {
          const ids = selection.filter((id) => !isLocked(id))
          if (!ids.length) return setToast(LOCKED)
          const n = net()
          checkpoint({ label: `${turning ? 'Turned' : 'Resized'} ${copper ? 'copper' : 'lines'}`, kind: 'move' })
          const fixed = [
            { x: frame.maxX, y: frame.maxY },
            { x: frame.minX, y: frame.maxY },
            { x: frame.minX, y: frame.minY },
            { x: frame.maxX, y: frame.minY },
          ][Math.max(0, k)]
          drag.current = { type: 'reshape', how: turning ? 'turn' : 'size', ids, net: n, twins: twinsFor(n, ids), pieces, moved: false, loose: isLoose(ids), m: IDENTITY, fits: fitsIn(selection), start: p, box: frame, fixed }
          return
        }
      }
      // a joint on show always wins over a handle beside it; any other, when it is the nearer
      const shown = !!endHit && handled.some((l) => dist(l.p0, endHit!) < 1e-6 || dist(l.p1, endHit!) < 1e-6)
      // control handles of selected curves
      for (const l of frame || shown ? [] : handled) {
        const { id } = l
        if (isCurve(l) && !isLocked(id))
          for (const which of ['c1', 'c2'] as const)
            if (dist(l[which]!, p) < Math.min(HIT_PX * px * 1.2, endHit ? bestD : Infinity)) {
              checkpoint({ label: 'Reshaped curve', kind: 'move' })
              const anchor = which === 'c1' ? l.p0 : l.p1
              const dirMine = sub(l[which]!, anchor)
              // handles on other curves at the same joint that are aligned (smooth) stay aligned
              const partners: { id: string; which: 'c1' | 'c2'; len: number }[] = []
              for (const o of lines) {
                if (o.id === l.id || !isCurve(o) || isLocked(o.id)) continue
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
              drag.current = { type: 'control', id, which, anchor, partners, was: { pieces, lines }, twins: twinsFor(net(), [id, ...partners.map((q) => q.id)]) }
              return
            }
      }
      const fit = fittingAt(p)
      if (fit) return grabFitting(fit, p, e.shiftKey)
      // several lines in a frame move as one, wherever they are picked up
      if (endHit && frame && !e.shiftKey && selection.includes(endOf)) return startMove(selection, p)
      if (endHit) {
        const n = net()
        const joint = n.joints.findIndex((j) => j.ends.some((r) => n.byId.get(r.id)![r.end] === endHit))
        const refs = n.joints[joint].ends
        checkpoint({ label: refs.length > 1 ? 'Moved a joint' : 'Moved a line end', kind: 'move' })
        drag.current = { type: 'endpoint', net: n, joint, pieces, one: (selection.length === 1 && refs.find((r) => r.id === selection[0])) || null, moved: false }
        if (!e.shiftKey && !(e.altKey && drag.current.one)) {
          const ids = [...new Set(refs.map((r) => r.id))]
          setCorner(ids)
          set({ selection: ids })
        }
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
        startMove(next.includes(l.id) ? next : own, p)
        return
      }
      const f = e.shiftKey ? null : faceHere(p)
      const inFrame = !!frame && !e.shiftKey && p.x > frame.minX && p.x < frame.maxX && p.y > frame.minY && p.y < frame.maxY
      // a group chosen some other way moves as a whole
      if (inFrame && !picked && (!f || f.ids.some((id) => selection.includes(id)))) return startMove(selection, p, true)
      if (f) {
        const ids = f.ids.filter((id) => !isLocked(id))
        const sel = f.cuts.length ? [] : ids
        const loose = isLoose(ids)
        set({ selection: sel })
        setFace({ at: p, sel })
        if (!ids.length) {
          drag.current = { type: 'locked', start: p }
          return
        }
        const n = net()
        checkpoint({ label: 'Moved a piece', kind: 'move' })
        drag.current = { type: 'line', ids, start: p, net: n, twins: twinsFor(n, ids), pieces, moved: false, loose, m: IDENTITY, fits: { own: [], twins: [] }, face: f }
        return
      }
      drag.current = { type: 'box', start: p, add: e.shiftKey, moved: false }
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
      drag.current = { type: 'pen', ends: copper ? stopsCopper(s) : joins(s.kind) }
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
        const closes = joins(s.kind) || meetsLine(end, id)
        setDraft(closes ? null : { kind: 'line', p0: end })
        return
      }
      // curve, third click sets the bend
      const c = quadControlThrough(draft.p0, draft.p1, p)
      const { c1, c2 } = quadToCubic(draft.p0, c, draft.p1)
      const id = newId()
      addLines([{ id, p0: draft.p0, p1: draft.p1, c1, c2 }])
      const closes = joins(doSnap(draft.p1).kind) || meetsLine(draft.p1, id)
      setDraft(closes ? null : { kind: 'curve', p0: draft.p1 })
    }
  }

  /** As a piece starts to move, lines running on past it are cut at its corners, so the rest of them stays. */
  const liftFace = (d: Extract<Drag, { type: 'line' }>, f: Face) => {
    const twins = facesLike(f, d.pieces, d.net.lines, maps(f.piece.label).slice(1).map((m) => applyAffine(m, f.piece.label)))
    const at = [f, ...twins].flatMap((x) => x.cuts)
    if (!at.length) return
    const lines = cutAt(d.net.lines, at, project.locked ?? [], newLineId)
    // by itself first, so whatever follows these lines finds the parts where the whole was
    update((pr) => ({ ...pr, lines }), false)
    d.net = networkOf(lines, [...panel.lines, ...panel.folds], project.locked)
    d.ids = (faceOf(f.piece, lines)?.ids ?? []).filter((id) => !isLocked(id))
    d.twins = twinsFor(d.net, d.ids)
    set({ selection: d.ids })
  }

  const move = (e: Press) => {
    free.current = !!e.free
    const p = toWorld(e)
    setCursor(p)
    pointer.current = p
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
    if (d?.type === 'paint') {
      if (d.erase) eraseStroke(p, HIT_PX * px)
      else if (dist(p, d.pts[d.pts.length - 1]) > 1.5 * px) {
        d.pts = e.shiftKey ? [d.pts[0], p] : [...d.pts, p]
        setPainting(d.pts)
      }
      return
    }
    if (d?.type === 'draw' && dist({ x: e.clientX, y: e.clientY }, d.start) > TAP_PX) d.moved = true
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
      const ls = drawnShape(d.start, s.p, d.alt, d.shift, () => '')
      const b = ls.length ? boxOf(ls) : null
      setReadout(b && `${fmtIn(b.maxX - b.minX)} × ${fmtIn(b.maxY - b.minY)}`)
      return
    }
    if (d?.type === 'locked') {
      if (dist(p, d.start) > 6 * px) {
        drag.current = null
        setToast(LOCKED)
      }
      return
    }
    if (d?.type === 'box') {
      if (!d.moved && dist(p, d.start) < 3 * px) return
      d.moved = true
      setBox({ a: d.start, b: p })
      return
    }
    if (d?.type === 'reshape') {
      if (!d.moved && dist(p, d.start) < 3 * px) return
      d.moved = true
      const c = middleOf(d.box)
      if (d.how === 'turn') {
        const a = (q: Pt) => (Math.atan2(q.y - c.y, q.x - c.x) * 180) / Math.PI
        let deg = a(p) - a(d.start)
        if (e.shiftKey || useStore.getState().held.step) deg = Math.round(deg / 15) * 15
        // square on and halfway are easy to hit
        else if (snapOn && !e.free && Math.abs(deg - Math.round(deg / 45) * 45) < 2.5) deg = Math.round(deg / 45) * 45
        deg = Math.round((((deg + 540) % 360) - 180) * 10) / 10
        d.m = turnBy(deg, c)
        setReadout(`${deg}°`)
      } else {
        const [w, h] = [d.box.maxX - d.box.minX, d.box.maxY - d.box.minY]
        const from = sub(d.start, d.fixed)
        const to = sub(p, d.fixed)
        const least = (s: number, full: number) => Math.max(s, 0.1 / Math.max(full, 0.1))
        const f = (from.x * to.x + from.y * to.y) / (from.x ** 2 + from.y ** 2)
        const sx = w < 1e-6 ? 1 : least(e.shiftKey ? to.x / from.x : f, w)
        const sy = h < 1e-6 ? 1 : least(e.shiftKey ? to.y / from.y : f, h)
        d.m = sizeBy(sx, sy, d.fixed)
        setReadout(`${fmtIn(w * sx)} × ${fmtIn(h * sy)}`)
      }
      changeLines(() => reshapeLines(d.net, changeOf(d.ids, d.m, d.twins), e.altKey || d.loose))
      carryFits(d.fits, d.m)
      return
    }
    if (d?.type === 'endpoint') {
      const origin = d.net.joints[d.joint].p
      if (!d.moved && dist(p, origin) < 3 * px) return
      if (!d.moved && d.net.pinned.has(d.joint) && !(e.altKey && !isLocked((d.one ?? endTowards(d.net, d.joint, sub(p, origin))).id))) {
        drag.current = null
        setToast(LOCKED)
        return
      }
      d.moved = true
      const say = (lines: LeadLine[], ids: string[]) => {
        const now = lines.filter((l) => ids.includes(l.id) && !isCurve(l))
        setReadout(now.length && now.length <= 3 ? now.map((l) => fmtIn(dist(l.p0, l.p1))).join(' · ') : null)
        return lines
      }
      if (e.altKey) {
        // one line comes out of the joint; the rest stay as they were
        const one = (d.one ??= endTowards(d.net, d.joint, sub(p, origin)))
        if (isLocked(one.id)) return
        const s = doSnap(p, [origin], undefined, new Set([one.id]))
        setSnap(s)
        changeLines(() => say(pullEnd(d.net.lines, one.id, one.end, s.p, twinsFor(d.net, [one.id])), [one.id]))
        return
      }
      const spots = maps(origin).map((m) => applyAffine(m, origin))
      const ids = d.net.joints.flatMap((j, k) => (k === d.joint || spots.some((q) => dist(q, j.p) < 0.03) ? j.ends.map((r) => r.id) : []))
      const s = doSnap(onAxis(p, origin), [origin], undefined, new Set([...ids, ...restingOn(d.net, ids)]))
      setSnap(s)
      changeLines(() => say(dragJoint(d.net, d.joint, s.p, maps), d.net.joints[d.joint].ends.map((r) => r.id)))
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
      changeLines((ls) =>
        bendTwins(
          ls.map((l) => {
            if (l.id === d.id) return { ...l, [d.which]: p }
            const partner = !e.altKey && lv > 1e-9 ? d.partners.find((q) => q.id === l.id) : undefined
            if (!partner) return l
            return { ...l, [partner.which]: { x: d.anchor.x - (v.x / lv) * partner.len, y: d.anchor.y - (v.y / lv) * partner.len } }
          }),
          d.twins,
        ),
      )
      return
    }
    if (d?.type === 'line') {
      let delta = sub(p, d.start)
      if (!d.moved && Math.hypot(delta.x, delta.y) < 3 * px) return
      if (!d.moved && d.face) liftFace(d, d.face)
      d.moved = true
      const alone = e.altKey || d.loose
      if (snapOn && !e.free && d.ids.length) {
        // copper catches on the lead under it as well
        d.catches ??= catchFor(d.net, d.ids, d.twins.map((t) => t.id), panel.lines, { w: W, h: H }, boxOf(d.net.lines.filter((l) => d.ids.includes(l.id))), alone, copper ? [...panel.folds, ...project.lines] : [])
        const s = snapMove(delta, d.catches, SNAP_PX * px, snapGrid ? gridSize : undefined)
        delta = s.by
        setSnap(s.snap)
      } else setSnap(null)
      d.m = moveBy(delta)
      if (d.face) setFace({ at: add(d.start, delta), sel: useStore.getState().selection })
      setReadout(`${fmtIn(Math.abs(delta.x))} ${delta.x < 0 ? 'left' : 'right'}, ${fmtIn(Math.abs(delta.y))} ${delta.y < 0 ? 'up' : 'down'}`)
      // Alt: only these lines, leaving everything they touch where it is
      changeLines(() => (alone ? dragAlone(d.net.lines, d.ids, delta, d.twins) : dragLines(d.net, d.ids, delta, d.twins)))
      carryFits(d.fits, d.m)
      return
    }
    if (d?.type === 'fitting') {
      if (!d.moved && dist(p, d.start) < 3 * px) return
      d.moved = true
      const f = fittings.find((x) => x.id === d.id)
      if (!f) return
      const { s, ...at } = land(f.kind, f.size, add(p, d.grab), f.angle)
      setSnap(s)
      const one = { ...f, ...at }
      changeFittings((x) => (x.id === d.id ? one : (d.twins.find((t) => t.id === x.id)?.follow(one) ?? x)))
      return
    }
    if (drawing && tool === 'pen') {
      setSnap(pen.length >= 2 && dist(pen[0].p, p) < SNAP_PX * px ? { p: pen[0].p, kind: 'end' } : doSnap(p))
    } else if (drawing && tool === 'measure') {
      setSnap(doSnap(p, undefined, e.shiftKey && measured && !measured.b ? measured.a : undefined))
    } else if (drawing && (tool === 'line' || tool === 'curve')) {
      if (draft?.kind === 'curve' && draft.p1) setSnap(null)
      else setSnap(doSnap(p, undefined, e.shiftKey && draft ? draft.p0 : undefined))
    } else if (drawing && tool === 'fitting') setSnap(fittingAt(p) ? null : nextFitting(p).s)
    else setSnap(null)
  }

  const piecesNow = (ls: LeadLine[]) => detectPieces(W, H, panel.folds.length ? [...panel.folds, ...ls] : ls, panel.rect ? {} : { outline: panel.lines }).pieces

  const release = () => {
    const d = drag.current
    drag.current = null
    if (d?.type === 'paint') {
      if (!d.erase) addStroke(d.pts, brush.width, px)
      setPainting(null)
      useStore.getState().commitPending()
      return
    }
    if (d?.type === 'pen') {
      finishPenPoint(d.ends)
      setSnap(null)
      return
    }
    if (d?.type === 'shape') {
      setReadout(null)
      const end = shapeEnd ?? d.start
      const drawn = drawnShape(d.start, end, d.alt, d.shift, newId)
      if (drawn.length && dist(d.start, end) > 2 * px) addLines(drawn)
      setShapeEnd(null)
      setSnap(null)
      return
    }
    if (d?.type === 'box') {
      if (d.moved && box) {
        let ids = linesInBox(lines, box.a, box.b).filter((id) => !isLocked(id))
        if (copper) {
          // whole words, and hardware too
          const words = new Set(lines.flatMap((l) => (ids.includes(l.id) ? (groupOf(l) ?? []) : [])))
          const [lo, hi] = [{ x: Math.min(box.a.x, box.b.x), y: Math.min(box.a.y, box.b.y) }, { x: Math.max(box.a.x, box.b.x), y: Math.max(box.a.y, box.b.y) }]
          ids = [...lines.filter((l) => ids.includes(l.id) || words.has(groupOf(l) ?? '')).map((l) => l.id), ...fittings.filter((f) => f.at.x >= lo.x && f.at.x <= hi.x && f.at.y >= lo.y && f.at.y <= hi.y).map((f) => f.id)]
        }
        set({ selection: d.add ? [...new Set([...selection, ...ids])] : ids })
      } else if (!d.add) set({ selection: [] })
      else {
        const f = faceHere(d.start)
        if (f && !f.cuts.length) set({ selection: [...new Set([...selection, ...f.ids.filter((id) => !isLocked(id))])] })
      }
      setBox(null)
      return
    }
    setReadout(null)
    if (d?.type === 'line' && d.inside && !d.moved) {
      const f = faceHere(d.start)
      const sel = !f || f.cuts.length ? [] : f.ids.filter((id) => !isLocked(id))
      set({ selection: sel })
      setFace(f && { at: d.start, sel })
    }
    if (d?.type === 'control' && !copper)
      update((pr) => (pr.lines === d.was.lines ? pr : { ...pr, assignments: keepGlass(pr.assignments, d.was, { pieces: piecesNow(pr.lines), lines: pr.lines }) }), false)
    if (!copper && (d?.type === 'line' || d?.type === 'endpoint' || d?.type === 'reshape') && d.moved)
      update((pr) => {
        const now = piecesNow(pr.lines)
        if (d.type === 'line' && d.face) {
          const mine = now.find((q) => {
            const s = sidesOf(q, pr.lines)
            return s.size === sidesOf(d.face!.piece, d.net.lines).size && [...s].every((id) => d.ids.includes(id) || isLocked(id))
          })
          if (mine) setFace({ at: mine.label, sel: useStore.getState().selection })
        }
        const [before, after] = [{ pieces: d.pieces, lines: d.net.lines }, { pieces: now, lines: pr.lines }]
        return { ...pr, assignments: d.type === 'endpoint' ? keepGlass(pr.assignments, before, after) : carryGlass(pr.assignments, before, after, changeOf(d.ids, d.m, d.twins)), ...(pr.paint && d.type !== 'endpoint' ? { paint: carryPaint(pr.paint, before, changeOf(d.ids, d.m, d.twins)) } : {}) }
      }, false)
    // a drag becomes one timeline step (one that changed nothing is dropped)
    useStore.getState().commitPending()
    setSnap(null)
  }

  /** Drop whatever is under way, putting back anything it moved. */
  const cancel = () => {
    const d = drag.current
    drag.current = null
    if (d?.type === 'draw' && d.fresh) {
      setDraft(null)
      setMeasured(null)
    }
    if (d?.type === 'pen') setPen(pen.slice(0, -1))
    if (d) {
      useStore.getState().cancelPending()
      if (d.type === 'line' && d.face) set({ selection: [] })
    }
    setPainting(null)
    setShapeEnd(null)
    setBox(null)
    setReadout(null)
    setSnap(null)
  }

  // A finger's press waits until it is plainly a tap or a drag, so that a second
  // finger can still make it a pinch. The handlers are reached through a ref
  // because one touch event can run several, each needing what the last one set.
  const on = useRef({ press, move, release, cancel })
  useLayoutEffect(() => {
    on.current = { press, move, release, cancel }
  })
  const run = (f: () => void) => flushSync(f)

  const halfDrawn = tool === 'measure' ? !!measured && !measured.b : !!draft
  /** Start with a finger or stylus. Lines are drawn by dragging, and the end goes down on letting go. */
  const begin = (e: Press) => {
    const at = { x: e.clientX, y: e.clientY }
    if (drawing && e.button === 0 && !spaceDown && (tool === 'line' || tool === 'curve' || tool === 'measure')) {
      const fresh = !halfDrawn
      if (fresh) run(() => on.current.press(e))
      else run(() => on.current.move(e))
      drag.current = { type: 'draw', start: at, fresh, moved: false }
    } else run(() => on.current.press(e))
  }
  const finish = () => {
    const d = drag.current
    if (d?.type !== 'draw') return run(() => on.current.release())
    drag.current = null
    if (d.moved || !d.fresh) run(() => on.current.press(lastPress.current!))
    // a line drawn in one go stands alone; tapped ends carry on from each other
    if (d.moved && (tool === 'line' || draft?.p1)) setDraft(null)
    setSnap(null)
  }

  const pressOf = (e: React.PointerEvent): Press => {
    const { held } = useStore.getState()
    return { clientX: e.clientX, clientY: e.clientY, button: e.button, shiftKey: e.shiftKey || held.shift, altKey: e.altKey || held.alt, free: e.ctrlKey || e.metaKey }
  }
  const screenPoint = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const startPinch = () => {
    const [a, b] = [...fingers.current.values()]
    pinch.current = { d: Math.max(20, dist(a, b)), mid: scale(add(a, b), 0.5), zoom, pan }
    waiting.current = null
    run(() => on.current.cancel())
  }

  const onPointerDown = (e: React.PointerEvent) => {
    svgRef.current!.setPointerCapture(e.pointerId)
    const kind = e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse'
    const ev = pressOf(e)
    lastPress.current = ev
    if (kind === 'touch') {
      // a hand resting on the glass while the stylus draws
      if (drag.current && !fingers.current.size) return
      fingers.current.set(e.pointerId, screenPoint(e))
      if (fingers.current.size === 2) return startPinch()
      if (fingers.current.size > 2 || spent.current) return
      if (pointerKind !== 'touch') run(() => set({ pointerKind: 'touch' }))
      waiting.current = ev
      return
    }
    if (kind === 'pen') {
      fingers.current.clear()
      waiting.current = null
      pinch.current = null
      if (drag.current) run(() => on.current.cancel())
      if (!palm && drawing) setPalm(true)
      if (pointerKind !== 'pen') run(() => set({ pointerKind: 'pen' }))
      return begin(ev)
    }
    if (pointerKind !== 'mouse') run(() => set({ pointerKind: 'mouse' }))
    on.current.press(ev)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const ev = pressOf(e)
    if (e.pointerType === 'touch') {
      if (!fingers.current.has(e.pointerId)) return
      fingers.current.set(e.pointerId, screenPoint(e))
      const k = pinch.current
      if (k) {
        const [a, b] = [...fingers.current.values()]
        if (!b) return
        const mid = scale(add(a, b), 0.5)
        const nz = Math.max(2, Math.min(2000, (k.zoom * dist(a, b)) / k.d))
        setZoom(nz)
        setPan({ x: mid.x - ((k.mid.x - k.pan.x) / k.zoom) * nz, y: mid.y - ((k.mid.y - k.pan.y) / k.zoom) * nz })
        return
      }
      if (spent.current) return
      const w = waiting.current
      if (w) {
        if (dist({ x: w.clientX, y: w.clientY }, { x: e.clientX, y: e.clientY }) < TAP_PX) return
        waiting.current = null
        // where there is nothing to drag, one finger moves the view
        if (!drawing || palm || tool === 'fill') drag.current = { type: 'pan', start: { x: w.clientX, y: w.clientY }, pan }
        else begin(w)
      }
    }
    lastPress.current = { ...ev, button: 0 }
    on.current.move(ev)
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return on.current.release()
    if (e.pointerType === 'touch') {
      if (!fingers.current.delete(e.pointerId)) return
      if (pinch.current) {
        pinch.current = null
        // the finger still down has done its part
        spent.current = fingers.current.size > 0
        return
      }
      if (spent.current) {
        spent.current = fingers.current.size > 0
        return
      }
      const w = waiting.current
      waiting.current = null
      if (w) {
        if (drawing && palm) return
        begin(w)
      }
    }
    if (drag.current) finish()
    setCursor(null)
    pointer.current = null
  }

  const onPointerCancel = (e: React.PointerEvent) => {
    fingers.current.delete(e.pointerId)
    pinch.current = null
    waiting.current = null
    spent.current = fingers.current.size > 0
    if (drag.current) run(() => on.current.cancel())
  }

  // ---- render ----------------------------------------------------------------
  const selecting = drawing && tool === 'select'
  const busy = !!readout || !!box
  const overFitting = cursor && !busy && (selecting || tool === 'fitting') ? fittingAt(cursor) : undefined
  const overLine = selecting && !busy && cursor && !overFitting ? hitLine(cursor) : null
  const overFace = selecting && pointerKind === 'mouse' && !busy && cursor && !overLine ? faceHere(cursor)?.piece : undefined
  const cursorStyle =
    spaceDown || (drawing && tool === 'pan') || drag.current?.type === 'pan'
      ? 'grab'
      : !drawing
        ? 'pointer'
        : tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape' || tool === 'measure' || tool === 'paint' || tool === 'text' || (tool === 'fitting' && !overFitting)
          ? 'crosshair'
          : tool === 'image'
            ? 'move'
          : tool === 'fill'
            ? 'cell'
            : selecting && readout
              ? 'grabbing'
              : overLine || overFitting
                ? 'move'
                : overFace
                  ? 'grab'
                  : 'default'

  let preview: ReactNode = null
  if (painting) preview = <path className="paint" d={strokePath({ pts: painting })} strokeWidth={brush.width} />
  if (draft && (cursor || typedAt) && drawing) {
    const sp = typedAt ?? snap?.p ?? cursor!
    if (draft.kind === 'line') preview = <path className="draft" d={`M${draft.p0.x} ${draft.p0.y}L${sp.x} ${sp.y}`} />
    else if (!draft.p1) preview = <path className="draft" d={`M${draft.p0.x} ${draft.p0.y}L${sp.x} ${sp.y}`} />
    else {
      const c = quadControlThrough(draft.p0, draft.p1, cursor ?? draft.p1)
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
    } else if (!dragging && (cursor || typedAt)) {
      const sp = typedAt ?? snap?.p ?? cursor!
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

  if (ghost.length && drawing) preview = <path className="draft" d={ghost.map(lineToSvgPath).join('')} />

  const to = measured && (measured.b ?? snap?.p ?? cursor)
  if (measured && to && drawing && tool === 'measure')
    preview = (
      <g className="measure">
        <line x1={measured.a.x} y1={measured.a.y} x2={to.x} y2={to.y} />
        <circle cx={measured.a.x} cy={measured.a.y} r={3.5 * px} />
        <circle cx={to.x} cy={to.y} r={3.5 * px} />
      </g>
    )

  // sizes by the pointer, as things are drawn
  const sizeOf = (a: Pt, b: Pt) => `${fmtIn(dist(a, b))} · ${angleOf(sub(b, a))}°`
  let said = readout
  if (typed) said = null
  else if (base && cursor && dist(base, snap?.p ?? cursor) > 0.02) said = sizeOf(base, snap?.p ?? cursor)
  else if (measured && to && dist(measured.a, to) > 1e-3) said = `${sizeOf(measured.a, to)}\n${fmtIn(Math.abs(to.x - measured.a.x))} across, ${fmtIn(Math.abs(to.y - measured.a.y))} ${Math.abs(to.y - measured.a.y) < 1e-3 || to.y > measured.a.y ? 'down' : 'up'}`
  const saidAt = measured?.b ?? cursor

  if (fillGhost.length)
    preview = <path className="draft" d={fillGhost.map(lineToSvgPath).join('')} />

  // hardware about to be put down, shown in place
  if (copper && tool === 'fitting' && cursor && !drag.current && !overFitting)
    preview = (
      <g className="fitting-ghost">
        <FittingShapes fittings={[nextFitting(cursor).f]} px={px} />
      </g>
    )
  const placing = drawing && tool === 'text' && (cursor || !text.placed) ? nextText(cursor) : null

  if (copper && preview && (tool === 'line' || tool === 'curve' || tool === 'pen' || tool === 'shape'))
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
  const handleR = (pointerKind === 'touch' ? 8 : 5) * px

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
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => {
          setCursor(null)
          pointer.current = null
          if (useStore.getState().hoverFace !== null) set({ hoverFace: null })
        }}
        onDoubleClick={() => {
          setDraft(null)
          setPen([])
          // twice on a piece takes everything joined to it
          if (selecting && picked && selection.length) set({ selection: joinedTo(networkOf(project.lines, [...panel.lines, ...panel.folds]), selection).filter((id) => !isLocked(id)) })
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
            {!!project.paint?.length && <PaintLayer paint={project.paint} />}
            {project.shape?.object && <ObjectNetLayer object={project.shape.object} px={px} />}
            {drawing && (
              <>
                {overFace && overFace !== chosenFace && <path className="face over" fillRule="evenodd" d={shapeToSvgPath(overFace.outer, overFace.holes)} />}
                {selecting && chosenFace && <path className="face" fillRule="evenodd" d={shapeToSvgPath(chosenFace.outer, chosenFace.holes)} />}
                {copper ? (
                  <>
                    <CopperLines copper={lines as CopperLine[]} />
                    {selected.map((l) => (
                      <path key={l.id} d={lineToSvgPath(l)} className="copper-picked" />
                    ))}
                    <HangerShapes />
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
                    <HangerShapes faint />
                    <FittingShapes fittings={fittings} object={project.shape?.object} px={px} faint />
                    <g className="lines">
                      {panel.folds.map((l) => (
                        <path key={l.id} d={lineToSvgPath(l)} className="lead fold" />
                      ))}
                      {project.lines.map((l) => (
                        <path key={l.id} d={lineToSvgPath(l)} className={`lead ${selection.includes(l.id) ? 'selected' : ''} ${isLocked(l.id) ? 'locked' : ''}`} />
                      ))}
                    </g>
                    <path className="panel-edge" d={outlineD} />
                  </>
                )}
                {!frame && handled.map((l) => (
                  <g key={l.id} className="handles">
                    {isCurve(l) && !isLocked(l.id) && (
                      <>
                        <line x1={l.p0.x} y1={l.p0.y} x2={l.c1!.x} y2={l.c1!.y} className="handle-arm" />
                        <line x1={l.p1.x} y1={l.p1.y} x2={l.c2!.x} y2={l.c2!.y} className="handle-arm" />
                        <circle cx={l.c1!.x} cy={l.c1!.y} r={handleR} className="handle ctrl" />
                        <circle cx={l.c2!.x} cy={l.c2!.y} r={handleR} className="handle ctrl" />
                      </>
                    )}
                  </g>
                ))}
                {!frame && handled.map((l) => (
                  <g key={l.id} className="handles">
                    <rect x={l.p0.x - handleR} y={l.p0.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                    <rect x={l.p1.x - handleR} y={l.p1.y - handleR} width={handleR * 2} height={handleR * 2} className="handle" />
                  </g>
                ))}
                {frame && grips && (
                  <g className="sel-frame">
                    <path d={`M${grips.corners.map((c) => `${c.x} ${c.y}`).join('L')}Z`} />
                    <line x1={grips.turn.x} y1={grips.turn.y} x2={grips.turn.x} y2={grips.corners[0].y} />
                    {grips.corners.map((c, i) => (
                      <rect key={i} className="handle" x={c.x - handleR} y={c.y - handleR} width={handleR * 2} height={handleR * 2} style={{ cursor: i % 2 ? 'nesw-resize' : 'nwse-resize' }} />
                    ))}
                    <circle className="handle turn" cx={grips.turn.x} cy={grips.turn.y} r={handleR * 1.2} style={{ cursor: 'grab' }} />
                  </g>
                )}
                {box && (
                  <rect
                    className={`sel-box ${box.b.x < box.a.x ? 'touch' : ''}`}
                    x={Math.min(box.a.x, box.b.x)}
                    y={Math.min(box.a.y, box.b.y)}
                    width={Math.abs(box.b.x - box.a.x)}
                    height={Math.abs(box.b.y - box.a.y)}
                  />
                )}
                {placing && <TextGhost place={placing} outline={outlineD} reach={W + H} copper={copper ? copperWidth : null} waiting={!cursor} />}
                {preview}
                {preview &&
                  tool !== 'fill' &&
                  tool !== 'measure' &&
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
                {snap && snap.kind !== 'none' && <SnapMark snap={snap} px={px} />}
              </>
            )}
            <StructureLayer panning={spaceDown} />
            <ProblemLayer />
          </g>
        </ViewContext.Provider>
      </svg>
      <div className="canvas-status">
        {cursor ? `x ${fmtIn(cursor.x)}  y ${fmtIn(cursor.y)}` : ' '}
        <span>{Math.round((zoom / 96) * 100)}%</span>
        {drawing && (
          <button aria-pressed={snapOn} title="Catch on corners, lines and edges (hold Ctrl to place something freely)" onClick={() => set({ snapOn: !snapOn })}>
            Snap {snapOn ? 'on' : 'off'}
          </button>
        )}
      </div>
      {drawing && snap && (snap.label ?? SNAP_NAME[snap.kind]) && cursor && (
        <div className={`snap-name snap-${snap.kind}`} style={{ left: Math.max(50, Math.min(pan.x + (snap.guides ? cursor : snap.p).x * zoom, size.w - 50)), top: Math.max(34, pan.y + (snap.guides ? cursor : snap.p).y * zoom - (pointerKind === 'touch' ? 46 : 16)) }}>
          {snap.label ?? SNAP_NAME[snap.kind]}
        </div>
      )}
      {overlay}
      <ReviewCard />
      {dropping && <div className="drop-hint">Drop a picture to turn into a design or trace over, or an SVG drawing to turn into lead lines</div>}
      {mode === 'seams' && <StructureHint />}
      {toast && (
        <div className="canvas-toast" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {drawing && typed && base && (
        <TypedPoint value={typed} left={pan.x + base.x * zoom + 18} top={pan.y + base.y * zoom + 18} onChange={setTyped} onPlace={placeTyped} onClose={() => setTyped(null)} />
      )}
      {drawing && said && saidAt && (
        <div className="canvas-readout" style={{ left: Math.max(4, Math.min(pan.x + saidAt.x * zoom + 16, size.w - 170)), top: Math.min(pan.y + saidAt.y * zoom + 16, size.h - 50) }}>
          {said}
        </div>
      )}
      {drawing && !reviewing && (
        <div className="canvas-hint">
          {toolHint({ tool, touch: pointerKind !== 'mouse', copper, started: draft ? (draft.p1 ? 'bend' : 'line') : pen.length ? 'line' : measured && !measured.b ? 'line' : null, box: !!box, framed: !!frame, piece: picked, selected: selection.length > 0, symmetry: symOn, centred: shape.kind === 'polygon' || shape.kind === 'star' || isMotif(shape.kind), pictures: !!project.traces?.length, erasing: brush.erase, words: !!placing, fitting })}
        </div>
      )}
      {touchBar && !reviewing && (
        <TouchBar
          tool={tool}
          busy={!!draft || pen.length > 0 || (!!measured && !measured.b)}
          onDone={() => {
            setDraft(null)
            setPen([])
            setMeasured(null)
          }}
          turns={!!frame}
          palm={palm}
          onFingers={() => setPalm(false)}
        />
      )}
    </div>
  )
}

/** Shows what a point has caught on: each kind of place has its own mark. */
function SnapMark({ snap: { p, kind, line, guides }, px }: { snap: SnapResult; px: number }) {
  const r = 7 * px
  const at = (...n: number[]) => n.reduce((s, v, i) => s + (i % 2 ? ` ${p.y + v * r}` : `${i ? 'L' : 'M'}${p.x + v * r}`), '')
  return (
    <g className={`snap snap-${kind}`}>
      {line && <path className="snap-target" d={lineToSvgPath(line)} />}
      {guides?.map(([a, b], i) => (
        <g key={i}>
          <line className="snap-guide" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
          <circle className="snap-dot" cx={a.x} cy={a.y} r={3 * px} />
        </g>
      ))}
      {kind === 'end' && <path className="snap-spot" d={`${at(-1, -1, 1, -1, 1, 1, -1, 1)}Z`} />}
      {kind === 'mid' && <path className="snap-spot" d={`${at(0, -1.1, 1.1, 0.8, -1.1, 0.8)}Z`} />}
      {(kind === 'cross' || kind === 'centre') && <path d={kind === 'cross' ? at(-1, -1, 1, 1) + at(1, -1, -1, 1) : at(-1.2, 0, 1.2, 0) + at(0, -1.2, 0, 1.2)} />}
      {(kind === 'line' || kind === 'border') && <circle className="snap-spot" cx={p.x} cy={p.y} r={r * 0.8} />}
      {kind === 'grid' && <circle cx={p.x} cy={p.y} r={r * 0.6} />}
    </g>
  )
}
