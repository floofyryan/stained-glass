import { create } from 'zustand'
import { newProject, starterLibrary, uid } from '../model/defaults'
import type { GlassSheet, LeadLine, Project } from '../model/types'

export type Mode = 'draw' | 'glass' | 'check' | 'seams' | 'layout' | 'print'
export type Tool = 'select' | 'line' | 'curve' | 'pen' | 'pan' | 'image'

type State = {
  project: Project
  library: GlassSheet[]
  past: Project[]
  future: Project[]
  mode: Mode
  tool: Tool
  selection: string[]
  /** id of the piece selected in glass/check modes */
  selectedPiece: string | null
  activeGlass: string | null
  snapGrid: boolean
  gridSize: number
  showNumbers: boolean
  litPreview: boolean
  focus: { x: number; y: number; nonce: number } | null
  loaded: boolean
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  projectsOpen: boolean
}

type Actions = {
  /** Apply a change to the project, recording an undo step unless history is false. */
  update: (fn: (p: Project) => Project, history?: boolean) => void
  /** Record the current project as an undo step (call before a series of history-less updates). */
  checkpoint: () => void
  undo: () => void
  redo: () => void
  loadProject: (p: Project) => void
  setLibrary: (fn: (l: GlassSheet[]) => GlassSheet[]) => void
  set: (partial: Partial<State>) => void
  addLines: (lines: LeadLine[]) => void
  deleteLines: (ids: string[]) => void
  focusOn: (x: number, y: number) => void
}

const MAX_HISTORY = 200

export const useStore = create<State & Actions>((set, get) => ({
  project: newProject(),
  library: starterLibrary(),
  past: [],
  future: [],
  mode: 'draw',
  tool: 'line',
  selection: [],
  selectedPiece: null,
  activeGlass: null,
  snapGrid: false,
  gridSize: 0.25,
  showNumbers: true,
  litPreview: false,
  focus: null,
  loaded: false,
  saveState: 'idle',
  projectsOpen: false,

  update: (fn, history = true) => {
    const { project, past } = get()
    const next = { ...fn(project), updatedAt: Date.now() }
    if (history) set({ project: next, past: [...past.slice(-MAX_HISTORY + 1), project], future: [] })
    else set({ project: next })
  },
  checkpoint: () => {
    const { project, past } = get()
    set({ past: [...past.slice(-MAX_HISTORY + 1), project], future: [] })
  },
  undo: () => {
    const { past, project, future } = get()
    if (!past.length) return
    const prev = past[past.length - 1]
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], selection: [] })
  },
  redo: () => {
    const { past, project, future } = get()
    if (!future.length) return
    const [next, ...rest] = future
    set({ project: next, past: [...past, project], future: rest, selection: [] })
  },
  loadProject: (p) => set({ project: p, past: [], future: [], selection: [], selectedPiece: null, activeGlass: null }),
  setLibrary: (fn) => set({ library: fn(get().library) }),
  set: (partial) => set(partial),
  addLines: (lines) => get().update((p) => ({ ...p, lines: [...p.lines, ...lines] })),
  deleteLines: (ids) => {
    if (!ids.length) return
    const s = new Set(ids)
    get().update((p) => ({ ...p, lines: p.lines.filter((l) => !s.has(l.id)) }))
    set({ selection: [] })
  },
  focusOn: (x, y) => set({ focus: { x, y, nonce: Math.random() } }),
}))

export const newLineId = () => uid('ln_')
