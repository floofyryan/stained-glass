import { deleteChosen } from './store/faces'
import { deleteAccessories, disconnectSelection, toggleLock } from './store/joints'
import { copySelection, cutSelection, duplicateSelection, nudgeSelection, selectAll } from './store/arrange'
import { LayoutMode } from './ui/LayoutMode'
import { PrintMode } from './ui/PrintMode'
import { ProjectsDialog } from './ui/ProjectsDialog'
import { SvgImportDialog } from './ui/SvgImportDialog'
import { PictureDialog } from './ui/PictureDialog'
import { ObjectView } from './ui/ObjectView'
import { ModelMode } from './ui/model/ModelMode'
import { Timeline } from './ui/Timeline'
import { EmptyGuide } from './ui/EmptyGuide'
import { CheckBadge } from './ui/NextStep'
import { openText, useQuickStatus } from './ui/workflow'
import { useEffect, type ReactNode } from 'react'
import { useStore, type AccessoryTool, type Mode, type Tool } from './store/store'
import { Canvas } from './ui/Canvas'
import { DrawPanel } from './ui/DrawPanel'
import { DrawOverlay } from './ui/layers'
import { LibraryDialog } from './ui/LibraryDialog'
import { useState } from 'react'
import { CheckMode } from './ui/CheckMode'
import { AccessoriesMode } from './ui/AccessoriesMode'
import { BuildMode } from './ui/BuildMode'
import { SeamsMode } from './ui/SeamsMode'
import { GlassMode } from './ui/GlassMode'
import { DisplayDialog, OtherWindow } from './ui/DisplayDialog'
import { useProblems } from './store/problems'
import { useWindows } from './store/windows'
import { CommandPalette } from './ui/CommandPalette'
import { isTextBox, takesLetters } from './ui/keys'
import { takeFiles } from './ui/dropIn'
import { isProjectFile } from './ui/openFile'

const MODES: { id: Mode; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'draw', label: 'Draw' },
  { id: 'glass', label: 'Glass' },
  { id: 'accessories', label: 'Accessories' },
  { id: 'check', label: 'Check' },
  { id: 'seams', label: 'Seams' },
  { id: 'layout', label: 'Sheets' },
  { id: 'print', label: 'Print' },
  { id: 'build', label: 'Build' },
]

