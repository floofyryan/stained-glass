import { useMemo, useRef } from 'react'
import { panelOf } from '../../geometry/outline'
import { FITTING_KINDS, FITTINGS, onFitting, placedShapes, seat } from '../../geometry/fittings'
import type { FittingKind, Pt } from '../../model/types'
import { usePieces } from '../../store/analysis'
import { assignPiece } from '../../store/assign'
import { newLineId, useStore } from '../../store/store'
import { makeDesignTool, type DesignToolKind } from './designTools'
import type { ViewTool } from './types'

export type DesignMode = 'orbit' | DesignToolKind

/** The draw / erase / paint tool for a 3D view, wired to the project. */
export function useDesignTool(mode: DesignMode, onExit: () => void): ViewTool | null {
  const { pieces } = usePieces()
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
    return makeDesignTool(mode, {
      object: () => st().project.shape?.object ?? null,
      lines: () => (copper() ? (st().project.copper ?? []) : st().project.lines),
      guides: () => {
        const p = st().project
        const panel = panelOf(p.width, p.height, p.shape)
        return { border: panel.lines, folds: copper() ? [...panel.folds, ...p.lines] : panel.folds }
      },
      pieces: () => live.current.pieces.map((p) => ({ id: p.id, outer: p.outer, color: null })),
      paintColor: () => st().library.find((g) => g.id === st().activeGlass)?.color ?? null,
      onLine: (p0, p1) => (copper() ? st().addCopper : st().addLines)([{ id: newLineId(), p0, p1 }]),
      onErase: (id) => (copper() ? st().deleteAccessories : st().deleteLines)([id]),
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

const TOOLS: { id: DesignMode; label: string; key: string; title: string }[] = [
  { id: 'orbit', label: 'Turn view', key: 'Q', title: 'Drag to turn the view, click a face to find it' },
  { id: 'draw', label: 'Draw lead', key: 'D', title: 'Draw lead lines on the faces: drag, or click start and end. Shift for 15° steps.' },
  { id: 'erase', label: 'Erase', key: 'X', title: 'Click a lead line to remove it' },
  { id: 'paint', label: 'Paint glass', key: 'P', title: 'Click a piece to give it the chosen glass' },
  { id: 'place', label: 'Add hardware', key: 'A', title: 'Click an edge or a face to add a hinge, ring or other hardware' },
]

/** Tool buttons for designing on the object, with glass swatches while painting. */
export function DesignToolbar({ mode, setMode }: { mode: DesignMode; setMode: (m: DesignMode) => void }) {
  const library = useStore((s) => s.library)
  const active = useStore((s) => s.activeGlass)
  const set = useStore((s) => s.set)
  const fitting = useStore((s) => s.fitting)
  const copper = useStore((s) => s.mode === 'accessories')
  const say = (t: string) => (copper ? t.replace('Draw lead lines', 'Lay copper').replace('lead', 'copper') : t)
  const sheets = library.filter((g) => !g.isScrap)
  return (
    <>
      <div className="view-bar design-tools" role="toolbar" aria-label="Design on the object">
        {TOOLS.filter((t) => t.id !== (copper ? 'paint' : 'place')).map((t) => (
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

/** Tool keys for a 3D view: Q, D, X, P (A for hardware in the Accessories step). Returns true if the key was one. */
export function designKey(e: React.KeyboardEvent, setMode: (m: DesignMode) => void): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false
  const m = ({ KeyQ: 'orbit', KeyD: 'draw', KeyX: 'erase', ...(useStore.getState().mode === 'accessories' ? { KeyA: 'place' } : { KeyP: 'paint' }) } as Record<string, DesignMode>)[e.code]
  if (!m) return false
  setMode(m)
  e.preventDefault()
  e.stopPropagation()
  e.nativeEvent.stopImmediatePropagation()
  return true
}
