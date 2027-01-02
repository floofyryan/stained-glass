import { panelOf } from '../geometry/outline'
import { create } from 'zustand'
import { newProject, starterLibrary, uid } from '../model/defaults'
import { copperChoices, defaultWorkshop, type Workshop } from '../model/workshop'
import type { CopperKind, CopperLine, Fitting, FittingKind, GlassSheet, LeadLine, Project, Pt } from '../model/types'
import type { LayoutPlan } from './analysis'
import { dedupeLines, type ShapeKind, type Symmetry } from '../geometry/shapes'
import { eachCopper, onGlass } from '../geometry/copper'
import { carryFittings, FITTINGS, GEM_COLOR, repeatFittings } from '../geometry/fittings'
import type { TextAround, WireStyle } from '../geometry/text'
import { repeatCopies } from '../geometry/object3d'
import { describe, diffProjects, isEmpty, mapDiff, rebase, type Step, type StepEdit, type StepMeta } from './timeline'
import { applyText, runEdit, type TextSettings } from './features'
import { faceRemap, OBJECT_LABELS } from '../geometry/object3d'
import { SHAPE_LABELS } from '../geometry/outline'

/** When an object's sizes change, later steps' lines and glass follow their faces. */
function remapSteps(steps: Step[], from: Project, to: Project): Step[] {
  const a = from.shape?.object
  const b = to.shape?.object
  if (!a || !b || a === b) return steps
  const m = faceRemap(a, b)
  const out: Step[] = []
  for (const s of steps) {
    out.push({ ...s, diff: mapDiff(s.diff, m.line, m.point, (fs) => carryFittings(fs, a, b)) })
    // a later step that changes the object again maps from its own object onwards
    if ('shape' in s.diff.fields) return [...out, ...steps.slice(out.length)]
  }
  return out
}

function editLabel(e: StepEdit, old: string): string {
  if (e.kind === 'shape') return `Shape: ${SHAPE_LABELS[e.shape?.kind ?? 'rect']}`
  if (e.kind === 'object') return `${OBJECT_LABELS[e.params.kind]} sizes`
  if (e.kind === 'border') return `Border ${Math.round(e.width * 100) / 100}"`
  if (e.kind === 'text') return textLabel(e.text)
  return old
}

const textLabel = (t: TextSettings) => {
  const words = t.value.trim()
  return `Text “${words.length > 14 ? `${words.slice(0, 13).trim()}…` : words}”`
}

export type Mode = 'model' | 'draw' | 'glass' | 'accessories' | 'check' | 'seams' | 'layout' | 'print'
/** Draw's tools. The pen belongs to the Accessories step. */
export type Tool = 'select' | 'line' | 'curve' | 'shape' | 'text' | 'pan' | 'image'
export type AccessoryTool = 'select' | 'pen' | 'line' | 'curve' | 'shape' | 'text' | 'fitting' | 'pan'

/** An SVG waiting in the import dialog. */
export type PendingSvg = { name: string; text: string }

/** The parts of the Settings page that can be gone to directly. */
export type SettingsPart = 'top' | 'jigs' | 'sizes' | 'tools' | 'copper' | 'print' | 'seams' | 'sheets'

