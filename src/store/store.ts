import { panelOf } from '../geometry/outline'
import { create } from 'zustand'
import { newProject, starterLibrary, uid } from '../model/defaults'
import type { Pt, GlassSheet, LeadLine, PaintStroke, PieceAssignment, Project } from '../model/types'
import { DEFAULT_MOTIF, type MotifKind, type MotifOptions } from '../geometry/motifs'
import { type ShapeKind, type Symmetry } from '../geometry/shapes'
import { FILL_SIZES, type FillOptions } from '../geometry/fills'
import { followLines } from '../geometry/sections'
import { repeatCopies } from '../geometry/object3d'
import { describe, diffProjects, isEmpty, keepProgress, type Step, type StepEdit, type StepMeta } from './timeline'
import { applyFeature, runEdit } from './features'
import { featureName } from '../features/describe'
import { OBJECT_LABELS } from '../geometry/object3d'
import { replay, sourceIn } from './replay'
import type { Motif } from '../model/fileFormat'
import { SHAPE_LABELS } from '../geometry/outline'

function editLabel(e: StepEdit, old: string): string {
  if (e.kind === 'shape') return `Shape: ${SHAPE_LABELS[e.shape?.kind ?? 'rect']}`
  if (e.kind === 'object') return `${OBJECT_LABELS[e.params.kind]} sizes`
  if (e.kind === 'border') return `Border ${Math.round(e.width * 100) / 100}"`
  return old
}

export type Mode = 'model' | 'draw' | 'glass' | 'check' | 'seams' | 'layout' | 'print' | 'build'
export type Tool = 'select' | 'line' | 'curve' | 'pen' | 'shape' | 'pan' | 'image' | 'fill' | 'measure' | 'paint'

/** An SVG waiting in the import dialog. */
export type PendingSvg = { name: string; text: string }

/** Lines and the glass in their pieces, placed about (0, 0). */
export type Clip = { lines: LeadLine[]; glass: Omit<PieceAssignment, 'id'>[]; paint?: Omit<PaintStroke, 'id'>[] }

type State = {
  project: Project
  library: GlassSheet[]
  /** the timeline: the project before the first step, the steps, and how many are in effect */
  start: Project
  steps: Step[]
  cursor: number
  /** the marker got here by undoing (not by choosing a step on the timeline) */
  undone: boolean
  /** project before a history-less gesture (drag, slider) that hasn't become a step yet */
  pendingBase: Project | null
  pendingMeta: StepMeta | null
  /** a feature step being edited (its settings shown in the timeline) */
  editingStep: string | null
  mode: Mode
  tool: Tool
  selection: string[]
  /** the piece last clicked in Draw, for as long as the selection it made stands */
  face: { at: Pt; sel: string[] } | null
  /** id of the piece selected in glass/check modes */
  selectedPiece: string | null
  activeGlass: string | null
  /** catch on corners, lines and edges while drawing and dragging */
  snapOn: boolean
  snapGrid: boolean
  gridSize: number
  showNumbers: boolean
  litPreview: boolean
  /** show the finished solder (or lead) in its colour */
  showSolder: boolean
  /** clicking pieces chooses which get the second tape */
  pickTape: boolean
  focus: { x: number; y: number; nonce: number } | null
  loaded: boolean
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  projectsOpen: boolean
  symmetry: Symmetry
  shape: { kind: ShapeKind | MotifKind; sides: number; innerRatio: number; motif: MotifOptions }
  /** the background the Fill tool draws, and where its rays start */
  fill: FillOptions & { from: 'click' | 'middle' | 'bottom' }
  /** the brush for painted details */
  brush: { width: number; erase: boolean }
  /** which stage clicking a piece on the bench marks (1 to 5) */
  stage: number
  /** Shift and Alt pressed on screen, for touch; `step` turns by 15° at a time */
  held: { shift: boolean; alt: boolean; step: boolean }
  /** what is being used to draw: fingers need bigger targets and on-screen buttons */
  pointerKind: 'mouse' | 'pen' | 'touch'
  /** picture selected for moving / resizing */
  selectedTrace: string | null
  pendingSvg: PendingSvg | null
  /** lines copied, about their own middle, with their glass */
  clip: Clip | null
  /** the user's own shapes, kept with the glass library */
  motifs: Motif[]
  /** lines just pasted: they move freely until something else is selected */
  loose: string[]
  /** lines a button would add, shown while it is pointed at */
  ghost: LeadLine[]
  /** show the floating 3D view (3D objects) */
  show3d: boolean
  /** 3D objects: the face under the pointer (in the net or the 3D view), and the face picked in the 3D view */
  hoverFace: number | null
  pickedFace: number | null
  /** 3D objects: letter the edges that are apart in the layout but meet on the object */
  seamLetters: boolean
  /** the 3D view sits beside the layout instead of floating over it */
  dock3d: boolean
}

