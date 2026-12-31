import { useEffect, useMemo, useRef, useState } from 'react'
import { symmetryGuides } from '../../geometry/shapes'
import { edgeEnds, edges, faceAsObjectFace } from '../../mesh/mesh'
import { noSel, selFrom } from '../../mesh/ops'
import { usePieces } from '../../store/analysis'
import { currentMesh, useModel, type SelectMode } from '../../store/model'
import { acceptMeshFix, declineMeshFix, showMeshProblem, useMeshReview } from '../../store/meshReview'
import { useStore } from '../../store/store'
import { FixCard, ReviewDone } from '../ReviewCard'
import { Viewer3D, viewPieces, type ViewJump, type ViewName } from '../Viewer3D'
import { DesignToolbar, designKey, useDesignTool, type DesignMode } from '../viewport/useDesignTool'
import { makeEditTool, meshDisplay } from './editTool'
import { AdjustLast, ModelPanel } from './ModelPanel'
import { MenuBar, QuickStart, ToolShelf, ViewPopup, toolName } from './Menus'
import { opById } from './operators'
import { fmtIn } from '../../model/units'
import { takesLetters } from '../keys'
import { HelpOverlay, OpSearch } from './ModelHelp'

const VIEW_BUTTONS: { name: ViewName; label: string; key: string }[] = [
  { name: 'front', label: 'Front', key: 'Numpad 1' },
  { name: 'right', label: 'Side', key: 'Numpad 3' },
  { name: 'top', label: 'Top', key: 'Numpad 7' },
  { name: 'home', label: 'Fit', key: 'Home' },
]

/** The few commands most worth a click, on the bar above the selection. */
const SEL_ACTIONS: Record<SelectMode, string[]> = {
  face: ['extrude', 'inset', 'delete'],
  edge: ['bevel', 'seam', 'delete'],
  vert: ['merge', 'connect', 'delete'],
}

const SELECT_MODES: { id: SelectMode; label: string; key: string }[] = [
  { id: 'vert', label: 'Corners', key: '1' },
  { id: 'edge', label: 'Edges', key: '2' },
  { id: 'face', label: 'Faces', key: '3' },
]