type State = {
  project: Project
  library: GlassSheet[]
  /** your tools and limits, for every project */
  workshop: Workshop
  /** the Settings page is open, at this part of it; it covers the step you're on */
  settingsAt: SettingsPart | null
  /** the timeline: the project before the first step, the steps, and how many are in effect */
  start: Project
  steps: Step[]
  cursor: number
  /** project before a history-less gesture (drag, slider) that hasn't become a step yet */
  pendingBase: Project | null
  pendingMeta: StepMeta | null
  /** a feature step being edited (its settings shown in the timeline) */
  editingStep: string | null
  mode: Mode
  tool: Tool
  accessoryTool: AccessoryTool
  /** what the next copper is drawn with; each material remembers its own size */
  copperPen: { kind: CopperKind; wire: number; tape: number }
  /** the hardware to put down next; each kind remembers its own size */
  fitting: { kind: FittingKind; sizes: Partial<Record<FittingKind, number>>; color: string }
  /** what the text tool writes; the words are shared, the rest is kept for each step */
  text: { value: string; turn: number; /** just put down: no preview until it is changed */ placed?: boolean; lead: { height: number; around: TextAround; glassId: string }; copper: { height: number; style: WireStyle } }
  /** ids of what is picked: lead, or copper and hardware in the Accessories step */
  selection: string[]
  /** id of the piece selected in glass/check modes */
  selectedPiece: string | null
  activeGlass: string | null
  snapGrid: boolean
  gridSize: number
  showNumbers: boolean
  litPreview: boolean
  /** `span`: how much of the design to show, in inches */
  focus: { x: number; y: number; span?: number; nonce: number } | null
  /** going through the problems one at a time: the one on show, its place in the list, the fix picked, and what has been decided so far */
  review: { key: string; place: number; pick: number; yes: number; no: number } | null
  loaded: boolean
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  projectsOpen: boolean
  symmetry: Symmetry
  shape: { kind: ShapeKind; sides: number; innerRatio: number }
  /** picture selected for moving / resizing */
  selectedTrace: string | null
  pendingSvg: PendingSvg | null
  /** show the floating 3D view (3D objects) */
  show3d: boolean
  /** 3D objects: the face under the pointer (in the net or the 3D view), and the face picked in the 3D view */
  hoverFace: number | null
  pickedFace: number | null
  /** 3D objects: letter the edges that are apart in the layout but meet on the object */
  seamLetters: boolean
  /** the 3D view sits beside the layout instead of floating over it */
  dock3d: boolean
  /** the cut just recorded: the plan as cut stays on show, and can be undone, until the design or the glass changes */
  cut: { project: Project; before: GlassSheet[]; after: GlassSheet[]; plan: LayoutPlan; sheets: number; scraps: number } | null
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
  setWorkshop: (patch: Partial<Workshop>) => void
  set: (partial: Partial<State>) => void
  addLines: (lines: LeadLine[]) => void
  deleteLines: (ids: string[]) => void
  /** Lay copper along these lines with the current material, repeated by symmetry and kept on the glass. */
  addCopper: (lines: LeadLine[]) => void
  /** Put hardware down, repeated by symmetry; returns the id of the one put down. */
  addFitting: (f: Omit<Fitting, 'id'>) => string
  /** Remove copper and hardware. */
  deleteAccessories: (ids: string[]) => void
  /** Add the symmetric copies of some copper and hardware; returns the new ids. */
  repeatAccessories: (ids: string[]) => string[]
  /** The text tool's settings for the step in use, at a point. */
  textAt: (at: Pt) => TextSettings
  /** Write the text there; says what is wrong if it can't. */
  addText: (at: Pt) => string | null
  focusOn: (x: number, y: number, span?: number) => void
  /** Leave these problems as they are, or (false) bring them back. */
  decline: (keys: string[], on?: boolean) => void
}

const MAX_HISTORY = 300

/** Room for the 3D view beside the drawing? On small screens it starts closed. */
export const roomy = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(min-width: 1100px)').matches

const stepAt = (start: Project, steps: Step[], n: number) => (n === 0 ? start : steps[n - 1].after)
/** The design at a point in the timeline. What you've declined is about now, so it doesn't go back with it. */
const projectAt = (start: Project, steps: Step[], n: number): Project => {
  const p = stepAt(start, steps, n)
  const now = useStore.getState().project
  return now.id === p.id && now.declined !== p.declined ? { ...p, declined: now.declined } : p
}