type Actions = {
  /**
   * Apply a change to the project as a timeline step. Pass a label/kind/edit to
   * describe it; false makes it part of an ongoing gesture, which becomes one step
   * when the next step starts (or the timeline is used).
   */
  update: (fn: (p: Project) => Project, history?: boolean | StepMeta) => void
  /** Start a gesture: the following history-less updates become one step. */
  checkpoint: (meta?: StepMeta) => void
  /** Turn an ongoing gesture into a step now. */
  /** put back what a gesture has changed so far */
  cancelPending: () => void
  commitPending: () => void
  undo: () => void
  redo: () => void
  /** Move the timeline marker: the first n steps are in effect. */
  rollTo: (n: number) => void
  /** Re-run a feature step with new settings; later steps are replayed on top. */
  editStep: (id: string, edit: StepEdit) => string | null
  /** Re-run the starting point (a 3D object's first sizes) with new settings; every step is replayed on top. */
  editStart: (edit: StepEdit) => string | null
  /** Remove a step; later steps are replayed without it. */
  deleteStep: (id: string) => void
  /** Drop the steps after the marker. */
  discardAfterMarker: () => void
  loadProject: (p: Project) => void
  setLibrary: (fn: (l: GlassSheet[]) => GlassSheet[]) => void
  set: (partial: Partial<State>) => void
  addLines: (lines: LeadLine[], meta?: StepMeta) => void
  deleteLines: (ids: string[]) => void
  focusOn: (x: number, y: number) => void
}

const MAX_HISTORY = 300

const projectAt = (start: Project, steps: Step[], n: number) => (n === 0 ? start : steps[n - 1].after)

/** Insert a step made from `before` → `after` at the marker; later steps replay on top. */
function insertStep(st: { start: Project; steps: Step[]; cursor: number }, before: Project, after: Project, meta: StepMeta) {
  const diff = diffProjects(before, after)
  if (isEmpty(diff)) return null
  const d = describe(diff)
  const step: Step = { id: uid('st_'), label: meta.label ?? d.label, kind: meta.kind ?? d.kind, edit: meta.edit, at: Date.now(), diff, after }
  const head = st.steps.slice(0, st.cursor)
  const tail = replay(st.steps.slice(st.cursor), before, after, { start: st.start, steps: [...head, step] })
  let steps = [...head, step, ...tail]
  let start = st.start
  let cursor = st.cursor + 1
  // fold the oldest steps into the start when the timeline gets long
  if (steps.length > MAX_HISTORY) {
    const k = steps.length - MAX_HISTORY
    start = steps[k - 1].after
    steps = steps.slice(k)
    cursor = Math.max(0, cursor - k)
  }
  return { start, steps, cursor }
}

