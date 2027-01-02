import { LayoutMode } from './ui/LayoutMode'
import { PrintMode } from './ui/PrintMode'
import { ProjectsDialog } from './ui/ProjectsDialog'
import { SvgImportDialog } from './ui/SvgImportDialog'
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
import { GlassPanel } from './ui/GlassPanel'
import { GlassFills } from './ui/glassLayers'
import { usePieces } from './store/analysis'
import { assignPiece } from './store/assign'
import { LibraryDialog } from './ui/LibraryDialog'
import { useState } from 'react'
import { CheckMode } from './ui/CheckMode'
import { AccessoriesMode } from './ui/AccessoriesMode'
import { SeamsMode } from './ui/SeamsMode'
import { SettingsPage } from './ui/SettingsPage'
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
  { id: 'pan', label: 'Move the view (or hold Space)', short: 'Pan', key: 'H', icon: <path d="M12 3v18M3 12h18M12 3l-3 3m3-3l3 3M12 21l-3-3m3 3l3-3M3 12l3-3m-3 3l3 3M21 12l-3-3m3 3l-3 3" /> },
]

const DRAW_TOOLS: Tool[] = ['select', 'line', 'curve', 'shape', 'text', 'image', 'pan']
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
      // the drawing is out of sight behind the settings: only the keys that go to a step do anything
      if (st.settingsAt && (mod || !/^[1-8]$/.test(e.key))) {
        // the browser's own undo would jump back into the last box typed in
        if (mod && /^[zy]$/i.test(e.key)) e.preventDefault()
        return
      }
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
      if (mod || e.altKey || takesLetters(t)) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.mode === 'accessories') {
        st.deleteAccessories(st.selection)
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.mode === 'draw') {
        const pic = st.tool === 'image' ? (st.project.traces ?? []).find((x) => x.id === st.selectedTrace && !x.locked) : undefined
        if (st.selection.length) st.deleteLines(st.selection)
        else if (pic) {
          st.update((p) => ({ ...p, traces: (p.traces ?? []).filter((x) => x.id !== pic.id) }), { label: 'Removed picture', kind: 'picture' })
          st.set({ selectedTrace: null })
        }
        return
      }
      const k = e.key.toLowerCase()
      // number keys go to the steps (Model is step 1 for 3D objects)
      const modes = st.project.shape?.object ? MODES : MODES.slice(1)
      const step = modes[Number(k) - 1]
      if (step && /^[1-8]$/.test(k)) {
        st.set({ mode: step.id, selectedPiece: null })
        return
      }
      const tool = toolsOf(st.mode).find((x) => x.key.toLowerCase() === k)
      if (tool) {
        // a tool that opens a text box shouldn't start it off with its own key
        e.preventDefault()
        tool.pick()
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

/** Messages from anywhere in the app (e.g. a save that could not happen). */
function AppToast() {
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

function GlassMode() {
  const { pieces, assigned } = usePieces()
  const active = useStore((s) => s.activeGlass)
  const selectedPiece = useStore((s) => s.selectedPiece)
  const { set } = useStore.getState()
  return (
    <>
      <Canvas
        onPieceClick={(pid, _p, mods) => {
          const piece = pieces.find((p) => p.id === pid)
          if (!piece) return set({ selectedPiece: null })
          if (mods.shift) return set({ activeGlass: assigned.get(piece.id)?.glassId ?? null, selectedPiece: pid })
          if (active === '') assignPiece(piece, { glassId: undefined })
          else if (active) assignPiece(piece, { glassId: active })
          set({ selectedPiece: pid })
        }}
      >
        <GlassFills highlight={selectedPiece} />
      </Canvas>
      <GlassPanel />
    </>
  )
}

export default function App() {
  const mode = useStore((s) => s.mode)
  const tool = useStore((s) => (s.mode === 'accessories' ? s.accessoryTool : s.tool))
  const name = useStore((s) => s.project.name)
  const canUndo = useStore((s) => !s.settingsAt && (s.cursor > 0 || !!s.pendingBase))
  const canRedo = useStore((s) => !s.settingsAt && s.cursor < s.steps.length)
  const settings = useStore((s) => !!s.settingsAt)
  // the step on screen: none while the settings cover it
  const step = settings ? null : mode
  const { set, undo, redo, update } = useStore.getState()
  const [libOpen, setLibOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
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
  const has3d = useStore((s) => !!s.project.shape?.object)
  const quick = useQuickStatus()
  const show3d = useStore((s) => s.show3d)
  const projectsOpen = useStore((s) => s.projectsOpen)
  const saveState = useStore((s) => s.saveState)
  const pendingSvg = useStore((s) => s.pendingSvg)
  useShortcuts()
  useDropAnywhere()
  // the Model step is only there for 3D objects
  useEffect(() => {
    if (mode === 'model' && !has3d) set({ mode: 'draw' })
  }, [mode, has3d, set])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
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
            <button key={m.id} className={step === m.id ? 'active' : ''} onClick={() => set({ mode: m.id, selectedPiece: null })} title={`Step ${i + 1}: ${m.label} (key ${i + 1})`} aria-label={m.label} aria-description={m.id === 'draw' && quick.open ? openText(quick) : m.id === 'glass' && quick.unassigned && quick.pieces > 1 ? `${quick.unassigned} ${quick.unassigned === 1 ? 'piece' : 'pieces'} without glass` : undefined} aria-current={step === m.id ? 'step' : undefined}>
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
          {has3d && step && step !== 'model' && step !== 'layout' && step !== 'print' && (
            <button className={show3d ? 'active' : ''} onClick={() => set({ show3d: !show3d })}>
              3D view
            </button>
          )}
          <button onClick={() => setLibOpen(true)}>My glass</button>
          <button className={`icon-text ${settings ? 'active' : ''}`} aria-pressed={settings} onClick={() => set({ settingsAt: settings ? null : 'top' })} title="Settings: your jigs, size limits, tools and defaults" aria-label="Settings">
            <Icon>
              <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
              <circle cx="15" cy="7" r="2.2" />
              <circle cx="9" cy="17" r="2.2" />
            </Icon>
            <span>Settings</span>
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
      <main className="workspace">
        {settings && <SettingsPage onLibrary={() => setLibOpen(true)} />}
        {step === 'model' && <ModelMode />}
        {step && step !== 'print' && step !== 'layout' && step !== 'model' && (
          <aside className="toolbar">
            {toolsOf(step).map((t) => (
                <button key={t.id} className={tool === t.id ? 'active' : ''} title={`${t.label} (${t.key})`} aria-pressed={tool === t.id} onClick={t.pick}>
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
        {step === 'draw' && (
          <>
            <Canvas overlay={<EmptyGuide />}>
              <DrawOverlay />
            </Canvas>
            <DrawPanel />
          </>
        )}
        {step === 'glass' && <GlassMode />}
        {step === 'accessories' && <AccessoriesMode />}
        {step === 'check' && <CheckMode />}
        {step === 'seams' && <SeamsMode />}
        {step === 'layout' && <LayoutMode />}
        {step === 'print' && <PrintMode />}
        {step && <ObjectView />}
      </main>
      {step && <Timeline />}
      {libOpen && <LibraryDialog onClose={() => setLibOpen(false)} />}
      {projectsOpen && <ProjectsDialog onClose={() => set({ projectsOpen: false })} />}
      {pendingSvg && <SvgImportDialog pending={pendingSvg} />}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} onLibrary={() => setLibOpen(true)} />}
      <AppToast />
    </div>
  )
}
