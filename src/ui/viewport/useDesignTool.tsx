import { deleteAccessories, deleteMatching } from '../../store/joints'
import { useMemo, useRef } from 'react'
import { lineToSvgPath } from '../../geometry/bezier'
import { splitByFace } from '../../geometry/camera3d'
import { applyPattern, DEFAULT_PATTERN, FACE_PATTERNS, facePattern, faceShape, patternFaces, TILED, uprightAxes, type FacePattern, type FacePatternKind, type PatternScope } from '../../geometry/facePatterns'
import { faceMarks, type FaceMarks } from '../../geometry/faceSnap'
import { DEFAULT_MOTIF, isMotif } from '../../geometry/motifs'
import type { FittingKind, LeadLine, Object3D, ObjectFace, Pt } from '../../model/types'
import { panelOf } from '../../geometry/outline'
import { FITTING_KINDS, FITTINGS, onFitting, placedShapes, seat } from '../../geometry/fittings'
import { usePieces } from '../../store/analysis'
import { assignPiece } from '../../store/assign'
import { newLineId, useStore } from '../../store/store'
import { InchInput } from '../InchInput'
import { MotifControls, ShapePicker } from '../MotifControls'
import { changeLast, patternScope, pickedLines, putPattern, putShape, removePicked, useDesign } from './designStore'
import { makeDesignTool, type DesignToolKind } from './designTools'
import type { ViewTool } from './types'

export type DesignMode = 'orbit' | DesignToolKind

/** What there is to snap to on a face, kept until the lead changes. */
function marksFor() {
  let kept: { o: Object3D; lines: LeadLine[]; copper?: LeadLine[]; on: Map<number, LeadLine[]>; made: Map<number, FaceMarks> } | null = null
  return (face: number, without?: Set<string>): FaceMarks => {
    const { mode, project } = useStore.getState()
    const { shape, lines } = project
    const copper = mode === 'accessories' ? project.copper : undefined
    const o = shape!.object!
    if (kept?.o !== o || kept.lines !== lines || kept.copper !== copper) {
      const on = new Map<number, LeadLine[]>()
      for (const l of [...lines, ...(copper ?? [])]) for (const f of new Set(splitByFace(o, l).map((x) => x.face))) on.set(f, [...(on.get(f) ?? []), l])
      kept = { o, lines, copper, on, made: new Map() }
    }
    const f = o.faces[face], here = kept.on.get(face) ?? []
    if (without) return faceMarks(f.net, uprightAxes(f), here.filter((l) => !without.has(l.id)))
    let m = kept.made.get(face)
    if (!m) kept.made.set(face, (m = faceMarks(f.net, uprightAxes(f), here)))
    return m
  }
}

