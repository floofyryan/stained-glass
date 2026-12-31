import { seamPlan } from '../../geometry/seams'
import { DEFAULT_SOLDER } from '../../model/solder'
import { useEffect, useMemo, useRef, useState } from 'react'
import { symmetryGuides } from '../../geometry/shapes'
import { acceptMeshFix, declineMeshFix, showMeshProblem, useMeshReview } from '../../store/meshReview'
import { FixCard, ReviewDone } from '../ReviewCard'
import { takesLetters } from '../keys'
import type { ObjectFace } from '../../model/types'
import { fmtIn } from '../../model/units'
import { gapsOf } from '../../mesh/gaps'
import { doorsOf } from '../../hardware/hardware'
import { findRegion } from '../../features/regions'
import { edgeEnds, edges, faceAsObjectFace, faceLabel, faceVerts, unitNormal } from '../../mesh/mesh'
import { evalModifiers } from '../../mesh/modifiers'
import { selFrom } from '../../mesh/ops'
import { loadSolid } from '../../solid/engine'
import { usePieces } from '../../store/analysis'
import { currentMesh, useModel, type Pivot, type SnapMode } from '../../store/model'
import { closeCard } from '../../store/session'
import { useStore } from '../../store/store'
import { Viewer3D, viewPieces, type ViewJump } from '../Viewer3D'
import { designHint, DesignOptions, DesignToolbar, designKey, useDesignTool, type DesignMode } from '../viewport/useDesignTool'
import { meshDisplay } from './editTool'
import { command, setCommander, wholeSize } from './formOps'
import { makeFormTool, TONE } from './formTool'
import { Guide } from './Guide'
import { commandFor, keyText, NAV_HINTS } from './keymap'
import { AdjustLast, ModelPanel } from './ModelPanel'
import { filterName, MenuBar, setPoints, SketchBar, ToolShelf, toolHelp, toolName, ViewPopup } from './Menus'
import { HelpOverlay, OpSearch } from './ModelHelp'
import { OpCard } from './OpCard'
import { opById, viewKey } from './operators'

/** The few commands most worth a click, on the bar above what's selected. */
function barFor(s: ReturnType<typeof useModel.getState>, open: boolean, lid: boolean, door: boolean): [string, string][] {
  if (s.regions.length === 2) return [['pull', 'Push/Pull'], ['loft', 'Loft']]
  if (s.regions.length) return [['pull', 'Push/Pull'], ['hw-door', lid ? 'Make it a lid' : 'Make it a door'], ['glass-cut', 'Cut the glass'], ['opening', 'Opening'], ...(s.sketch ? [['sk-offset', 'Offset'], ['sk-mirror', 'Mirror']] as [string, string][] : [])]
  if (s.curves.length) return [['pull', 'Ridge'], ['glass-cut', 'Cut the glass'], ['to-lead', 'Lead line'], ...(s.sketch ? [['sk-offset', 'Offset'], ['sk-mirror', 'Mirror']] as [string, string][] : [])]
  if (s.body !== null) return [['move', 'Move'], ['rotate', 'Turn'], ['mirror', 'Mirror']]
  if (s.selectMode === 'edge') return [['pull', 'Push/Pull'], ['bevel', 'Bevel'], ['seam', 'Seam']]
  if (s.selectMode === 'vert') return [['move', 'Move'], ['merge', 'Merge'], ['connect', 'Connect']]
  return [...(open || s.sketch || s.sel.faces.length !== 1 ? [] : [['sketch', 'Draw on it'] as [string, string]]), ['pull', 'Push/Pull'], ...(open || s.sketch || s.sel.faces.length !== 1 ? [] : [door ? ['door-swing', 'Open it'] : ['hw-door', lid ? 'Make it a lid' : 'Make it a door']] as [string, string][]), ['border', 'Border'], ...(open || s.sketch ? [] : [['bevel', 'Bevel'] as [string, string]]), open ? ['glass-back', 'Put glass back'] : ['no-glass', 'No glass']]
}

