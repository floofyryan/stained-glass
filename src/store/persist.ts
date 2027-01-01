/** Autosave the open project and the glass library to IndexedDB, and restore them on start. */
import { newProject } from '../model/defaults'
import { readGlass, readMotifs, readProject, type Motif } from '../model/fileFormat'
import type { GlassSheet, Project } from '../model/types'
import { dbAll, dbDelete, dbGet, dbPut, dbPutAll } from './db'
import { useStore, type Mode } from './store'
import { readDiff, rebase, sameDesign, type Step } from './timeline'

const SAVE_DELAY = 500

/** ids known to be in the database, so an untouched blank panel isn't saved as clutter */
const stored = new Set<string>()
const worthSaving = (p: Project) => stored.has(p.id) || p.lines.length > 0 || !!p.copper?.length || !!p.fittings?.length || !!p.paint?.length || !!p.traces?.length || !!p.shape?.object || touched(p)
/** anything done to the open project (a new size, a shape, a name) counts, even with no lines yet */
const touched = (p: Project) => {
  const s = useStore.getState()
  return s.project.id === p.id && (s.steps.length > 0 || !!s.pendingBase)
}

export async function listProjects(): Promise<Project[]> {
  const raw = await dbAll<unknown>('projects')
  const all: Project[] = []
  for (const r of raw) {
    try {
      // the same checks as a file import, which also upgrades older saves
      all.push(readProject(r))
    } catch {
      /* skip anything unreadable */
    }
  }
  for (const p of all) stored.add(p.id)
  return all.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveProject(p: Project) {
  await dbPut('projects', p.id, p)
  stored.add(p.id)
}

export async function deleteProject(id: string) {
  await dbDelete('projects', id)
  await dbDelete('meta', timelineKey(id))
  await dbDelete('meta', cutKey(id))
  stored.delete(id)
}

// ---- the timeline is kept beside each project, so steps can still be revisited after a reload

type SavedTimeline = { v: 1; projectId: string; start: unknown; steps: Omit<Step, 'after'>[]; cursor: number; undone?: boolean }

const timelineKey = (id: string) => `timeline:${id}`

/** Save the open project with its timeline, in one go: if only one of them were kept, a step that was undone could come back. */
async function saveOpen() {
  const { project, start, steps, cursor, undone } = useStore.getState()
  const t: SavedTimeline = { v: 1, projectId: project.id, start, steps: steps.map(({ after: _a, ...rest }) => rest), cursor, undone }
  await dbPutAll([
    { store: 'projects', key: project.id, value: project },
    { store: 'meta', key: 'current', value: project.id },
    { store: 'meta', key: timelineKey(project.id), value: t },
  ])
  stored.add(project.id)
}

/** Bring back the open project's timeline, if one was saved and it still leads to the project as saved. */
export async function loadTimeline() {
  const { project } = useStore.getState()
  try {
    const t = await dbGet<SavedTimeline>('meta', timelineKey(project.id))
    if (!t || t.v !== 1 || t.projectId !== project.id || !Array.isArray(t.steps)) return
    const start = readProject(t.start)
    const steps = rebase(t.steps.map((s) => ({ ...s, diff: readDiff(s.diff), after: start })), start)
    const last = Math.max(0, Math.min(steps.length, Math.round(Number(t.cursor) || 0)))
    const saved = readProject(project)
    // a project changed elsewhere (an import over it, an older version) no longer matches its timeline
    // (compared as they'd be read from a save, since replayed steps can list a line's points in another order)
    // the marker can be a step out (saved before an undo, by a version that saved the two apart): the nearest step that matches is where the project is
    const at = (n: number) => readProject(n ? steps[n - 1].after : start)
    const cursor = Array.from({ length: 41 }, (_, i) => last + (i % 2 ? -(i + 1) / 2 : i / 2)).find((n) => n >= 0 && n <= steps.length && sameDesign(at(n), saved))
    if (cursor === undefined) return
    const was = at(cursor)
    const now = withObject(project, was)
    if (cursor) steps[cursor - 1] = { ...steps[cursor - 1], after: now }
    if (useStore.getState().project.id === project.id) useStore.setState({ start, steps, cursor, undone: (t.undone === true || cursor < last) && cursor < steps.length, project: now })
  } catch {
    /* an unreadable timeline is simply not restored */
  }
}

/** Switch to another saved project: save this one, load that one with its timeline, and go to its first step. */
export async function openProject(p: Project) {
  await flush()
  await showProject(p)
}

/** Load a project without saving the one that's open (it was just deleted, say). */
export async function showProject(p: Project) {
  const { loadProject, set } = useStore.getState()
  loadProject(p)
  await loadTimeline()
  set({ mode: p.shape?.object ? 'model' : 'draw', ...fresh(p) })
}

/** How a project starts out. Symmetry belongs to the design it was set for, so it starts off (on matching faces, for a 3D object). */
const fresh = (p: Project) => ({ tool: p.lines.length ? ('select' as const) : ('line' as const), accessoryTool: p.copper?.length || p.fittings?.length ? ('select' as const) : ('pen' as const), symmetry: { ...useStore.getState().symmetry, mode: p.shape?.object ? ('faces' as const) : ('off' as const) } })

/** Earlier versions dropped a modelled 3D shape when a project was opened again. If its timeline still has the shape for the same net, put it back. */
export function withObject(p: Project, was: Project): Project {
  if (p.shape?.kind !== 'custom' || p.shape.object || !was.shape?.object) return p
  if (JSON.stringify(p.shape.path) !== JSON.stringify(was.shape.path)) return p
  return { ...p, shape: was.shape }
}

// ---- when a project's glass was cut, so the same cut isn't recorded twice by mistake

export type CutNote = { at: number; sheets: number }
const cutKey = (id: string) => `cut:${id}`
export const loadCut = (id: string) => dbGet<CutNote>('meta', cutKey(id)).catch(() => undefined)
export const saveCut = (id: string, note: CutNote | null) => (note ? dbPut('meta', cutKey(id), note) : dbDelete('meta', cutKey(id))).catch(() => undefined)

export async function saveLibrary(lib: GlassSheet[]) {
  await dbPut('library', 'all', lib)
}

/** The user's own shapes. */
export const saveShapes = (shapes: Motif[]) => dbPut('meta', 'shapes', shapes)

/** A second window never saves: the design it shows is the main window's to keep. */
let second = false
export const setSecond = (v: boolean) => (second = v)

/** Save the open project right now (e.g. before switching to another). */
export async function flush() {
  if (second) return
  const { project, library, motifs, loaded } = useStore.getState()
  const jobs: Promise<unknown>[] = [saveLibrary(library)]
  // never before the saved ones have been read
  if (loaded) jobs.push(saveShapes(motifs))
  if (worthSaving(project)) jobs.push(saveOpen())
  await Promise.all(jobs)
}

let started = false

export async function initPersistence() {
  if (started) return
  started = true
  const { set, loadProject } = useStore.getState()
  try {
    const [lib, currentId, shapes] = await Promise.all([dbGet<unknown[]>('library', 'all'), dbGet<string>('meta', 'current'), dbGet<unknown>('meta', 'shapes')])
    set({ motifs: readMotifs(shapes) })
    if (Array.isArray(lib)) {
      const glass = lib.map(readGlass).filter((g): g is GlassSheet => !!g)
      set({ library: glass })
    }
    let project: Project | undefined
    if (currentId) {
      const raw = await dbGet<unknown>('projects', currentId)
      if (raw) {
        stored.add(currentId)
        try {
          project = readProject(raw)
        } catch {
          project = undefined
        }
      }
    }
    if (!project) {
      const all = await listProjects()
      project = all[0]
    }
    if (project) {
      loadProject(project)
      await loadTimeline()
      // a reload comes back to the step you were on
      set({ mode: lastMode(project), ...fresh(project) })
    } else {
      loadProject(newProject())
      // the very first visit offers the samples; after that you go straight to work
      if (!welcomed()) set({ projectsOpen: true })
    }
    set({ loaded: true, saveState: 'saved' })
  } catch (e) {
    console.warn('Could not open local storage', e)
    set({ loaded: true, saveState: 'error', projectsOpen: !welcomed() })
  }

  // autosave
  let timer: ReturnType<typeof setTimeout> | null = null
  let last = { project: useStore.getState().project, library: useStore.getState().library, motifs: useStore.getState().motifs }
  const run = async () => {
    timer = null
    if (second) return
    const { project, library, motifs } = useStore.getState()
    const jobs: Promise<unknown>[] = []
    if (motifs !== last.motifs) jobs.push(saveShapes(motifs))
    if (project !== last.project && worthSaving(project)) jobs.push(saveOpen())
    if (library !== last.library) jobs.push(saveLibrary(library))
    last = { project, library, motifs }
    if (!jobs.length) {
      useStore.setState({ saveState: 'idle' })
      return
    }
    try {
      await Promise.all(jobs)
      useStore.setState({ saveState: 'saved' })
    } catch (e) {
      console.warn('Save failed', e)
      useStore.setState({ saveState: 'error' })
    }
  }
  useStore.subscribe((s, prev) => {
    if (second) return
    if (s.mode !== prev.mode || s.project.id !== prev.project.id) {
      try {
        sessionStorage.setItem(MODE_KEY, `${s.project.id}|${s.mode}`)
      } catch {
        /* not remembered */
      }
    }
    if (s.project === prev.project && s.library === prev.library && s.motifs === prev.motifs) return
    if (s.saveState !== 'saving') useStore.setState({ saveState: 'saving' })
    if (timer) clearTimeout(timer)
    timer = setTimeout(run, SAVE_DELAY)
  })
  // leaving the page, or switching away from it on a phone, saves at once
  const now = () => {
    if (timer) {
      clearTimeout(timer)
      void run()
    }
  }
  window.addEventListener('beforeunload', now)
  window.addEventListener('pagehide', now)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && now())
}

const MODE_KEY = 'gs-mode'
function lastMode(p: Project): Mode {
  const is3d = !!p.shape?.object
  try {
    const [id, was] = (sessionStorage.getItem(MODE_KEY) ?? '').split('|')
    const mode = was === 'copper' ? 'accessories' : was // its name before
    if (id === p.id && ['draw', 'glass', 'accessories', 'check', 'seams', 'layout', 'print', 'build', ...(is3d ? ['model'] : [])].includes(mode)) return mode as Mode
  } catch {
    /* not remembered */
  }
  return is3d ? 'model' : 'draw'
}

/** Has the start screen been shown before? (Asking marks it as shown.) */
function welcomed(): boolean {
  try {
    if (localStorage.getItem('gs-welcomed')) return true
    localStorage.setItem('gs-welcomed', '1')
  } catch {
    /* no storage at all: show it */
  }
  return false
}