/** The drawing, pattern, erase or paint tool for a 3D view, wired to the project. */
export function useDesignTool(mode: DesignMode, onExit: () => void, lag = false): ViewTool | null {
  const { pieces } = usePieces(lag)
  const live = useRef({ pieces, onExit })
  live.current = { pieces, onExit }
  return useMemo(() => {
    if (mode === 'orbit') return null
    const st = () => useStore.getState()
    const copper = () => st().mode === 'accessories'
    const seated = (p: Pt, reach: number) => {
      const { project, fitting } = st()
      return seat(fitting.kind, fitting.sizes[fitting.kind] ?? FITTINGS[fitting.kind].start, p, panelOf(project.width, project.height, project.shape), reach)
    }
    let shown: { key: unknown[]; lines: ReturnType<typeof applyPattern> } | null = null
    return makeDesignTool(mode, {
      object: () => st().project.shape?.object ?? null,
      lines: () => (copper() ? (st().project.copper ?? []) : st().project.lines),
      marks: marksFor(),
      snap: () => ({ on: st().snapOn, grid: useDesign.getState().grid }),
      pieces: () => live.current.pieces.map((p) => ({ id: p.id, outer: p.outer, color: null })),
      paintColor: () => st().library.find((g) => g.id === st().activeGlass)?.color ?? null,
      onLines: (lines) => (copper() ? st().addCopper : st().addLines)(lines),
      newId: newLineId,
      shape: (face, a, b, even) => {
        const { project } = st()
        const o = project.shape?.object
        return o ? faceShape(o, face, a, b, useDesign.getState().shape, even, project.lines, newLineId) : []
      },
      onShape: putShape,
      cornered: () => useDesign.getState().shape.kind === 'rect',
      picked: () => useDesign.getState().picked,
      onPick: (picked) => useDesign.setState({ picked }),
      together: () => ({ alike: useDesign.getState().alike, faces: st().symmetry.mode === 'faces' }),
      onAdjust: (lines, step, label) => {
        if (step === 'start') return st().checkpoint({ label, kind: 'move' })
        st().update((p) => ({ ...p, lines }), false)
        if (step === 'end') st().commitPending()
      },
      onRemove: () => removePicked(true),
      pattern: (face) => {
        const o = st().project.shape?.object
        if (!o) return []
        const s = useDesign.getState().pattern, scope = patternScope()
        const key = [o, face, s, scope]
        if (!shown || key.some((k, i) => k !== shown!.key[i])) shown = { key, lines: applyPattern([], o, patternFaces(o, face, scope), s, false, newLineId) }
        return shown.lines
      },
      onPattern: putPattern,
      onErase: (id) => (copper() ? deleteAccessories([id]) : deleteMatching([id])),
      placing: (p, reach) => {
        const { at, angle } = seated(p, reach)
        const { kind, sizes } = st().fitting
        return placedShapes([{ id: '', kind, size: sizes[kind] ?? FITTINGS[kind].start, at, angle }], st().project.shape?.object)
      },
      onPlace: (p, reach) => {
        const { kind, sizes, color } = st().fitting
        const id = st().addFitting({ kind, size: sizes[kind] ?? FITTINGS[kind].start, ...seated(p, reach), ...(kind === 'gem' ? { color } : {}) })
        st().set({ selection: [id] })
      },
      fittingAt: (p, reach) => {
        const f = copper() ? [...(st().project.fittings ?? [])].reverse().find((x) => onFitting(x, p, reach)) : undefined
        return f ? { id: f.id, shapes: placedShapes([f], st().project.shape?.object) } : null
      },
      onPaint: (id) => {
        const piece = live.current.pieces.find((p) => p.id === id)
        const g = st().activeGlass
        if (!piece) return
        if (g === null) {
          window.dispatchEvent(new CustomEvent('gs-toast', { detail: 'Pick a glass from the swatches first.' }))
          return
        }
        assignPiece(piece, { glassId: g === '' ? undefined : g })
      },
      onExit: () => live.current.onExit(),
    })
  }, [mode])
}

const TOOLS: { id: DesignMode; label: string; key: string; title: string; hint: string }[] = [
  { id: 'orbit', label: 'Turn view', key: 'Q', title: 'Drag to turn the view, click a face to find it', hint: 'Drag to turn · Shift-drag to slide · scroll to zoom · click a face to find it' },
  { id: 'pattern', label: 'Pattern', key: 'T', title: 'Put a ready-made pattern on a face', hint: 'Choose a pattern, then click a face' },
  { id: 'draw', label: 'Line', key: 'D', title: 'Draw straight lead lines on the faces: drag, or click start and end. Shift for 15° steps.', hint: 'Drag on a face, or click start and end · Shift for 15° steps · Esc to stop' },
  { id: 'curve', label: 'Curve', key: 'C', title: 'Draw a curved lead line: start, end, then how far it bends', hint: 'Drag from start to end, then move to bend it and click · Esc to stop' },
  { id: 'shape', label: 'Shape', key: 'S', title: 'Draw a flower, leaf, heart, circle, star and more in lead', hint: 'Drag out from the middle (a rectangle from corner to corner) · Shift: even or straight · Ctrl or Alt: don’t snap' },
  { id: 'adjust', label: 'Adjust', key: 'A', title: 'Bend, move and size lead that’s already drawn', hint: 'Drag a line to bend it, a square to move its end, a round handle to shape the curve · Ctrl or Alt: don’t snap' },
  { id: 'erase', label: 'Erase', key: 'X', title: 'Click a lead line to remove it', hint: 'Click a lead line to remove it' },
  { id: 'paint', label: 'Paint glass', key: 'P', title: 'Click a piece to give it the chosen glass', hint: 'Pick a glass, then click pieces on the object' },
  { id: 'place', label: 'Add hardware', key: 'A', title: 'Click an edge or a face to add a hinge, ring or other hardware', hint: 'Click an edge or a face to add it · Esc to stop' },
]
/** In the Accessories step the drawing tools lay copper instead of lead, and hardware takes the place of glass. */
const onCopper = () => useStore.getState().mode === 'accessories'
export const designModes = (): DesignMode[] => (onCopper() ? ['orbit', 'draw', 'curve', 'erase', 'place'] : TOOLS.flatMap((t) => (t.id === 'place' ? [] : [t.id])))
const say = (t: string) => (onCopper() ? t.replace(/lead lines?/, 'copper').replace('lead', 'copper') : t)
export const designHint = (m: DesignMode) => say(TOOLS.find((t) => t.id === m)!.hint)