const TOOLS: { id: Tool | AccessoryTool; label: string; short: string; key: string; icon: ReactNode }[] = [
  { id: 'select', label: 'Select & edit', short: 'Select', key: 'V', icon: <path d="M5 3l14 8-6 1.5L9.5 19z" /> },
  { id: 'line', label: 'Straight line', short: 'Line', key: 'L', icon: <path d="M4 20L20 4" /> },
  { id: 'curve', label: 'Quick curve: start, end, bend', short: 'Curve', key: 'C', icon: <path d="M4 20C6 8 18 16 20 4" /> },
  {
    id: 'pen',
    label: 'Pen: Bézier path, drag to pull handles',
    short: 'Pen',
    key: 'P',
    icon: (
      <>
        <path d="M4 19C7 9 14 9 19 5" />
        <path d="M2 13l6 4M15 2l6 6" strokeDasharray="2 2" />
        <rect x="3" y="17" width="3" height="3" />
        <rect x="17.5" y="3.5" width="3" height="3" />
      </>
    ),
  },
  {
    id: 'shape',
    label: 'Shapes: rectangle, ellipse, polygon, star',
    short: 'Shapes',
    key: 'S',
    icon: (
      <>
        <rect x="3" y="4" width="10" height="8" />
        <circle cx="15" cy="15" r="6" />
      </>
    ),
  },
  {
    id: 'text',
    label: 'Text: letters and numbers',
    short: 'Text',
    key: 'T',
    icon: <path d="M5 8V5h14v3M12 5v14M9 19h6" />,
  },
  {
    id: 'fill',
    label: 'Background fill: diamonds, squares, bricks, rays',
    short: 'Fill',
    key: 'B',
    icon: <path d="M12 3l9 9-9 9-9-9zM7.5 7.5l9 9M16.5 7.5l-9 9" />,
  },
  {
    id: 'paint',
    label: 'Painted details: eyes, feathers, veins',
    short: 'Paint',
    key: 'D',
    icon: <path d="M20 3c-5 2-9 6-11 10l2 2c4-2 8-6 10-11zM8 14c-2 0-3.5 1.5-3.5 3.5 0 1.5-1 2.5-2.5 2.5 1.5 1 7.5 1.5 8-3" />,
  },
  {
    id: 'fitting',
    label: 'Hardware: hinges, rings, feet and more',
    short: 'Hardware',
    key: 'A',
    icon: (
      <>
        <rect x="3" y="4" width="7" height="16" rx="1" />
        <rect x="14" y="4" width="7" height="16" rx="1" />
        <path d="M12 3v18M6.5 8.5v.01M6.5 15.5v.01M17.5 8.5v.01M17.5 15.5v.01" />
      </>
    ),
  },
  {
    id: 'image',
    label: 'Pictures: move and resize what you trace over',
    short: 'Picture',
    key: 'I',
    icon: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="1.5" />
        <path d="M3 16l5-5 4 4 3-3 6 6" />
        <circle cx="15.5" cy="9" r="1.5" />
      </>
    ),
  },
  {
    id: 'measure',
    label: 'Measure between two points',
    short: 'Measure',
    key: 'M',
    icon: <path d="M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2" />,
  },
  { id: 'pan', label: 'Move the view (or hold Space)', short: 'Pan', key: 'H', icon: <path d="M12 3v18M3 12h18M12 3l-3 3m3-3l3 3M12 21l-3-3m3 3l3-3M3 12l3-3m-3 3l3 3M21 12l-3-3m3 3l-3 3" /> },
]