/** What an empty model is framed on: a floor, and room to pull something up from it. */
const FLOOR_FACE: ObjectFace = { name: '', net: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }], xyz: [[-5, 0, 5], [5, 0, 5], [5, 0, -5], [-5, 0, -5]] }
const ROOM = [FLOOR_FACE, { ...FLOOR_FACE, xyz: FLOOR_FACE.xyz.map(([x, , z]): [number, number, number] => [x, 6, z]) }]
/** The size and middle of what the camera looks at. */
const extentOf = (fs: ObjectFace[]) => {
  const ps = fs.flatMap((f) => f.xyz)
  const lo = [0, 1, 2].map((k) => Math.min(...ps.map((q) => q[k]))), hi = [0, 1, 2].map((k) => Math.max(...ps.map((q) => q[k])))
  return { c: lo.map((x, k) => (x + hi[k]) / 2), r: Math.hypot(...lo.map((x, k) => (hi[k] - x) / 2)) || 1 }
}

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
  const shaping = useModel((s) => s.edit)
  const { pieces, assigned } = usePieces(shaping)
  const md = useModel()
  const lastStepId = useStore((s) => (s.cursor === s.steps.length ? (s.steps[s.cursor - 1]?.id ?? null) : null))
  // the adjust-last panel is for the step just done: it goes once you select something else or change mode
  const opMark = useRef<{ id: string | null; sel: unknown; edit: boolean; ping: number }>({ id: null, sel: null, edit: false, ping: 0 })
  if (md.lastOp && (opMark.current.id !== md.lastOp.stepId || opMark.current.ping !== md.redoPing)) opMark.current = { id: md.lastOp.stepId, sel: md.sel, edit: md.edit, ping: md.redoPing }
  const opFresh = !!md.lastOp && opMark.current.sel === md.sel && opMark.current.edit === md.edit
  // the solid engine loads while you look at the model
  useEffect(() => void loadSolid().catch(() => {}), [])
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
      if (['Tab', 'Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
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
  // drawing on a face: look square at it, and go back to the view from before when it's finished
  const inSketch = useRef(false)
  const on = md.sketch && saved ? saved.faces.findIndex((f) => f.id === md.sketch && !f.open) : -1
  useEffect(() => {
    if (md.sketch && (on < 0 || !md.edit)) return md.set({ sketch: null })
    if (!!md.sketch === inSketch.current) return
    inSketch.current = !!md.sketch
    setView((v) => ({ ...(md.sketch ? { face: on, keep: true } : { back: true }), n: (v?.n ?? 0) + 1 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [md.sketch, on, md.edit])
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
  const [cardAt, setCardAt] = useState<{ x: number; y: number } | null>(null)
  const cardNow = useRef<{ x: number; y: number } | null>(null)
  const formTool = useMemo(
    () =>
      makeFormTool({
        anchor: (p) => {
          const el = selBar.current
          if (!el) return
          if (!p) el.style.visibility = 'hidden'
          else {
            const half = el.offsetWidth / 2 + 4, w = holder.current?.clientWidth ?? 600
            el.style.visibility = 'visible'
            // never over the drawing tools
            const bar = holder.current?.querySelector<HTMLElement>('.sketch-bar')
            const top = Math.max(44, bar ? bar.offsetTop + bar.offsetHeight + el.offsetHeight + 6 : 0)
            el.style.transform = `translate(${Math.round(Math.max(half, Math.min(w - half, p.x)))}px, ${Math.round(Math.max(top, p.y - 18))}px) translate(-50%, -100%)`
          }
        },
        card: (p) => {
          const c = cardNow.current
          if (c && Math.abs(c.x - p.x) + Math.abs(c.y - p.y) < 2) return
          cardNow.current = { ...p }
          setCardAt(cardNow.current)
        },
      }),
    [],
  )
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
  const mirrors = useMemo(() => (design === 'draw' || design === 'curve' || design === 'shape' ? symmetryGuides(symmetry, netW, netH).mirrors : undefined), [design, symmetry, netW, netH])
  useEffect(() => {
    setCommander(formTool.exec)
    return () => setCommander(null)
  }, [formTool])
  const session = md.session
  // after a button or menu, keys go to the view again: a typed size must never land anywhere else
  const live = !!session?.live
  useEffect(() => {
    if (md.popup || md.searchOpen || md.helpOpen) return
    const a = document.activeElement
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !live) return
    holder.current?.querySelector<HTMLCanvasElement>('.viewer3d-canvas')?.focus({ preventScroll: true })
  }, [live, md.tool, md.edit, md.popup, md.searchOpen, md.helpOpen, md.sel, md.regions])
  // the card is for the step just done: it goes when the timeline moves on without it
  const cursorId = useStore((s) => s.steps[s.cursor - 1]?.id ?? null)
  const cardStep = session && !session.live ? session.stepId : null
  const shown = useRef(cursorId)
  useEffect(() => {
    if (cardStep && shown.current === cardStep && cursorId !== cardStep) closeCard()
    shown.current = cursorId
  }, [cursorId, cardStep])
  const designTool = useDesignTool(design, () => setDesign('orbit'), shaping)
  const tool = md.edit ? formTool : design !== 'orbit' ? designTool : null

  const showMesh = md.edit || !!md.preview
  const mods = object?.params.kind === 'mesh' ? object.params.modifiers : undefined
  // what a step adds or cuts is coloured while it's being made
  const tint = useMemo(() => {
    if (!session?.live || !session.out?.op) return undefined
    const col = TONE[session.out.op], mine = new Set(session.out.sel), key = session.feature.key
    return (id: string) => (mine.has(id) || id.startsWith(`${key}.`) || id.startsWith(`${key}g`) ? col : null)
  }, [session])
  const display = useMemo(() => (showMesh && mesh ? meshDisplay(mesh, 1 / 32, md.edit ? md.hidden : [], mods, tint) : undefined), [showMesh, mesh, md.edit, md.hidden, mods, tint])
  // a lid stands open while you look; it shuts when you pick something or work on the shape
  const ajar = !md.edit || (md.tool === 'select' && !live && !md.sketch && !md.sel.verts.length && !md.preview) ? md.ajar : undefined
  // the camera keeps still while you work, unless the model outgrows the view or is far smaller than it
  const [refit, setRefit] = useState(0)
  const kept = useRef<{ key: string; faces: ObjectFace[] } | null>(null)
  const projectId = useStore((s) => s.project.id)
  const frameFaces = useMemo(() => {
    if (!saved) return undefined
    const now = saved.faces.length ? saved.faces.map((f) => faceAsObjectFace(saved, f)) : ROOM
    const key = `${projectId}:${refit}`
    if (kept.current?.key === key) {
      const a = extentOf(kept.current.faces), b = extentOf(now)
      const off = Math.hypot(...a.c.map((x, k) => x - b.c[k]))
      if (off + b.r < a.r * 2.2 && b.r > a.r * 0.25) return kept.current.faces
    }
    kept.current = { key, faces: now }
    return now
  }, [saved, projectId, refit])
  useEffect(() => useModel.getState().set({ sketch: null }), [projectId])
  // with live copies, as it will be made
  const made = useMemo(() => (mesh ? evalModifiers(mesh, mods) : null), [mesh, mods])
  const gaps = useMemo(() => (made ? gapsOf(made) : []), [made])
  // the pieces to cut, lead lines and all; while the shape is changing, just its faces
  const faceCount = made ? made.faces.filter((f) => !f.open).length : 0
  const glassCount = lines.length && !md.preview && !session?.live ? Math.max(pieces.length, faceCount) : faceCount
  const showSolder = useStore((s) => s.showSolder)
  const solder = useStore((s) => s.project.solder ?? DEFAULT_SOLDER)
  const seams = useStore((s) => s.project.seams)
  const plan = useMemo(() => seamPlan(pieces, assigned, seams), [pieces, assigned, seams])
  const metal = useMemo(() => (showSolder ? { color: solder, ...plan } : undefined), [showSolder, solder, plan])
  const vp = useMemo(() => {
    const lib = new Map(library.map((g) => [g.id, g]))
    return viewPieces(pieces, (id) => assigned.get(id)?.ready?.color ?? lib.get(assigned.get(id)?.glassId ?? '')?.color ?? null, plan.wider)
  }, [pieces, assigned, library, plan])

  if (!object || !mesh) return <div className="model-empty">This project isn’t a 3D object.</div>
  const switchMode = (edit: boolean) => {
    md.set({ edit, tool: 'select', shelfTool: 'select', preview: null, status: '', hints: [], popup: null, session: null, sketch: null })
    if (edit) setDesign('orbit')
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (md.edit) return
    const id = commandFor(e)
    if (id === 'design') switchMode(true)
    else if (id === 'help') md.set({ helpOpen: true })
    else if (id === 'panel') md.set({ panelOpen: !md.panelOpen })
    else if (!designKey(e, setDesign)) return
    e.preventDefault()
    e.stopPropagation()
  }
  const sel = md.sel.faces.length || md.regions.length || md.curves.length || md.sel.verts.length
  const toolHints: [string, string][] = !md.edit
    ? design !== 'orbit'
      ? [['', designHint(design)], ['Q', 'back to looking']]
      : [...NAV_HINTS[md.nav], [keyText('design')!, 'change the shape']]
    : md.tool !== 'select'
      ? [['', toolHelp(md.tool)], ['Esc', 'stop']]
      : sel
        ? [['Drag the arrow', 'push or pull'], ['Right-click', 'what can I do?'], ...NAV_HINTS[md.nav].slice(0, 1)]
        : [['Click', 'pick'], ...(mesh.faces.length ? [['Drag a blue arrow', 'change the size'] as [string, string]] : []), ['Double-click', 'whole part'], ...NAV_HINTS[md.nav], ['Right-click', 'menu']]
  const hints = md.hints.length ? md.hints : toolHints
  const size = mesh.faces.length ? wholeSize(mesh) : null
  const one = mesh.faces.find((f) => f.id === md.sel.faces[0])
  const doorSel = !!one && doorsOf(mesh).some((d) => d.face === one.id)
  const on1 = md.regions.length === 1 ? findRegion(mesh, md.regions[0]) : null
  const lidSel = Math.abs(on1 && !('error' in on1) ? on1.frame.n[1] : one ? unitNormal(faceVerts(mesh, one))[1] : 0) > 0.7
  const openSel = mesh.faces.some((f) => f.open && md.sel.faces.includes(f.id))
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
            <button role="radio" aria-checked={md.edit} className={md.edit ? 'active' : ''} onClick={() => switchMode(true)} title="Make the shape (Tab)">
              Shape
            </button>
            <button role="radio" aria-checked={!md.edit} className={!md.edit ? 'active' : ''} onClick={() => switchMode(false)} title="See the glass, draw lead and choose glass on the shape (Tab)">
              Design
            </button>
          </div>
          {!md.edit && <DesignToolbar mode={design} setMode={setDesign} />}
          {md.edit && md.filter !== 'auto' && toggle(true, `${filterName(md.filter)} ✕`, 'A click picks only these. Press to pick anything again.', () => md.set({ filter: 'auto' }))}
          {md.edit && md.points && (
            <>
              {toggle(true, 'Edit points ✕', 'Leave the corner-by-corner tools', () => setPoints(false))}
              {toggle(md.xMirror, 'Mirror', 'Moves on one side are copied to the other side (left–right), across the pink sheet', () => md.set({ xMirror: !md.xMirror }))}
              {toggle(md.prop, md.prop ? `Prop. ${fmtIn(md.propSize, 8)}` : 'Proportional', 'Nearby corners follow, less the further they are (O). Scroll while moving to change how far.', () => md.set({ prop: !md.prop }))}
              <select className="compact" value={md.snap} aria-label="Snapping" title="Snapping while moving" onChange={(e) => md.set({ snap: e.target.value as SnapMode })}>
                <option value="off">Snap: off</option>
                <option value="increment">Snap: 1/16"</option>
                <option value="vertex">Snap: corners</option>
              </select>
              <select className="compact" value={md.pivot} aria-label="Pivot" title="The point things turn and scale about" onChange={(e) => md.set({ pivot: e.target.value as Pivot })}>
                <option value="median">Pivot: middle</option>
                <option value="active">Pivot: last picked</option>
                <option value="cursor">Pivot: 3D cursor</option>
              </select>
            </>
          )}
          <span className="spacer" />
          <button title={`All keys (${keyText('help')}) · find a command with ${keyText('search')}`} aria-label="All keys" onClick={() => md.set({ helpOpen: true })}>
            ?
          </button>
        </div>
        <div className="model-viewport" ref={holder} onKeyDown={onKey}>
          {md.shelfOpen && md.edit && <ToolShelf />}
          {size && !session?.live && (
            <div className={`view-stats ${md.shelfOpen && md.edit ? 'beside-shelf' : ''}`} aria-label="Size">
              <span>
                {fmtIn(size[0], 8)} wide × {fmtIn(size[1], 8)} high × {fmtIn(size[2], 8)} deep
              </span>
              <span>
                {glassCount} {glassCount === 1 ? 'piece' : 'pieces'} of glass{gaps.length ? <b className="gap-note"> · {gaps.length} {gaps.length === 1 ? 'opening' : 'openings'} with no glass</b> : ' · no openings'}
              </span>
              {md.hidden.length > 0 && <span>{md.hidden.length} hidden ({keyText('reveal')} shows)</span>}
            </div>
          )}
          {!mesh.faces.length && !mesh.sketches?.length && md.edit && md.tool === 'select' && (
            <div className="start-here">
              <p>Draw the outline on the floor, then pull it up.</p>
              <button className="primary" onClick={() => command('rect')}>
                Rectangle
              </button>
              <button onClick={() => command('circle')}>Circle or polygon</button>
              <button onClick={() => command('line')}>Lines</button>
            </div>
          )}
          {!md.edit && <DesignOptions mode={design} floating />}
          {on >= 0 && saved && <SketchBar name={faceLabel(saved.faces[on])} />}
          <div className="view-bar model-views" role="toolbar" aria-label="Views">
            <button title={`Fit everything (${keyText('fit')})`} onClick={() => {
              setRefit(refit + 1)
              setView({ name: 'home', n: (view?.n ?? 0) + 1 })
            }}>
              Fit
            </button>
            <button title={`Look straight at what’s selected (${keyText('frame')})`} onClick={() => (md.edit ? viewKey('Period') : pickedFace !== null && setView({ face: pickedFace, n: (view?.n ?? 0) + 1 }))}>
              Face on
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
        metal={metal}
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
            hardware={mesh}
            ajar={ajar}
            pickedHardware={md.edit ? md.hw : null}
            gaps={md.gaps && !md.preview && on < 0 ? gaps : undefined}
            tool={tool}
            digitViews={!md.edit}
            nav={md.nav}
            onFit={() => setRefit((x) => x + 1)}
            spin={false}
            label="Model view. Drag the axis ball to look around, scroll to zoom. Right-click for a menu. Press ? for every key."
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
              byHand={problem.kind === 'open' ? undefined : 'This one needs changing by hand in Shape.'}
              onPick={(i) => md.set({ review: { ...review, key: problem.key, pick: i } })}
              onAccept={() => fix && acceptMeshFix(problem, fix, left)}
              onDecline={() => declineMeshFix(problem, left)}
              onStep={(by) => showMeshProblem(left[(left.indexOf(problem) + by + left.length) % left.length], left)}
              onClose={() => md.set({ review: null })}
            />
          )}
          {md.lastOp && lastStepId === md.lastOp.stepId && opFresh && !session && !review && (
            <div className="op-card" style={{ left: 60, bottom: 12 }}>
              <div className="op-card-head">
                <b>{md.lastOp.label}</b>
                <button className="link" aria-label="Close" onClick={() => md.set({ lastOp: null })}>
                  ✕
                </button>
              </div>
              <AdjustLast bare />
            </div>
          )}
          {md.edit && !md.helpOpen && <OpCard at={cardAt} w={box.w} h={box.h} />}
          {!md.panelOpen && (
            <button className="panel-reopen" title="Show the side panel (N)" onClick={() => md.set({ panelOpen: true })}>
              ‹ Panel
            </button>
          )}
          {md.edit && (
            <div className="sel-bar" ref={selBar} style={{ visibility: 'hidden' }} role="toolbar" aria-label="Quick actions for the selection" onMouseDown={(e) => e.preventDefault()}>
              {barFor(md, openSel, lidSel, doorSel).map(([id, label]) => {
                const o = opById(id)
                return (
                  <button key={id} title={`${o.hint ?? o.label}${o.key ? ` (${o.key})` : ''}`} onClick={() => o.run()}>
                    {label}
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
          {!review && <Guide empty={!mesh.faces.length} />}
          {md.helpOpen && <HelpOverlay onClose={() => md.set({ helpOpen: false })} />}
          {md.searchOpen && <OpSearch onClose={() => md.set({ searchOpen: false })} />}
        </div>
        <div className="model-status" role="status" aria-live="polite">
          <span className="mode-chip">{md.edit ? toolName(md.tool) : 'Design'}</span>
          {md.status && <span className="status-text">{md.status}</span>}
          <span className="key-hints">
            {hints.map(([k, v]) => (
              <span key={k + v}>
                {k && <kbd>{k}</kbd>} {v}
              </span>
            ))}
          </span>
        </div>
      </div>
      {md.panelOpen && <ModelPanel mesh={mesh} />}
    </>
  )
}
