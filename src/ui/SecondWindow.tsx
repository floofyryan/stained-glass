/** What a second window shows: the design from the main window, another way, with just a strip to choose which. */
import { useEffect } from 'react'
import { AppToast } from '../App'
import { useStore } from '../store/store'
import { SECOND_VIEWS, secondHash, useWindows } from '../store/windows'
import { BuildMode } from './BuildMode'
import { GlassMode } from './GlassMode'
import { LayoutMode } from './LayoutMode'
import { ObjectView } from './ObjectView'
import { PrintMode } from './PrintMode'

/** Go back to being an ordinary window. */
const leave = () => {
  location.hash = ''
  location.reload()
}

export function SecondWindow() {
  const linked = useWindows((s) => s.linked)
  const mode = useStore((s) => s.mode)
  const name = useStore((s) => s.project.name)
  const picked = useStore((s) => s.selectedPiece)
  const { set, undo, redo } = useStore.getState()
  const view = SECOND_VIEWS.find((v) => v.mode === mode) ?? SECOND_VIEWS[0]
  useEffect(() => {
    document.title = `${view.label}: ${name}`
    history.replaceState(null, '', secondHash(view.mode))
  }, [view, name])
  // a piece picked in the main window is brought into sight here
  useEffect(() => {
    if (picked) document.querySelector('.placed.hl')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [picked, mode])
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || !(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k !== 'z' && k !== 'y') return
      e.preventDefault()
      if (k === 'y' || e.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [undo, redo])
  return (
    <div className="app second">
      <header className="topbar">
        <strong className="second-name">{linked ? name : 'Second window'}</strong>
        <div className="seg" role="group" aria-label="What this window shows">
          {SECOND_VIEWS.map((v) => (
            <button key={v.mode} className={v.mode === view.mode ? 'active' : ''} aria-pressed={v.mode === view.mode} title={v.hint} onClick={() => set({ mode: v.mode })}>
              {v.label}
            </button>
          ))}
        </div>
        <span className={`second-state ${linked ? 'on' : ''}`} role="status">
          {linked ? 'Following your design' : 'Not connected'}
        </span>
        <div className="top-actions">
          <button onClick={leave}>Use as main window</button>
        </div>
      </header>
      {linked ? (
        <main className="workspace">
          {view.mode === 'layout' && <LayoutMode />}
          {view.mode === 'print' && <PrintMode />}
          {view.mode === 'glass' && <GlassMode />}
          {view.mode === 'build' && <BuildMode />}
          <ObjectView />
        </main>
      ) : (
        <main className="workspace second-wait">
          <h2>Looking for your design window</h2>
          <p>Open Glass Studio in another window of this browser and this one will follow it.</p>
        </main>
      )}
      <AppToast />
    </div>
  )
}