/** Tool buttons for designing on the object, with glass swatches while painting. */
export function DesignToolbar({ mode, setMode }: { mode: DesignMode; setMode: (m: DesignMode) => void }) {
  const library = useStore((s) => s.library)
  const active = useStore((s) => s.activeGlass)
  const set = useStore((s) => s.set)
  const fitting = useStore((s) => s.fitting)
  useStore((s) => s.mode)
  const modes = designModes()
  const sheets = library.filter((g) => !g.isScrap)
  return (
    <>
      <div className="view-bar design-tools" role="toolbar" aria-label="Design on the object">
        {TOOLS.filter((t) => modes.includes(t.id)).map((t) => (
          <button key={t.id} className={mode === t.id ? 'active' : ''} aria-pressed={mode === t.id} title={`${say(t.title)} (${t.key} with the view focused)`} onClick={() => setMode(t.id)}>
            {say(t.label)}
          </button>
        ))}
      </div>
      {mode === 'place' && (
        <div className="view-bar">
          <select aria-label="Hardware to add" value={fitting.kind} onChange={(e) => set({ fitting: { ...fitting, kind: e.target.value as FittingKind }, selection: [] })}>
            {FITTING_KINDS.map((k) => (
              <option key={k} value={k}>
                {FITTINGS[k].label}
              </option>
            ))}
          </select>
        </div>
      )}
      {mode === 'paint' && (
        <div className="swatch-row" role="radiogroup" aria-label="Glass to paint with">
          {sheets.map((g) => (
            <button key={g.id} role="radio" aria-checked={active === g.id} className={`swatch ${active === g.id ? 'active' : ''}`} style={{ background: g.color }} title={g.name} aria-label={g.name} onClick={() => set({ activeGlass: g.id })} />
          ))}
          <button role="radio" aria-checked={active === ''} className={`swatch none ${active === '' ? 'active' : ''}`} title="Clear: no glass" aria-label="No glass" onClick={() => set({ activeGlass: '' })}>
            ∅
          </button>
        </div>
      )}
    </>
  )
}

const SWATCH: ObjectFace = { name: '', net: [[0, 0], [6, 0], [6, 6], [0, 6]].map(([x, y]) => ({ x, y })), xyz: [[0, 6, 0], [6, 6, 0], [6, 0, 0], [0, 0, 0]] }
const LOOK: Partial<Record<FacePatternKind, Partial<FacePattern>>> = { bricks: { size: 3 }, scales: { size: 3 }, petals: { size: 2 }, ogee: { size: 2.4 }, vine: { size: 3 }, flowers: { size: 1.4, motif: { ...DEFAULT_MOTIF, petals: 4 } }, flower: { middle: 0.6 }, sunburst: { rays: 8 }, border: { borderWidth: 1.2 } }
const icons = new Map<FacePatternKind, string>()
/** A small drawing of a pattern: the pattern itself, on a 6 inch square. */
function icon(k: FacePatternKind) {
  let d = icons.get(k)
  if (d === undefined) icons.set(k, (d = facePattern(SWATCH, { ...DEFAULT_PATTERN, size: 2, kind: k, ...LOOK[k] }, () => '').map(lineToSvgPath).join('')))
  return d
}
const SHAPES: { id: 'circle' | 'rect' | 'polygon' | 'star'; label: string }[] = [
  { id: 'circle', label: 'Circle' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'star', label: 'Star' },
]

