import { useMemo, useRef } from 'react'
import { applyPattern, FACE_PATTERNS, faceShape, patternFaces, type FacePattern, type FacePatternKind, type FaceShapeKind, type PatternScope } from '../../geometry/facePatterns'
import { panelOf } from '../../geometry/outline'
import { usePieces } from '../../store/analysis'
import { assignPiece } from '../../store/assign'
import { newLineId, useStore } from '../../store/store'
import { InchInput } from '../InchInput'
import { changePattern, patternScope, putPattern, useDesign } from './designStore'
import { makeDesignTool, type DesignToolKind } from './designTools'
import type { ViewTool } from './types'

export type DesignMode = 'orbit' | DesignToolKind

/** The drawing, pattern, erase or paint tool for a 3D view, wired to the project. */
export function useDesignTool(mode: DesignMode, onExit: () => void, lag = false): ViewTool | null {
  const { pieces } = usePieces(lag)
  const live = useRef({ pieces, onExit })
  live.current = { pieces, onExit }
  return useMemo(() => {
    if (mode === 'orbit') return null
    const st = () => useStore.getState()
    let shown: { key: unknown[]; lines: ReturnType<typeof applyPattern> } | null = null
    return makeDesignTool(mode, {
      object: () => st().project.shape?.object ?? null,
      lines: () => st().project.lines,
      guides: () => {
        const p = st().project
        const panel = panelOf(p.width, p.height, p.shape)
        return { border: panel.lines, folds: panel.folds }
      },
      pieces: () => live.current.pieces.map((p) => ({ id: p.id, outer: p.outer, color: null })),
      paintColor: () => st().library.find((g) => g.id === st().activeGlass)?.color ?? null,
      onLines: (lines) => st().addLines(lines),
      newId: newLineId,
      shape: (face, a, b, even) => {
        const { project } = st()
        const o = project.shape?.object
        return o ? faceShape(o, face, a, b, useDesign.getState().shape, even, project.lines, newLineId) : []
      },
      pattern: (face) => {
        const o = st().project.shape?.object
        if (!o) return []
        const s = useDesign.getState().pattern, scope = patternScope()
        const key = [o, face, s, scope]
        if (!shown || key.some((k, i) => k !== shown!.key[i])) shown = { key, lines: applyPattern([], o, patternFaces(o, face, scope), s, false, newLineId) }
        return shown.lines
      },
      onPattern: putPattern,
      onErase: (id) => st().deleteLines([id]),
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
  { id: 'orbit', label: 'Orbit', key: 'Q', title: 'Turn the view: drag to orbit, click a face to find it', hint: 'Drag to orbit · Shift-drag to pan · scroll to zoom · click a face to find it' },
  { id: 'pattern', label: 'Pattern', key: 'T', title: 'Put a ready-made pattern on a face', hint: 'Choose a pattern, then click a face' },
  { id: 'draw', label: 'Line', key: 'D', title: 'Draw straight lead lines on the faces: drag, or click start and end. Shift for 15° steps.', hint: 'Drag on a face, or click start and end · Shift for 15° steps · Esc to stop' },
  { id: 'curve', label: 'Curve', key: 'C', title: 'Draw a curved lead line: start, end, then how far it bends', hint: 'Drag from start to end, then move to bend it and click · Esc to stop' },
  { id: 'shape', label: 'Shape', key: 'S', title: 'Draw a circle, rectangle, polygon or star in lead', hint: 'Drag out from the middle (a rectangle from corner to corner) · Shift keeps it even or straight' },
  { id: 'erase', label: 'Erase', key: 'X', title: 'Click a lead line to remove it', hint: 'Click a lead line to remove it' },
  { id: 'paint', label: 'Paint glass', key: 'P', title: 'Click a piece to give it the chosen glass', hint: 'Pick a glass, then click pieces on the object' },
]
export const designHint = (m: DesignMode) => TOOLS.find((t) => t.id === m)!.hint

/** Tool buttons for designing on the object, with glass swatches while painting. */
export function DesignToolbar({ mode, setMode }: { mode: DesignMode; setMode: (m: DesignMode) => void }) {
  const library = useStore((s) => s.library)
  const active = useStore((s) => s.activeGlass)
  const set = useStore((s) => s.set)
  const sheets = library.filter((g) => !g.isScrap)
  return (
    <>
      <div className="view-bar design-tools" role="toolbar" aria-label="Design on the object">
        {TOOLS.map((t) => (
          <button key={t.id} className={mode === t.id ? 'active' : ''} aria-pressed={mode === t.id} title={`${t.title} (${t.key} with the view focused)`} onClick={() => setMode(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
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

const ICONS: Record<FacePatternKind, string> = {
  grid: 'M10 2v26M20 2v26M2 10h26M2 20h26',
  diamonds: 'M2 15L15 2L28 15L15 28ZM2 2L28 28M28 2L2 28',
  bricks: 'M2 10h26M2 20h26M15 2v8M8 10v10M22 10v10M15 20v8',
  stripes: 'M8 2v26M15 2v26M22 2v26',
  waves: 'M2 10q6.5 -7 13 0t13 0M2 20q6.5 -7 13 0t13 0',
  sunburst: 'M15 10a5 5 0 1 0 .01 0M15 10V2M15 20v8M10 15H2M20 15h8M11.5 11.5L2 2M18.5 11.5L28 2M11.5 18.5L2 28M18.5 18.5L28 28',
  medallion: 'M15 7a8 8 0 1 0 .01 0M9.3 9.3L2 2M20.7 9.3L28 2M9.3 20.7L2 28M20.7 20.7L28 28',
  border: 'M8 8h14v14H8ZM2 2l6 6M28 2l-6 6M2 28l6 -6M28 28l-6 -6',
  plain: '',
}
const SHAPES: { id: FaceShapeKind; label: string }[] = [
  { id: 'circle', label: 'Circle' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'star', label: 'Star' },
]

/** What the chosen drawing tool makes, and which faces it goes on. */
export function DesignOptions({ mode, floating }: { mode: DesignMode; floating?: boolean }) {
  const { shape, pattern: p, keep } = useDesign()
  const sym = useStore((s) => s.symmetry)
  if (mode === 'orbit' || mode === 'erase' || mode === 'paint') return null
  const patterns = mode === 'pattern'
  const setP = (c: Partial<FacePattern>) => changePattern(() => useDesign.setState({ pattern: { ...p, ...c } }))
  const setShape = (c: Partial<typeof shape>) => useDesign.setState({ shape: { ...shape, ...c } })
  const tiled = ['grid', 'diamonds', 'bricks', 'stripes', 'waves'].includes(p.kind)
  const other = sym.mode !== 'off' && sym.mode !== 'faces'
  const scope = patterns ? patternScope() : other ? 'other' : sym.mode === 'faces' ? 'match' : 'one'
  const setScope = (v: string) => {
    const change = () => {
      if (v === 'sides' || v === 'all') return useDesign.setState({ wide: v })
      if (patterns) useDesign.setState({ wide: null })
      if (v !== 'other') useStore.getState().set({ symmetry: { ...sym, mode: v === 'match' ? 'faces' : 'off' } })
    }
    if (patterns) changePattern(change)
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
                <svg viewBox="0 0 30 30" width="30" height="30" aria-hidden>
                  <rect x="2" y="2" width="26" height="26" />
                  <path d={ICONS[k.id]} />
                </svg>
                {k.label}
              </button>
            ))}
          </div>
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
          {(p.kind === 'sunburst' || p.kind === 'medallion') && (
            <div className="row">
              <label>Centre size</label>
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
          <div className="seg" role="radiogroup" aria-label="Shape">
            {SHAPES.map((k) => (
              <button key={k.id} role="radio" aria-checked={shape.kind === k.id} className={shape.kind === k.id ? 'active' : ''} onClick={() => setShape({ kind: k.id })}>
                {k.label}
              </button>
            ))}
          </div>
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
      <div className="row">
        <label>Put it on</label>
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
          <input type="checkbox" checked={keep} onChange={(e) => changePattern(() => useDesign.setState({ keep: e.target.checked }))} /> Keep the lines already there
        </label>
      )}
      {floating && <p className="hint">{designHint(mode)}.{patterns ? ' It follows these settings until you do something else.' : ''}</p>}
    </div>
  )
}

/** Tool keys for a 3D view: Q, T, D, C, S, X, P. Returns true if the key was one. */
export function designKey(e: React.KeyboardEvent, setMode: (m: DesignMode) => void): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false
  const t = e.target as HTMLElement
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return false
  const m = TOOLS.find((x) => `Key${x.key}` === e.code)?.id
  if (!m) return false
  setMode(m)
  e.preventDefault()
  e.stopPropagation()
  e.nativeEvent.stopImmediatePropagation()
  return true
}