/** Tools with something to choose or type in the options before they do anything. */
const IN_PANEL = new Set<Tool | AccessoryTool>(['shape', 'text', 'fill', 'image', 'fitting'])
const DRAW_TOOLS: Tool[] = ['select', 'line', 'curve', 'shape', 'text', 'fill', 'paint', 'image', 'measure', 'pan']
const ACCESSORY_TOOLS: AccessoryTool[] = ['select', 'pen', 'line', 'curve', 'shape', 'text', 'fitting', 'pan']
/** The tools of a step that has any: what they are, and picking one. */
const toolsOf = (mode: Mode) => {
  const { set } = useStore.getState()
  const pick = <T extends Tool | AccessoryTool>(ids: T[], choose: (id: T) => void) => ids.map((id) => ({ ...TOOLS.find((t) => t.id === id)!, pick: () => choose(id) }))
  if (mode === 'draw') return pick(DRAW_TOOLS, (tool) => set({ tool }))
  if (mode === 'accessories') return pick(ACCESSORY_TOOLS, (accessoryTool) => set({ accessoryTool }))
  return []
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (isTextBox(t)) return
      // keys pressed inside a dialog (the footprint editor, say) are the dialog's own
      if (t.closest?.('[role="dialog"], .modal') || document.querySelector('.modal-backdrop')) return
      const st = useStore.getState()
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) st.redo()
        else st.undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        st.redo()
        return
      }
      if (mod && st.mode === 'draw' && !e.shiftKey && !e.altKey && !window.getSelection()?.toString()) {
        // copy and cut carry on to the browser, which puts the lines on the system clipboard; paste is the canvas's
        const c = e.key.toLowerCase()
        if (c === 'c') copySelection()
        else if (c === 'x') cutSelection()
        else if (c === 'd' || c === 'a') {
          e.preventDefault()
          if (c === 'd') duplicateSelection()
          else selectAll()
        }
      }
      if (mod || takesLetters(t)) return
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (arrow && st.mode === 'draw' && st.selection.length && !e.defaultPrevented && !(t instanceof HTMLInputElement)) {
        e.preventDefault()
        const by = e.shiftKey ? 0.5 : 1 / 16
        nudgeSelection({ x: arrow[0] * by, y: arrow[1] * by })
        return
      }
      if (e.altKey) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.mode === 'accessories') {
        deleteAccessories(st.selection)
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.mode === 'draw') {
        const pic = st.tool === 'image' ? (st.project.traces ?? []).find((x) => x.id === st.selectedTrace && !x.locked) : undefined
        if (pic && !st.selection.length) {
          st.update((p) => ({ ...p, traces: (p.traces ?? []).filter((x) => x.id !== pic.id) }), { label: 'Removed picture', kind: 'picture' })
          st.set({ selectedTrace: null })
        } else deleteChosen()
        return
      }
      const k = e.key.toLowerCase()
      // number keys go to the steps (Model is step 1 for 3D objects)
      const modes = st.project.shape?.object ? MODES : MODES.slice(1)
      const step = modes[Number(k) - 1]
      if (step && /^[1-9]$/.test(k)) {
        st.set({ mode: step.id, selectedPiece: null })
        return
      }
      const tool = toolsOf(st.mode).find((x) => x.key.toLowerCase() === k)
      if (tool) {
        // a tool that opens a text box shouldn't start it off with its own key
        e.preventDefault()
        tool.pick()
      } else if (st.mode === 'draw') {
        if (k === 'u') disconnectSelection()
        if (k === 'k') toggleLock()
      }
      if (k === 'f') window.dispatchEvent(new Event('gs-fit'))
      if (k === '=' || k === '+') window.dispatchEvent(new CustomEvent('gs-zoom', { detail: 1.25 }))
      if (k === '-') window.dispatchEvent(new CustomEvent('gs-zoom', { detail: 0.8 }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** Files dropped away from the canvas: opened too, instead of the browser leaving the app to show them. */
function useDropAnywhere() {
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => files(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      // the canvas (while drawing) and dialogs take their own
      if (!files(e) || e.defaultPrevented) return
      e.preventDefault()
      const list = Array.from(e.dataTransfer?.files ?? [])
      if (!list.length) return
      const { set } = useStore.getState()
      if (list.some((f) => !isProjectFile(f))) set({ mode: 'draw', tool: 'image' })
      set({ projectsOpen: false })
      void takeFiles(list).then((msg) => msg && window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg })))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])
}

/** How many problems the hidden options would list. */
function ToReview() {
  const n = useProblems().left.length
  return n ? <span className="tab-badge todo">{n} to review</span> : null
}

/** Messages from anywhere in the app (e.g. a save that could not happen). */
export function AppToast() {
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    let t = 0
    const on = (e: Event) => {
      setMsg((e as CustomEvent<string>).detail)
      clearTimeout(t)
      t = window.setTimeout(() => setMsg(null), 6000)
    }
    window.addEventListener('gs-toast', on)
    return () => window.removeEventListener('gs-toast', on)
  }, [])
  return msg ? (
    <div className="app-toast" role="status" onClick={() => setMsg(null)}>
      {msg}
    </div>
  ) : null
}