export const useStore = create<State & Actions>((set, get) => ({
  project: newProject(),
  library: starterLibrary(),
  start: newProject(),
  steps: [],
  cursor: 0,
  undone: false,
  pendingBase: null,
  pendingMeta: null,
  editingStep: null,
  mode: 'draw',
  tool: 'line',
  selection: [],
  face: null,
  selectedPiece: null,
  activeGlass: null,
  snapOn: true,
  snapGrid: false,
  gridSize: 0.25,
  showNumbers: true,
  litPreview: false,
  showSolder: false,
  pickTape: false,
  focus: null,
  loaded: false,
  saveState: 'idle',
  projectsOpen: false,
  symmetry: { mode: 'off', count: 8, mirror: false },
  shape: { kind: 'rect', sides: 6, innerRatio: 0.5, motif: DEFAULT_MOTIF },
  fill: { kind: 'diamond', ...FILL_SIZES.diamond, count: 8, from: 'click' },
  brush: { width: 1 / 16, erase: false },
  stage: 1,
  held: { shift: false, alt: false, step: false },
  pointerKind: typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'mouse',
  selectedTrace: null,
  pendingSvg: null,
  clip: null,
  motifs: [],
  loose: [],
  ghost: [],
  show3d: true,
  hoverFace: null,
  pickedFace: null,
  seamLetters: true,
  dock3d: false,

  update: (fn, history = true) => {
    if (history === false) {
      const { project, pendingBase } = get()
      const next = { ...followLines(project, fn(project)), updatedAt: Date.now() }
      set({ project: next, pendingBase: pendingBase ?? project })
      return
    }
    get().commitPending()
    const st = get()
    const next = { ...followLines(st.project, fn(st.project)), updatedAt: Date.now() }
    const r = insertStep(st, st.project, next, history === true ? {} : history)
    set(r ? { ...r, project: next } : { project: next })
  },
  checkpoint: (meta) => {
    get().commitPending()
    set({ pendingBase: get().project, pendingMeta: meta ?? null })
  },
  cancelPending: () => {
    const { pendingBase, project } = get()
    if (pendingBase) set({ project: keepProgress(pendingBase, project), pendingBase: null, pendingMeta: null })
  },
  commitPending: () => {
    const st = get()
    if (!st.pendingBase) return
    const r = insertStep(st, st.pendingBase, st.project, st.pendingMeta ?? {})
    set({ ...(r ?? {}), pendingBase: null, pendingMeta: null })
  },
  undo: () => {
    get().commitPending()
    if (get().cursor > 0) {
      get().rollTo(get().cursor - 1)
      set({ undone: true })
    }
  },
  redo: () => {
    get().commitPending()
    if (get().cursor < get().steps.length) {
      const was = get().undone
      get().rollTo(get().cursor + 1)
      set({ undone: was })
    }
  },
  rollTo: (n) => {
    get().commitPending()
    const { start, steps } = get()
    const c = Math.max(0, Math.min(steps.length, n))
    set({ cursor: c, undone: false, project: keepProgress(projectAt(start, steps, c), get().project), selection: [], selectedPiece: null })
  },
  editStep: (id, edit) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const i = steps.findIndex((s) => s.id === id)
    if (i < 0) return 'That step is gone.'
    const before = projectAt(start, steps, i)
    let label = editLabel(edit, steps[i].label)
    let after: Project | { error: string }
    if (edit.kind === 'feature') {
      const r = applyFeature(before, edit.feature, { source: sourceIn(start, steps.slice(0, i)) })
      after = 'error' in r ? r : r.project
      if (!('error' in r)) {
        label = featureName(edit.feature, r.result.op)
        if (r.result.feature) edit = { ...edit, feature: r.result.feature }
      }
    } else after = runEdit(before, edit)
    if ('error' in after) return after.error
    const next = { ...after, updatedAt: Date.now() }
    const step: Step = { ...steps[i], edit, problem: undefined, diff: diffProjects(before, next), after: next, label }
    const head = [...steps.slice(0, i), step]
    const all = [...head, ...replay(steps.slice(i + 1), steps[i].after, next, { start, steps: head })]
    set({ steps: all, project: keepProgress(projectAt(start, all, cursor), get().project) })
    return null
  },
  editStart: (edit) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const r = runEdit(start, edit)
    if ('error' in r) return r.error
    const all = replay(steps, start, r)
    set({ start: r, steps: all, project: keepProgress(projectAt(r, all, cursor), get().project) })
    return null
  },
  deleteStep: (id) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const i = steps.findIndex((s) => s.id === id)
    if (i < 0) return
    const head = steps.slice(0, i)
    const all = [...head, ...replay(steps.slice(i + 1), steps[i].after, projectAt(start, steps, i), { start, steps: head })]
    const c = cursor > i ? cursor - 1 : cursor
    set({ steps: all, cursor: c, project: keepProgress(projectAt(start, all, c), get().project), editingStep: null, selection: [] })
  },
  discardAfterMarker: () => {
    get().commitPending()
    set({ steps: get().steps.slice(0, get().cursor) })
  },
  loadProject: (p) => set({ project: p, start: p, steps: [], cursor: 0, undone: false, pendingBase: null, pendingMeta: null, editingStep: null, selection: [], loose: [], selectedPiece: null, activeGlass: null, selectedTrace: null }),
  setLibrary: (fn) => set({ library: fn(get().library) }),
  set: (partial) => set(partial),
  addLines: (lines, meta) => {
    const { symmetry } = get()
    get().update((p) => {
      const copies = repeatCopies(lines, symmetry, panelOf(p.width, p.height, p.shape), p.lines, newLineId)
      return { ...p, lines: [...p.lines, ...lines, ...copies] }
    }, meta ?? true)
  },
  deleteLines: (ids) => {
    if (!ids.length) return
    const s = new Set(ids)
    get().update((p) => ({ ...p, lines: p.lines.filter((l) => !s.has(l.id)) }))
    set({ selection: [] })
  },
  focusOn: (x, y) => set({ focus: { x, y, nonce: Math.random() } }),
}))

export const newLineId = () => uid('ln_')