/** Insert a step made from `before` → `after` at the marker; later steps replay on top. */
function insertStep(st: { start: Project; steps: Step[]; cursor: number }, before: Project, after: Project, meta: StepMeta) {
  const diff = diffProjects(before, after)
  if (isEmpty(diff)) return null
  const d = describe(diff)
  const step: Step = { id: uid('st_'), label: meta.label ?? d.label, kind: meta.kind ?? d.kind, edit: meta.edit, at: Date.now(), diff, after }
  const head = st.steps.slice(0, st.cursor)
  const tail = rebase(st.steps.slice(st.cursor), after)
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
  workshop: defaultWorkshop(),
  settingsAt: null,
  start: newProject(),
  steps: [],
  cursor: 0,
  pendingBase: null,
  pendingMeta: null,
  editingStep: null,
  mode: 'draw',
  tool: 'line',
  accessoryTool: 'pen',
  copperPen: { kind: 'wire', wire: 0.04, tape: 3 / 16 },
  fitting: { kind: 'hinge', sizes: {}, color: GEM_COLOR },
  text: { value: '', turn: 0, lead: { height: 3, around: 'box', glassId: '' }, copper: { height: 1, style: 'script' } },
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
  symmetry: { mode: 'off', count: 8, mirror: false },
  shape: { kind: 'rect', sides: 6, innerRatio: 0.5 },
  selectedTrace: null,
  pendingSvg: null,
  show3d: roomy(),
  hoverFace: null,
  pickedFace: null,
  seamLetters: true,
  dock3d: true,
  cut: null,
  review: null,

  update: (fn, history = true) => {
    if (history === false) {
      const { project, pendingBase } = get()
      const next = { ...fn(project), updatedAt: Date.now() }
      set({ project: next, pendingBase: pendingBase ?? project })
      return
    }
    get().commitPending()
    const st = get()
    const next = { ...fn(st.project), updatedAt: Date.now() }
    const r = insertStep(st, st.project, next, history === true ? {} : history)
    set(r ? { ...r, project: next } : { project: next })
  },
  checkpoint: (meta) => {
    get().commitPending()
    set({ pendingBase: get().project, pendingMeta: meta ?? null })
  },
  commitPending: () => {
    const st = get()
    if (!st.pendingBase) return
    const r = insertStep(st, st.pendingBase, st.project, st.pendingMeta ?? {})
    set({ ...(r ?? {}), pendingBase: null, pendingMeta: null })
  },
  undo: () => {
    get().commitPending()
    if (get().cursor > 0) get().rollTo(get().cursor - 1)
  },
  redo: () => {
    get().commitPending()
    if (get().cursor < get().steps.length) get().rollTo(get().cursor + 1)
  },
  rollTo: (n) => {
    get().commitPending()
    const { start, steps } = get()
    const c = Math.max(0, Math.min(steps.length, n))
    set({ cursor: c, project: projectAt(start, steps, c), selection: [], selectedPiece: null })
  },
  editStep: (id, edit) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const i = steps.findIndex((s) => s.id === id)
    if (i < 0) return 'That step is gone.'
    const before = projectAt(start, steps, i)
    const after = runEdit(before, edit)
    if ('error' in after) return after.error
    const next = { ...after, updatedAt: Date.now() }
    const step: Step = { ...steps[i], edit, diff: diffProjects(before, next), after: next, label: editLabel(edit, steps[i].label) }
    const all = [...steps.slice(0, i), step, ...rebase(remapSteps(steps.slice(i + 1), steps[i].after, next), next)]
    set({ steps: all, project: projectAt(start, all, cursor) })
    return null
  },
  editStart: (edit) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const r = runEdit(start, edit)
    if ('error' in r) return r.error
    const all = rebase(remapSteps(steps, start, r), r)
    set({ start: r, steps: all, project: projectAt(r, all, cursor) })
    return null
  },
  deleteStep: (id) => {
    get().commitPending()
    const { start, steps, cursor } = get()
    const i = steps.findIndex((s) => s.id === id)
    if (i < 0) return
    const all = [...steps.slice(0, i), ...rebase(steps.slice(i + 1), projectAt(start, steps, i))]
    const c = cursor > i ? cursor - 1 : cursor
    set({ steps: all, cursor: c, project: projectAt(start, all, c), editingStep: null, selection: [] })
  },
  discardAfterMarker: () => {
    get().commitPending()
    set({ steps: get().steps.slice(0, get().cursor) })
  },
  loadProject: (p) => set({ project: p, start: p, steps: [], cursor: 0, pendingBase: null, pendingMeta: null, editingStep: null, selection: [], selectedPiece: null, activeGlass: null, selectedTrace: null, cut: null, review: null }),
  setLibrary: (fn) => set({ library: fn(get().library) }),
  setWorkshop: (patch) => {
    const workshop = { ...get().workshop, ...patch }
    // the pen moves to the nearest size you have
    const { copperPen } = get()
    const have = (kind: CopperKind) => copperChoices(workshop, kind).reduce((a, b) => (Math.abs(b.width - copperPen[kind]) < Math.abs(a.width - copperPen[kind]) ? b : a)).width
    set({ workshop, ...(patch.copper ? { copperPen: { ...copperPen, wire: have('wire'), tape: have('tape') } } : {}) })
  },
  set: (partial) => {
    // picked lead means nothing among the accessories, and the other way round
    const crossing = partial.mode && (partial.mode === 'accessories') !== (get().mode === 'accessories')
    // each step has its own problems
    const leaving = partial.mode && partial.mode !== get().mode
    // going to a step leaves the settings
    set({ ...(partial.mode ? { settingsAt: null } : {}), ...(crossing ? { selection: [] } : {}), ...(leaving ? { review: null } : {}), ...partial })
  },
  addLines: (lines) => {
    const { symmetry } = get()
    get().update((p) => {
      const copies = repeatCopies(lines, symmetry, panelOf(p.width, p.height, p.shape), p.lines, newLineId)
      // going back over a line that is already there adds nothing
      const fresh = dedupeLines(lines, p.lines)
      return fresh.length + copies.length ? { ...p, lines: [...p.lines, ...fresh, ...copies] } : p
    })
  },
  deleteLines: (ids) => {
    if (!ids.length) return
    const s = new Set(ids)
    get().update((p) => ({ ...p, lines: p.lines.filter((l) => !s.has(l.id)) }))
    set({ selection: [] })
  },
  addCopper: (drawn) => {
    const { symmetry, copperPen } = get()
    const { kind } = copperPen
    const width = copperPen[kind]
    get().update((p) => {
      const panel = panelOf(p.width, p.height, p.shape)
      const all = p.copper ?? []
      // going back over the same copper adds nothing; wire over tape does
      const same = all.filter((c) => c.kind === kind && c.width === width)
      const lines = onGlass(drawn, panel, newCopperId)
      const added = [...dedupeLines(lines, same), ...repeatCopies(lines, symmetry, panel, same, newCopperId)]
      return added.length ? { ...p, copper: [...all, ...added.map((l): CopperLine => ({ ...l, kind, width }))] } : p
    })
  },
  addFitting: (f) => {
    const { symmetry } = get()
    const one: Fitting = { ...f, id: newFittingId() }
    get().update((p) => {
      const all = p.fittings ?? []
      const copies = repeatFittings([one], symmetry, panelOf(p.width, p.height, p.shape), p.shape?.object, all, newFittingId)
      return { ...p, fittings: [...all, one, ...copies] }
    })
    return one.id
  },
  deleteAccessories: (ids) => {
    if (!ids.length) return
    const s = new Set(ids)
    const gone = (get().project.fittings ?? []).filter((f) => s.has(f.id))
    const k = FITTINGS[gone[0]?.kind ?? 'hinge']
    const only = gone.length === ids.length && gone.every((f) => f.kind === gone[0].kind)
    get().update((p) => ({
      ...p,
      ...(p.copper?.some((c) => s.has(c.id)) ? { copper: p.copper.filter((c) => !s.has(c.id)) } : {}),
      ...(p.fittings?.some((f) => s.has(f.id)) ? { fittings: p.fittings.filter((f) => !s.has(f.id)) } : {}),
    }), only ? { label: `Removed ${gone.length === 1 ? k.label.toLowerCase() : `${gone.length} ${k.many}`}`, kind: 'fitting' } : true)
    set({ selection: [] })
  },
  repeatAccessories: (ids) => {
    const { symmetry } = get()
    let added: string[] = []
    get().update((p) => {
      const all = p.copper ?? []
      const panel = panelOf(p.width, p.height, p.shape)
      const copper: CopperLine[] = []
      for (const c of all.filter((x) => ids.includes(x.id))) {
        const same = [...all, ...copper].filter((x) => x.kind === c.kind && x.width === c.width)
        const made = eachCopper([c], (ls) => repeatCopies(ls, symmetry, panel, same, newCopperId))
        // copied text is a word of its own
        copper.push(...made.map((x) => (x.group ? { ...x, group: `${x.group}+` } : x)))
      }
      const fs = p.fittings ?? []
      const fittings = repeatFittings(fs.filter((f) => ids.includes(f.id)), symmetry, panel, p.shape?.object, fs, newFittingId)
      added = [...copper, ...fittings].map((x) => x.id)
      return { ...p, ...(copper.length ? { copper: [...all, ...copper] } : {}), ...(fittings.length ? { fittings: [...fs, ...fittings] } : {}) }
    })
    return added
  },
  textAt: (at) => {
    const { mode, text, copperPen, library } = get()
    const on = mode === 'accessories' ? 'copper' : 'lead'
    const glassId = library.some((g) => g.id === text.lead.glassId) ? text.lead.glassId : undefined
    return { on, value: text.value, at, turn: text.turn, height: text[on].height, around: text.lead.around, ...(glassId ? { glassId } : {}), style: text.copper.style, kind: copperPen.kind, width: copperPen[copperPen.kind] }
  },
  addText: (at) => {
    get().commitPending()
    const t = get().textAt(at)
    const before = get().project
    const r = applyText(before, t)
    if ('error' in r) return r.error
    get().update(() => r, { label: textLabel(t), kind: 'text', edit: { kind: 'text', text: t } })
    set({ text: { ...get().text, placed: true } })
    if (t.on === 'copper') {
      // picked, ready to be moved into place
      const had = new Set((before.copper ?? []).map((c) => c.id))
      set({ accessoryTool: 'select', selection: (r.copper ?? []).filter((c) => !had.has(c.id)).map((c) => c.id) })
    }
    return null
  },
  focusOn: (x, y, span) => set({ focus: { x, y, span, nonce: Math.random() } }),
  decline: (keys, on = true) => {
    const p = get().project
    const rest = (p.declined ?? []).filter((k) => !keys.includes(k))
    // a note about the design, not a change to it: no timeline step
    set({ project: { ...p, declined: on ? [...rest, ...keys].slice(-500) : rest, updatedAt: Date.now() } })
  },
}))

export const newLineId = () => uid('ln_')
export const newCopperId = () => uid('cu_')
export const newFittingId = () => uid('ft_')