/** What the chosen drawing tool makes, and which faces it goes on. */
export function DesignOptions({ mode, floating }: { mode: DesignMode; floating?: boolean }) {
  const snap = useStore((s) => s.snapOn)
  const { shape, pattern: p, keep, grid, alike, picked } = useDesign()
  useStore((s) => (mode === 'adjust' ? s.project.lines : null))
  const sym = useStore((s) => s.symmetry)
  if (mode === 'orbit' || mode === 'erase' || mode === 'paint' || mode === 'place') return null
  const patterns = mode === 'pattern'
  const setP = (c: Partial<FacePattern>) => changeLast('pattern', () => useDesign.setState({ pattern: { ...p, ...c } }))
  const setShape = (c: Partial<typeof shape>) => changeLast('shape', () => useDesign.setState({ shape: { ...shape, ...c } }))
  const tiled = TILED.includes(p.kind)
  const adjusting = mode === 'adjust', got = adjusting && picked ? pickedLines() : null
  const flowery = ['flower', 'flowers', 'vine', 'petals'].includes(p.kind)
  const other = sym.mode !== 'off' && sym.mode !== 'faces'
  const scope = patterns ? patternScope() : other ? 'other' : sym.mode === 'faces' ? 'match' : 'one'
  const setScope = (v: string) => {
    const change = () => {
      if (v === 'sides' || v === 'all') return useDesign.setState({ wide: v })
      if (patterns) useDesign.setState({ wide: null })
      if (v !== 'other') useStore.getState().set({ symmetry: { ...sym, mode: v === 'match' ? 'faces' : 'off' } })
    }
    if (patterns) changeLast('pattern', change)
    else if (mode === 'shape') changeLast('shape', change)
    else change()
  }
  const scopes: [PatternScope | 'other', string][] = [
    ['one', 'This face only'],
    ['match', 'Every face the same shape'],
    ...(patterns ? ([['sides', 'All the sides'], ['all', 'Every face']] as [PatternScope, string][]) : []),
    ...(other && !patterns ? ([['other', 'As set under Symmetry']] as ['other', string][]) : []),
  ]
  return (
    <div className={`design-options ${floating ? 'floating' : ''}`} role="group" aria-label={patterns ? 'Pattern' : 'Drawing'}>
      {patterns && (
        <>
          <div className="pattern-grid" role="radiogroup" aria-label="Pattern">
            {FACE_PATTERNS.map((k) => (
              <button key={k.id} role="radio" aria-checked={p.kind === k.id} className={p.kind === k.id ? 'active' : ''} title={k.id === 'plain' ? 'Take the lead off the face' : k.label} onClick={() => setP({ kind: k.id })}>
                <svg viewBox="-0.2 -0.2 6.4 6.4" width="30" height="30" aria-hidden style={{ strokeWidth: 0.26 }}>
                  <rect width="6" height="6" />
                  <path d={icon(k.id)} />
                </svg>
                {k.label}
              </button>
            ))}
          </div>
          {flowery && <MotifControls value={p.motif} flower={p.kind === 'flower' || p.kind === 'flowers'} few={p.kind === 'flowers'} onChange={(c) => setP({ motif: { ...p.motif, ...c } })} />}
          {tiled && (
            <div className="row">
              <label>Piece size</label>
              <input type="range" min={0.5} max={5} step={0.25} value={p.size} aria-label="Piece size" onChange={(e) => setP({ size: +e.target.value })} />
              <InchInput value={p.size} min={0.25} max={24} title="About how wide each piece is" onChange={(size) => setP({ size })} />
            </div>
          )}
          {p.kind === 'stripes' && (
            <div className="row">
              <label>Stripes</label>
              <select value={p.stripes} aria-label="Stripes" onChange={(e) => setP({ stripes: e.target.value as FacePattern['stripes'] })}>
                <option value="up">Upright</option>
                <option value="across">Across</option>
                <option value="slant">Slanted</option>
              </select>
            </div>
          )}
          {p.kind === 'sunburst' && (
            <>
              <div className="row">
                <label>Rays</label>
                <input type="range" min={3} max={24} value={p.rays} aria-label="Rays" onChange={(e) => setP({ rays: +e.target.value })} />
                <span className="num">{p.rays}</span>
              </div>
              <div className="row">
                <label>Spread from</label>
                <select value={p.from} aria-label="Spread from" onChange={(e) => setP({ from: e.target.value as FacePattern['from'] })}>
                  <option value="middle">The middle</option>
                  <option value="bottom">The bottom edge</option>
                </select>
              </div>
            </>
          )}
          {(p.kind === 'sunburst' || p.kind === 'medallion' || p.kind === 'flower') && (
            <div className="row">
              <label>{p.kind === 'flower' ? 'Flower size' : 'Centre size'}</label>
              <input type="range" min={0.15} max={0.9} step={0.05} value={p.middle} aria-label="Centre size" onChange={(e) => setP({ middle: +e.target.value })} />
              <span className="num">{Math.round(p.middle * 100)}%</span>
            </div>
          )}
          {p.kind !== 'plain' && p.kind !== 'border' && (
            <label className="check">
              <input type="checkbox" checked={p.border} onChange={(e) => setP({ border: e.target.checked })} /> With a border
            </label>
          )}
          {(p.kind === 'border' || (p.border && p.kind !== 'plain')) && (
            <div className="row">
              <label>Border width</label>
              <InchInput value={p.borderWidth} min={0.125} max={6} onChange={(borderWidth) => setP({ borderWidth })} />
            </div>
          )}
        </>
      )}
      {mode === 'shape' && (
        <>
          <ShapePicker plain={SHAPES} value={shape.kind} onChange={(kind) => setShape({ kind })} />
          {isMotif(shape.kind) && <MotifControls value={shape.motif} flower={shape.kind === 'flower'} onChange={(c) => setShape({ motif: { ...shape.motif, ...c } })} />}
          {(shape.kind === 'polygon' || shape.kind === 'star') && (
            <div className="row">
              <label>{shape.kind === 'star' ? 'Points' : 'Sides'}</label>
              <input type="range" min={3} max={12} value={shape.sides} aria-label={shape.kind === 'star' ? 'Points' : 'Sides'} onChange={(e) => setShape({ sides: +e.target.value })} />
              <span className="num">{shape.sides}</span>
            </div>
          )}
          <label className="check" title="Without them the glass round the shape is one piece with a hole in it, which can’t be cut">
            <input type="checkbox" checked={shape.join} onChange={(e) => setShape({ join: e.target.checked })} /> Join it to the edges, so it can be cut
          </label>
        </>
      )}
      {adjusting && (
        <>
          <p className="hint">{got ? (got.shape.length > 1 ? 'Drag the blue spot to move the shape, the yellow one to size and turn it. Drag a line to bend it.' : 'Drag the line to bend it, or a square to move that end.') : 'Click a line or a shape to change it.'}</p>
          <label className="check" title="Every petal of a flower, or both sides of a leaf">
            <input type="checkbox" checked={alike} onChange={(e) => useDesign.setState({ alike: e.target.checked })} /> Change all petals or sides alike
          </label>
          {got && (
            <div className="row">
              {got.whole.length > 1 && <button onClick={() => removePicked(true)}>Remove shape</button>}
              <button onClick={() => removePicked(false)}>Remove line</button>
            </div>
          )}
        </>
      )}
      {!patterns && (
        <div className="row">
          <label className="check" title="To corners, middles, centres, other lines, and in line with them. Hold Alt to go without for a moment.">
            <input type="checkbox" checked={snap} onChange={(e) => useStore.getState().set({ snapOn: e.target.checked })} /> Snap
          </label>
          <select value={grid} disabled={!snap} aria-label="Grid" onChange={(e) => useDesign.setState({ grid: +e.target.value })}>
            <option value={0}>No grid</option>
            <option value={0.125}>1/8" grid</option>
            <option value={0.25}>1/4" grid</option>
            <option value={0.5}>1/2" grid</option>
            <option value={1}>1" grid</option>
          </select>
        </div>
      )}
      <div className="row">
        <label>{adjusting ? 'Change' : 'Put it on'}</label>
        <select value={scope} aria-label="Put it on" onChange={(e) => setScope(e.target.value)}>
          {scopes.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {patterns && p.kind !== 'plain' && (
        <label className="check">
          <input type="checkbox" checked={keep} onChange={(e) => changeLast('pattern', () => useDesign.setState({ keep: e.target.checked }))} /> Keep the lines already there
        </label>
      )}
      {floating && !adjusting && <p className="hint">{designHint(mode)}.{patterns || mode === 'shape' ? ' It follows these settings until you do something else.' : ''}</p>}
    </div>
  )
}

/** Tool keys for a 3D view: Q, T, D, C, S, A, X, P (A for hardware in the Accessories step). Returns true if the key was one. */
export function designKey(e: React.KeyboardEvent, setMode: (m: DesignMode) => void): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false
  const t = e.target as HTMLElement
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return false
  const m = designModes().find((id) => `Key${TOOLS.find((x) => x.id === id)!.key}` === e.code)
  if (!m) return false
  setMode(m)
  e.preventDefault()
  e.stopPropagation()
  e.nativeEvent.stopImmediatePropagation()
  return true
}