/** Step 1 for 3D objects: shape the object in a full-size 3D viewport. */
export function ModelMode() {
  const object = useStore((s) => s.project.shape?.object)
  const lines = useStore((s) => s.project.lines)
  const copper = useStore((s) => s.project.copper)
  const fittings = useStore((s) => s.project.fittings)
  const symmetry = useStore((s) => s.symmetry)
  const netW = useStore((s) => s.project.width)
  const netH = useStore((s) => s.project.height)
  const library = useStore((s) => s.library)
  const pickedFace = useStore((s) => s.pickedFace)
  const hoverFace = useStore((s) => s.hoverFace)
  const seamLetters = useStore((s) => s.seamLetters)
  const set = useStore((s) => s.set)
  const { pieces, assigned } = usePieces()
  const md = useModel()
  const lastStepId = useStore((s) => (s.cursor === s.steps.length ? (s.steps[s.cursor - 1]?.id ?? null) : null))
  // the adjust-last panel is for the step just done: it goes once you select something else or change mode
  const opMark = useRef<{ id: string | null; sel: unknown; edit: boolean; ping: number }>({ id: null, sel: null, edit: false, ping: 0 })
  if (md.lastOp && (opMark.current.id !== md.lastOp.stepId || opMark.current.ping !== md.redoPing)) opMark.current = { id: md.lastOp.stepId, sel: md.sel, edit: md.edit, ping: md.redoPing }
  const opFresh = !!md.lastOp && opMark.current.sel === md.sel && opMark.current.edit === md.edit
  const [design, setDesign] = useState<DesignMode>('orbit')
  const [view, setView] = useState<ViewJump | undefined>()
  const holder = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 600, h: 500 })
  useEffect(() => {
    const el = holder.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: Math.max(240, Math.floor(el.clientWidth)), h: Math.max(240, Math.floor(el.clientHeight)) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // keys pressed with a button in the header or panel focused still go to the view
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (takesLetters(t)) return
      if (t.closest?.('.viewer3d-canvas, [role="dialog"], [role="menu"], .modal') || document.querySelector('.modal-backdrop')) return
      if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) return
      if (['Tab', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      const cv = holder.current?.querySelector<HTMLCanvasElement>('.viewer3d-canvas')
      if (!cv) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cv.focus()
      cv.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true }))
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])

  const saved = useMemo(() => (object ? currentMesh() : null), [object])
  const mesh = md.preview ?? saved
  // keep the selection valid when the mesh changes under it (undo, a new shape)
  useEffect(() => {
    if (!saved) return
    const s = md.sel
    const ids = new Set(saved.faces.map((f) => f.id))
    const E = edges(saved)
    const ok = s.verts.every((v) => v < saved.verts.length) && s.faces.every((f) => ids.has(f)) && s.edges.every((k) => E.has(k))
    if (!ok) md.set({ sel: selFrom(saved, md.selectMode, { verts: s.verts.filter((v) => v < saved.verts.length), faces: s.faces.filter((f) => ids.has(f)), edges: s.edges.filter((k) => E.has(k) && edgeEnds(k).every((v) => v < saved.verts.length)) }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved])

  // the action bar that follows the selection: moved straight from the view's drawing, not through React
  const selBar = useRef<HTMLDivElement>(null)
  const editTool = useMemo(
    () =>
      makeEditTool({
        edit: true,
        anchor: (p) => {
          const el = selBar.current
          if (!el) return
          if (!p) el.style.visibility = 'hidden'
          else {
            el.style.visibility = 'visible'
            el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(Math.max(36, p.y - 18))}px) translate(-50%, -100%)`
          }
        },
      }),
    [],
  )
  const objectTool = useMemo(() => makeEditTool({ edit: false }), [])
  const designTool = useDesignTool(design, () => setDesign('orbit'))
  // the problem being looked at: what is wrong in red, what the fix would put there in green
  const { review, problem, left, fixes, fix, pick, put } = useMeshReview()
  const marks3 = useMemo(() => problem ? [...problem.faces.map((pts) => ({ pts, fill: true, color: '#c62f3e' })), ...problem.edges.map((pts) => ({ pts, color: '#c62f3e' })), ...(put ?? []).map((pts) => ({ pts, color: '#1f9d4d' }))] : undefined, [problem, put])
  const lookKey = problem?.key
  const look = problem?.look ?? -1
  useEffect(() => {
    if (lookKey && look >= 0) setView((v) => ({ face: look, n: (v?.n ?? 0) + 1 }))
  }, [lookKey, look])
  useEffect(() => () => useModel.getState().set({ review: null }), [])
  // lines drawn here repeat with the Draw step's symmetry too
  const mirrors = useMemo(() => (design === 'draw' ? symmetryGuides(symmetry, netW, netH).mirrors : undefined), [design, symmetry, netW, netH])
  const tool = md.edit ? editTool : design !== 'orbit' ? designTool : objectTool

  const showMesh = md.edit || !!md.preview
  const mods = object?.params.kind === 'mesh' ? object.params.modifiers : undefined
  const display = useMemo(() => (showMesh && mesh ? meshDisplay(mesh, 1 / 32, md.edit ? md.hidden : [], mods) : undefined), [showMesh, mesh, md.edit, md.hidden, mods])
  const frameFaces = useMemo(() => (saved ? saved.faces.map((f) => faceAsObjectFace(saved, f)) : undefined), [saved])
  const vp = useMemo(() => {
    const lib = new Map(library.map((g) => [g.id, g]))
    return viewPieces(pieces, (id) => lib.get(assigned.get(id)?.glassId ?? '')?.color ?? null)
  }, [pieces, assigned, library])

  if (!object || !mesh) return <div className="model-empty">This project isn’t a 3D object.</div>
  const switchMode = (edit: boolean) => {
    md.set({ edit, tool: md.shelfTool, preview: null, status: '', hints: [], popup: null })
    if (edit) setDesign('orbit')
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) {
      md.set({ helpOpen: true })
      e.preventDefault()
      return
    }
    if (e.code === 'F3') {
      md.set({ searchOpen: true })
      e.preventDefault()
      return
    }
    if (e.code === 'Tab' && !md.edit) {
      switchMode(true)
      e.preventDefault()
      return
    }
    if (!md.edit) designKey(e, setDesign)
  }
  const toolHints: [string, string][] = !md.edit
    ? design !== 'orbit'
      ? [['Q', 'back to turning the view']]
      : md.tool === 'cursor'
        ? [['Click', 'place the 3D cursor'], ['Right-click', 'menu']]
        : [['Drag', 'turn the view'], ['Shift drag', 'slide it'], ['Wheel', 'zoom'], ['Double-click a face', 'edit the shape'], ['Right-click', 'menu']]
    : md.tool === 'loopcut'
      ? [['Point at an edge', 'preview'], ['Click', 'cut'], ['Esc', 'stop']]
      : md.tool === 'knife'
        ? [['Click', 'cut point on an edge'], ['Enter', 'finish'], ['Esc', 'cancel']]
        : md.tool === 'cursor'
          ? [['Click', 'place the 3D cursor'], ['Right-click', 'menu']]
          : md.tool === 'select'
            ? [['Click', 'select'], ['Shift click', 'add'], ['Drag', 'box select'], ['Alt drag', 'turn the view'], ['Right-click', 'menu'], ['Tab', 'object mode']]
            : [['Drag', `${toolName(md.tool).toLowerCase()} what you press on`], ['Click', 'select'], ['Shift click', 'add'], ['Right-click', 'menu'], ['Tab', 'object mode']]
  const hints = md.hints.length ? md.hints : toolHints
  const stats = (() => {
    const E = edges(mesh).size
    const size = (vs: number[]) => {
      if (vs.length < 2) return null
      const ps = vs.map((v) => mesh.verts[v])
      const d = [0, 1, 2].map((i) => Math.max(...ps.map((p) => p[i])) - Math.min(...ps.map((p) => p[i])))
      return `${fmtIn(d[0], 8)} × ${fmtIn(d[1], 8)} × ${fmtIn(d[2], 8)}`
    }
    if (!md.edit) return [`${mesh.faces.length} pieces`, `${mesh.verts.length} corners`, `Size ${size(mesh.verts.map((_, i) => i)) ?? ''} (w × h × d)`]
    const s = md.sel
    const vs = md.selectMode === 'face' ? [...new Set(mesh.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))] : md.selectMode === 'edge' ? [...new Set(s.edges.flatMap(edgeEnds))] : s.verts
    const sz = size(vs)
    return [`Corners ${s.verts.length}/${mesh.verts.length}`, `Edges ${s.edges.length}/${E}`, `Faces ${s.faces.length}/${mesh.faces.length}`, ...(sz ? [`Selection ${sz}`] : []), ...(md.hidden.length ? [`${md.hidden.length} hidden · Alt+H shows`] : [])]
  })()
  const toggle = (on: boolean, label: string, title: string, flip: () => void) => (
    <button className={`toggle ${on ? 'on' : ''}`} aria-pressed={on} title={title} onClick={flip}>
      {label}
    </button>
  )
  return (
    <>
      <div className="model-main">
        <div className="model-header" role="toolbar" aria-label="Model">
          <MenuBar />
          <div className="seg" role="radiogroup" aria-label="Mode">
            <button role="radio" aria-checked={!md.edit} className={!md.edit ? 'active' : ''} onClick={() => switchMode(false)} title="Object mode: see the glass, design on it, move the whole object (Tab)">
              Object
            </button>
            <button role="radio" aria-checked={md.edit} className={md.edit ? 'active' : ''} onClick={() => switchMode(true)} title="Edit mode: change the shape corner by corner (Tab)">
              Edit shape
            </button>
          </div>
          {md.edit ? (
            <>
              <div className="seg" role="radiogroup" aria-label="Select">
                {SELECT_MODES.map((s) => (
                  <button key={s.id} role="radio" aria-checked={md.selectMode === s.id} className={md.selectMode === s.id ? 'active' : ''} title={`Select ${s.label.toLowerCase()} (${s.key})`} onClick={() => {
                    const m = mesh
                    const cur = md.sel
                    md.set({ selectMode: s.id, sel: s.id === md.selectMode ? cur : selFrom(m, s.id, s.id === 'vert' ? { verts: cur.verts } : s.id === 'edge' ? { edges: cur.edges } : { faces: cur.faces }) })
                  }}>
                    {s.label}
                  </button>
                ))}
              </div>
              {toggle(md.xray, 'X-ray', 'See and select through the object (Alt+Z)', () => md.set({ xray: !md.xray }))}
              {toggle(md.xMirror, 'Mirror', 'Moves on one side are copied to the other side (left–right), across the pink sheet', () => md.set({ xMirror: !md.xMirror }))}
              {toggle(md.prop, md.prop ? `Prop. ${fmtIn(md.propSize, 8)}` : 'Proportional', 'Proportional editing (O): nearby corners follow, less the further they are. Scroll while moving to change how far.', () => md.set({ prop: !md.prop }))}
            </>
          ) : (
            <DesignToolbar mode={design} setMode={setDesign} />
          )}
          <span className="spacer" />
          <button title="All keys (?) · search commands with F3" aria-label="All keys" onClick={() => md.set({ helpOpen: true })}>
            ?
          </button>
        </div>
        <div className="model-viewport" ref={holder} onKeyDown={onKey}>
          {md.shelfOpen && (md.edit || design === 'orbit') && <ToolShelf />}
          {md.statsOn && (
            <div className={`view-stats ${md.shelfOpen ? 'beside-shelf' : ''}`} aria-label="Statistics">
              <b>{md.edit ? 'Edit mode' : 'Object mode'}</b>
              {stats.map((t) => (
                <span key={t}>{t}</span>
              ))}
              {md.edit && md.prop && <span>Proportional {fmtIn(md.propSize, 8)}</span>}
            </div>
          )}
          <div className="view-bar model-views" role="toolbar" aria-label="Views">
            {VIEW_BUTTONS.map((b) => (
              <button key={b.name} title={`${b.label} view (${b.key}, or \` for all views)`} onClick={() => setView({ name: b.name, n: (view?.n ?? 0) + 1 })}>
                {b.label}
              </button>
            ))}
            <button title="Frame the selection (numpad .)" onClick={() => {
              const f = tool?.focus?.()
              if (f) setView({ point: f, n: (view?.n ?? 0) + 1 })
              else if (pickedFace !== null) setView({ face: pickedFace, n: (view?.n ?? 0) + 1 })
            }}>
              Frame
            </button>
          </div>
          <Viewer3D
            object={showMesh ? undefined : object}
            pieces={vp}
            lines={lines}
            copper={copper}
            fittings={fittings}
            mirrors={mirrors}
            marks3={marks3}
            display={display}
            frameFaces={frameFaces}
            width={box.w}
            // the card sits below the object, not on it (on a phone it is over the panel)
            height={review && problem && window.innerWidth > 760 ? Math.max(220, box.h - 236) : box.h}
            seamLabels={!showMesh && seamLetters}
            highlight={showMesh ? null : hoverFace}
            picked={showMesh ? null : pickedFace}
            onPick={(f) => !md.edit && set({ pickedFace: f })}
            onHover={(f) => !md.edit && set({ hoverFace: f })}
            view={view}
            tool={tool}
            digitViews={!md.edit}
            spin={false}
            label="Model view. Drag to turn it (Alt-drag or middle-drag while editing), Shift-drag to slide it, scroll to zoom. Tab switches object and edit mode. Right-click for a menu. Press ? for every key."
          />
          {review && !problem && <ReviewDone yes={review.yes} no={review.no} onClose={() => md.set({ review: null })} />}
          {review && problem && (
            <FixCard
              left={left.length}
              severity={problem.severity}
              title={problem.title}
              text={problem.text}
              fixes={fixes}
              pick={pick}
              byHand={problem.kind === 'open' ? undefined : 'This one needs changing by hand in Edit shape.'}
              onPick={(i) => md.set({ review: { ...review, key: problem.key, pick: i } })}
              onAccept={() => fix && acceptMeshFix(problem, fix, left)}
              onDecline={() => declineMeshFix(problem, left)}
              onStep={(by) => showMeshProblem(left[(left.indexOf(problem) + by + left.length) % left.length], left)}
              onClose={() => md.set({ review: null })}
            />
          )}
          {md.lastOp && lastStepId === md.lastOp.stepId && opFresh && (
            <div className={`redo-panel ${md.redoOpen ? 'open' : ''}`}>
              <button className="redo-head" aria-expanded={md.redoOpen} onClick={() => md.set({ redoOpen: !md.redoOpen })} title="Adjust last operation (F9)">
                <span aria-hidden>{md.redoOpen ? '▾' : '▸'}</span> {md.lastOp.label}
              </button>
              {md.redoOpen && <AdjustLast bare />}
            </div>
          )}
          {!md.panelOpen && (
            <button className="panel-reopen" title="Show the side panel (N)" onClick={() => md.set({ panelOpen: true })}>
              ‹ Panel
            </button>
          )}
          {md.edit && (
            <div className="sel-bar" ref={selBar} style={{ visibility: 'hidden' }} role="toolbar" aria-label="Quick actions for the selection" onMouseDown={(e) => e.preventDefault()}>
              {SEL_ACTIONS[md.selectMode].map((id) => {
                const o = opById(id)
                return (
                  <button key={id} title={`${o.hint ?? o.label}${o.key ? ` (${o.key})` : ''}`} onClick={() => o.run()}>
                    {o.label}
                  </button>
                )
              })}
              <button title="Everything you can do with this (right-click)" aria-label="More" onClick={() => {
                const r = selBar.current!.getBoundingClientRect()
                const h = holder.current!.getBoundingClientRect()
                md.set({ popup: { kind: 'context', x: r.right - h.left - 20, y: r.bottom - h.top + 4 } })
              }}>
                ⋯
              </button>
            </div>
          )}
          <ViewPopup w={box.w} h={box.h} />
          {!review && <QuickStart />}
          {md.helpOpen && <HelpOverlay onClose={() => md.set({ helpOpen: false })} />}
          {md.searchOpen && <OpSearch onClose={() => md.set({ searchOpen: false })} />}
        </div>
        <div className="model-status" role="status" aria-live="polite">
          <span className="mode-chip">{md.edit ? `Edit · ${SELECT_MODES.find((s) => s.id === md.selectMode)!.label}` : 'Object'}</span>
          {md.status && <span className="status-text">{md.status}</span>}
          <span className="key-hints">
            {hints.map(([k, v]) => (
              <span key={k + v}>
                <kbd>{k}</kbd> {v}
              </span>
            ))}
          </span>
        </div>
      </div>
      {md.panelOpen && <ModelPanel mesh={mesh} onFrame={(f) => setView({ face: f, n: (view?.n ?? 0) + 1 })} />}
    </>
  )
}

export { noSel }