export default function App() {
  const mode = useStore((s) => s.mode)
  const tool = useStore((s) => (s.mode === 'accessories' ? s.accessoryTool : s.tool))
  const name = useStore((s) => s.project.name)
  const canUndo = useStore((s) => s.cursor > 0 || !!s.pendingBase)
  const canRedo = useStore((s) => s.cursor < s.steps.length)
  const { set, undo, redo, update } = useStore.getState()
  const [libOpen, setLibOpen] = useState(false)
  // on a small screen the options can be put away to give the drawing the room. Drawing starts that way
  // until a tool needs them; the other steps are mostly worked from them, so there they start open
  const drawing = mode === 'draw' || mode === 'model'
  const [open, setOpen] = useState(() => ({ drawing: !window.matchMedia?.('(max-width: 600px), (max-height: 500px)').matches, rest: true }))
  const panelOpen = drawing ? open.drawing : open.rest
  const showPanel = (on: boolean) => setOpen({ ...open, [drawing ? 'drawing' : 'rest']: on })
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [displayOpen, setDisplayOpen] = useState(false)
  const followers = useWindows((s) => s.followers)
  // Ctrl+K (or Cmd+K) opens the search from anywhere, even inside a text box
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])
  // on a small screen the steps scroll, so keep the one in use in sight
  useEffect(() => {
    document.querySelector('.modes .active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [mode])
  const has3d = useStore((s) => !!s.project.shape?.object)
  const quick = useQuickStatus()
  const show3d = useStore((s) => s.show3d)
  const projectsOpen = useStore((s) => s.projectsOpen)
  const saveState = useStore((s) => s.saveState)
  const pendingSvg = useStore((s) => s.pendingSvg)
  const pendingPicture = useStore((s) => s.pendingPicture)
  useShortcuts()
  useDropAnywhere()
  // the Model step is only there for 3D objects
  useEffect(() => {
    if (mode === 'model' && !has3d) set({ mode: 'draw' })
  }, [mode, has3d, set])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand" title="Glass Studio">
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path d="M2 2h9v9H2z" fill="#c2334d" />
            <path d="M13 2h9v13l-9-4z" fill="#2f6fbf" />
            <path d="M2 13h9v9H2z" fill="#e0a526" />
            <path d="M13 13l9 4v5h-9z" fill="#3f8f3a" />
          </svg>
          <span>Glass Studio</span>
        </div>
        <button className="projects-btn" onClick={() => set({ projectsOpen: true })} title="Open, create, import or back up projects">
          Projects
        </button>
        <input
          className="project-name"
          value={name}
          aria-label="Project name"
          title="Project name (click to rename)"
          onChange={(e) => update((p) => ({ ...p, name: e.target.value }), false)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
          onBlur={() => {
            if (!name.trim()) update((p) => ({ ...p, name: 'Untitled' }), false)
            useStore.getState().commitPending()
          }}
        />
        <span className={`save-state ${saveState}`} title={saveState === 'error' ? 'Saving to this browser failed. Export a backup from Projects.' : 'Saved in this browser'}>
          {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Not saved' : ''}
        </span>
        <nav className="modes">
          {(has3d ? MODES : MODES.slice(1)).map((m, i) => (
            <button key={m.id} className={mode === m.id ? 'active' : ''} onClick={() => set({ mode: m.id, selectedPiece: null })} title={`Step ${i + 1}: ${m.label} (key ${i + 1})`} aria-label={m.label} aria-description={m.id === 'draw' && quick.open ? openText(quick) : m.id === 'glass' && quick.unassigned && quick.pieces > 1 ? `${quick.unassigned} ${quick.unassigned === 1 ? 'piece' : 'pieces'} without glass` : undefined} aria-current={mode === m.id ? 'step' : undefined}>
              <span className="step-num" aria-hidden>
                {i + 1}
              </span>
              <span className="step-label">{m.label}</span>
              {m.id === 'draw' && quick.open > 0 && (
                <span className="tab-badge todo" aria-label={openText(quick)}>
                  {quick.open}
                </span>
              )}
              {m.id === 'glass' && quick.pieces > 1 && quick.unassigned > 0 && (
                <span className="tab-badge todo" aria-label={`${quick.unassigned} ${quick.unassigned === 1 ? 'piece' : 'pieces'} without glass`}>
                  {quick.unassigned}
                </span>
              )}
              {((m.id === 'draw' && quick.pieces > 1 && !quick.open) || (m.id === 'glass' && quick.pieces > 1 && !quick.unassigned)) && (
                <span className="tab-tick" aria-label="done" title={m.id === 'draw' ? `${quick.pieces} pieces, all closed` : 'Every piece has glass'}>
                  ✓
                </span>
              )}
              {m.id === 'check' && quick.pieces > 1 && <CheckBadge />}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <button className="palette-btn" onClick={() => setPaletteOpen(true)} title="Search everything: steps, tools, projects, commands (Ctrl+K)">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l4.5 4.5" />
            </svg>
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          {has3d && mode !== 'model' && mode !== 'layout' && mode !== 'print' && (
            <button className={show3d ? 'active' : ''} onClick={() => set({ show3d: !show3d })}>
              3D view
            </button>
          )}
          <button onClick={() => setLibOpen(true)}>My glass</button>
          <button className={`display-btn ${followers ? 'on' : ''}`} onClick={() => setDisplayOpen(true)} title={followers ? 'Themes and second window (connected)' : 'Themes and second window'} aria-label="Display: themes and second window">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
              <rect x="2.5" y="4" width="13" height="10" rx="1.5" />
              <path d="M18 9h2a1.5 1.5 0 011.500 1.500v8A1.500 1.500 0 0120 20h-9a1.500 1.500 0 01-1.500-1.500V17M6 17.500h1" />
            </svg>
          </button>
          <button className="icon-text" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon>
              <path d="M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3" />
            </Icon>
            <span>Undo</span>
          </button>
          <button className="icon-text" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Icon>
              <path d="M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3" />
            </Icon>
            <span>Redo</span>
          </button>
        </div>
      </header>
      <main className={`workspace ${panelOpen ? '' : 'panel-closed'}`}>
        {mode === 'model' && <ModelMode />}
        {mode !== 'print' && mode !== 'layout' && mode !== 'model' && (
          <aside className="toolbar">
            {toolsOf(mode).map((t) => (
                <button key={t.id} className={tool === t.id ? 'active' : ''} title={`${t.label} (${t.key})`} aria-pressed={tool === t.id} onClick={() => { t.pick(); if (IN_PANEL.has(t.id)) showPanel(true) }}>
                  <Icon>{t.icon}</Icon>
                  <span>{t.short}</span>
                </button>
              ))}
            <div className="spacer" />
            <button title="Zoom in (+)" onClick={() => window.dispatchEvent(new CustomEvent('gs-zoom', { detail: 1.25 }))}>
              <Icon>
                <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M8 11h6M11 8v6" />
              </Icon>
              <span>In</span>
            </button>
            <button title="Zoom out (-)" onClick={() => window.dispatchEvent(new CustomEvent('gs-zoom', { detail: 0.8 }))}>
              <Icon>
                <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M8 11h6" />
              </Icon>
              <span>Out</span>
            </button>
            <button title="Fit to screen (F)" onClick={() => window.dispatchEvent(new Event('gs-fit'))}>
              <Icon>
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </Icon>
              <span>Fit</span>
            </button>
          </aside>
        )}
        {mode === 'draw' && (
          <>
            <Canvas overlay={<EmptyGuide />}>
              <DrawOverlay />
            </Canvas>
            <DrawPanel />
          </>
        )}
        {mode === 'glass' && <GlassMode />}
        {mode === 'accessories' && <AccessoriesMode />}
        {mode === 'check' && <CheckMode />}
        {mode === 'seams' && <SeamsMode />}
        {mode === 'layout' && <LayoutMode />}
        {mode === 'print' && <PrintMode />}
        {mode === 'build' && <BuildMode />}
        <ObjectView />
        <button className="panel-toggle" aria-expanded={panelOpen} onClick={() => showPanel(!panelOpen)}>
          {panelOpen ? 'Hide options' : 'Options'}
          {!panelOpen && mode === 'draw' && <ToReview />}
        </button>
      </main>
      <Timeline />
      {libOpen && <LibraryDialog onClose={() => setLibOpen(false)} />}
      {projectsOpen && <ProjectsDialog onClose={() => set({ projectsOpen: false })} />}
      {pendingSvg && <SvgImportDialog pending={pendingSvg} />}
      {pendingPicture && <PictureDialog key={pendingPicture.dataUrl} pending={pendingPicture} />}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onLibrary={() => setLibOpen(true)} onDisplay={() => setDisplayOpen(true)} />}
      {displayOpen && <DisplayDialog onClose={() => setDisplayOpen(false)} />}
      <OtherWindow />
      <AppToast />
    </div>
  )
}
