/** Autosave the open project and the glass library to IndexedDB, and restore them on start. */
import { newProject } from '../model/defaults'
import { readGlass, readMotifs, readProject, type Motif } from '../model/fileFormat'
import type { GlassSheet, Project } from '../model/types'
import { dbAll, dbDelete, dbGet, dbPut } from './db'
import { useStore } from './store'
import { rebase, type Step } from './timeline'

const SAVE_DELAY = 500

/** ids known to be in the database, so an untouched blank panel isn't saved as clutter */
const stored = new Set<string>()
const worthSaving = (p: Project) => stored.has(p.id) || p.lines.length > 0 || !!p.traces?.length || !!p.shape?.object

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
  stored.delete(id)
}

// ---- the timeline is kept beside each project, so steps can still be revisited after a reload

type SavedTimeline = { v: 1; projectId: string; start: unknown; steps: Omit<Step, 'after'>[]; cursor: number }

const timelineKey = (id: string) => `timeline:${id}`

export async function saveTimeline() {
  const { project, start, steps, cursor } = useStore.getState()
  if (!worthSaving(project)) return
  const t: SavedTimeline = { v: 1, projectId: project.id, start, steps: steps.map(({ after: _a, ...rest }) => rest), cursor }
  await dbPut('meta', timelineKey(project.id), t)
}

/** Bring back the open project's timeline, if one was saved and it still leads to the project as saved. */
export async function loadTimeline() {
  const { project } = useStore.getState()
  try {
    const t = await dbGet<SavedTimeline>('meta', timelineKey(project.id))
    if (!t || t.v !== 1 || t.projectId !== project.id || !Array.isArray(t.steps)) return
    const start = readProject(t.start)
    const steps = rebase(t.steps.map((s) => ({ ...s, after: start })), start)
    const cursor = Math.max(0, Math.min(steps.length, Math.round(Number(t.cursor) || 0)))
    const at = cursor ? steps[cursor - 1].after : start
    // a project changed elsewhere (an import over it, an older version) no longer matches its timeline
    // (compared as they'd be read from a save, since replayed steps can list a line's points in another order)
    const same = (p: Project) => JSON.stringify([p.lines, p.assignments, p.bars, p.breaks, p.sectionNames])
    if (same(readProject(at)) !== same(readProject(project))) return
    if (useStore.getState().project.id === project.id) useStore.setState({ start, steps, cursor, project })
  } catch {
    /* an unreadable timeline is simply not restored */
  }
}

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
  if (worthSaving(project)) jobs.push(saveProject(project), dbPut('meta', 'current', project.id), saveTimeline())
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
    if (project !== last.project && worthSaving(project)) jobs.push(saveProject(project), dbPut('meta', 'current', project.id), saveTimeline())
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
    if (s.project === prev.project && s.library === prev.library && s.motifs === prev.motifs) return
    if (s.saveState !== 'saving') useStore.setState({ saveState: 'saving' })
    if (timer) clearTimeout(timer)
    timer = setTimeout(run, SAVE_DELAY)
  })
  window.addEventListener('beforeunload', () => {
    if (timer) {
      clearTimeout(timer)
      void run()
    }
  })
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
