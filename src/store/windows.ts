/**
 * A second window, for a second screen. It shows the design of the main window
 * in another way (on the sheets, on paper) and keeps up with it. The main
 * window alone keeps the timeline and saves; a change made in the second
 * window is sent over and made there, so it is one step like any other.
 */
import { create } from 'zustand'
import type { Motif } from '../model/fileFormat'
import type { GlassSheet, Project } from '../model/types'
import { uid } from '../model/defaults'
import { setSecond } from './persist'
import { useStore, type Mode } from './store'

/** What a second window can show. */
export const SECOND_VIEWS = [
  { mode: 'layout', label: 'Glass sheets', hint: 'Pieces laid out on your sheets of glass, ready to cut' },
  { mode: 'print', label: 'Paper', hint: 'The full-size pattern and templates, page by page' },
  { mode: 'glass', label: 'In colour', hint: 'The design in its glass, and in 3D for objects' },
  { mode: 'build', label: 'Build list', hint: 'What is cut, ground, foiled and soldered' },
] as const satisfies readonly { mode: Mode; label: string; hint: string }[]
export type SecondView = (typeof SECOND_VIEWS)[number]['mode']
export const isSecondView = (m: unknown): m is SecondView => SECOND_VIEWS.some((v) => v.mode === m)

type Shared = { project: Project; library: GlassSheet[]; motifs: Motif[]; selectedPiece: string | null }
type Patch = { project?: Partial<Project>; /** parts of the project that are no longer there */ gone?: string[]; library?: GlassSheet[]; motifs?: Motif[]; selectedPiece?: string | null }
export type Msg =
  | { t: 'who'; from: string }
  | { t: 'here'; from: string; name: string; id: string; at: number }
  | { t: 'join'; from: string; to: string }
  | { t: 'all'; from: string; to: string; rev: number; state: Shared }
  | { t: 'patch'; from: string; rev: number; patch: Patch }
  | { t: 'edit'; from: string; to: string; project: string; patch: Patch }
  | { t: 'do'; from: string; to: string; what: 'undo' | 'redo' | Mode }
  | { t: 'bye'; from: string }

const HASH = '#second-'
/** The view this window was opened to show, or null for the main window. */
export const secondFromHash = (hash: string): SecondView | null => {
  const m = hash.startsWith(HASH) ? hash.slice(HASH.length) : ''
  return isSecondView(m) ? m : null
}
export const secondHash = (v: SecondView) => HASH + v

export const useWindows = create<{ second: boolean; /** second window: the main one it follows */ linked: boolean; /** main window: how many follow it */ followers: number; /** main window: another one is open already */ other: string | null; /** it was here first, so this one offers to follow it */ late: boolean }>(() => ({ second: false, linked: false, followers: 0, other: null, late: false }))

/** What is different in b, by top-level part; null if nothing is. Parts left alone stay the same objects, so nothing is worked out twice. */
export function patchOf(a: Shared, b: Shared): Patch | null {
  const p: Patch = {}
  if (a.project !== b.project) {
    const x = a.project as unknown as Record<string, unknown>, y = b.project as unknown as Record<string, unknown>
    const changed = Object.keys(y).filter((k) => k !== 'updatedAt' && x[k] !== y[k])
    const gone = Object.keys(x).filter((k) => !(k in y))
    if (changed.length) p.project = Object.fromEntries(changed.map((k) => [k, y[k]])) as Partial<Project>
    if (gone.length) p.gone = gone
  }
  if (a.library !== b.library) p.library = b.library
  if (a.motifs !== b.motifs) p.motifs = b.motifs
  if (a.selectedPiece !== b.selectedPiece) p.selectedPiece = b.selectedPiece
  return Object.keys(p).length ? p : null
}
export function applyPatch(project: Project, p: Patch): Project {
  if (!p.project && !p.gone) return project
  const out = { ...project, ...p.project } as Record<string, unknown>
  for (const k of p.gone ?? []) delete out[k]
  return out as unknown as Project
}

const shared = (): Shared => {
  const { project, library, motifs, selectedPiece } = useStore.getState()
  return { project, library, motifs, selectedPiece }
}

export const canLink = () => typeof BroadcastChannel !== 'undefined'
type Port = { postMessage: (m: Msg) => void; onmessage: ((e: MessageEvent<Msg>) => void) | null; close: () => void }
const open = (): Port => new BroadcastChannel('glass-studio') as unknown as Port

const PACE = 80
let stop = () => {}

/** The window with the design: answers others, tells them what changed, and makes the changes they ask for. */
export function beMain(port: Port = open()) {
  stop()
  const me = uid('w_')
  const followers = new Set<string>()
  let rev = 0
  let last = shared()
  const began = Date.now()
  let used = began
  let other = ''
  /** closing: says nothing more, or a second window would follow one that is gone */
  let closed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const say = (m: Msg) => port.postMessage(m)
  const here = () => say({ t: 'here', from: me, name: useStore.getState().project.name, id: useStore.getState().project.id, at: used })
  const count = () => useWindows.setState({ followers: followers.size })
  const tell = () => {
    timer = null
    const now = shared()
    const patch = patchOf(last, now)
    last = now
    if (patch && followers.size) say({ t: 'patch', from: me, rev: ++rev, patch })
  }
  port.onmessage = ({ data: m }) => {
    if (m.from === me || closed) return
    if (m.t === 'who') here()
    else if (m.t === 'here') {
      other = m.from
      useWindows.setState({ other: m.name, ...(m.at < began ? { late: true } : {}) })
    } else if (m.t === 'join') {
      if (m.to !== me) {
        followers.delete(m.from)
        return count()
      }
      followers.add(m.from)
      count()
      // everything not told yet goes in this one
      if (timer) {
        clearTimeout(timer)
        tell()
      }
      say({ t: 'all', from: me, to: m.from, rev, state: last })
    } else if (m.t === 'edit' && m.to === me) {
      const st = useStore.getState()
      // meant for a design that has been closed since
      if (m.project !== st.project.id) return
      const { patch } = m
      if (patch.project || patch.gone) st.update((p) => applyPatch(p, patch))
      if (patch.library) st.setLibrary(() => patch.library!)
      if (patch.motifs) st.set({ motifs: patch.motifs })
      if (patch.selectedPiece !== undefined) st.set({ selectedPiece: patch.selectedPiece })
    } else if (m.t === 'do' && m.to === me) {
      const st = useStore.getState()
      if (m.what === 'undo') st.undo()
      else if (m.what === 'redo') st.redo()
      else st.set({ mode: m.what })
    } else if (m.t === 'bye') {
      followers.delete(m.from)
      count()
      if (m.from === other) useWindows.setState({ other: null, late: false })
    }
  }
  const off = useStore.subscribe(() => {
    timer ??= setTimeout(tell, PACE)
  })
  const focus = () => (used = Date.now())
  const bye = () => {
    say({ t: 'bye', from: me })
    closed = true
  }
  const back = (e: PageTransitionEvent) => {
    if (!e.persisted) return
    closed = false
    followers.clear()
    count()
    here()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', focus, true)
    window.addEventListener('pagehide', bye)
    window.addEventListener('pageshow', back)
  }
  stop = () => {
    if (timer) clearTimeout(timer)
    off()
    bye()
    port.close()
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', focus, true)
      window.removeEventListener('pagehide', bye)
      window.removeEventListener('pageshow', back)
    }
    useWindows.setState({ followers: 0, other: null, late: false })
  }
  // tell a second window that lost its main one, and ask who else is here
  here()
  say({ t: 'who', from: me })
  return stop
}

/** This window follows a main one: it shows what that shows, and sends its own changes there. */
export function beSecond(view: SecondView, port: Port = open()) {
  stop()
  setSecond(true)
  const me = uid('w_')
  const st = useStore.getState()
  const own = { undo: st.undo, redo: st.redo }
  let main: string | null = null
  let rev = 0
  let last = shared()
  let taking = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let choosing: ReturnType<typeof setTimeout> | null = null
  let waiting: ReturnType<typeof setTimeout> | null = null
  let found: { from: string; at: number }[] = []
  let shown: SecondView = view
  const say = (m: Msg) => port.postMessage(m)
  const ask = (what: 'undo' | 'redo' | Mode) => main && say({ t: 'do', from: me, to: main, what })
  const look = () => {
    main = null
    found = []
    useWindows.setState({ linked: false })
    say({ t: 'who', from: me })
  }
  const send = () => {
    timer = null
    const now = shared()
    const patch = patchOf(last, now)
    last = now
    if (patch && main) say({ t: 'edit', from: me, to: main, project: now.project.id, patch })
  }
  /** Take what the main window has, keeping what was just changed here and is still on its way there. */
  const take = (s: Shared) => {
    if (timer) {
      clearTimeout(timer)
      send()
    }
    taking = true
    last = s
    // there is no timeline here: that is the main window's
    useStore.setState({ ...s, start: s.project, steps: [], cursor: 0, pendingBase: null, pendingMeta: null, loaded: true })
    taking = false
  }
  port.onmessage = ({ data: m }) => {
    if (m.from === me) return
    if (m.t === 'here' && !main) {
      // with several open, follow the one used last
      found.push({ from: m.from, at: m.at })
      choosing ??= setTimeout(() => {
        choosing = null
        main = found.sort((a, b) => b.at - a.at)[0].from
        say({ t: 'join', from: me, to: main })
        // no answer: it has gone, so look again
        waiting = setTimeout(look, 2000)
      }, 120)
    } else if (m.t === 'all' && m.to === me && m.from === main) {
      if (waiting) clearTimeout(waiting)
      rev = m.rev
      take(m.state)
      useWindows.setState({ linked: true })
    } else if (m.t === 'patch' && m.from === main) {
      if (m.rev !== rev + 1) return say({ t: 'join', from: me, to: main })
      rev = m.rev
      const now = shared()
      take({ project: applyPatch(now.project, m.patch), library: m.patch.library ?? now.library, motifs: m.patch.motifs ?? now.motifs, selectedPiece: m.patch.selectedPiece !== undefined ? m.patch.selectedPiece : now.selectedPiece })
    } else if (m.t === 'bye' && m.from === main) look()
  }
  const off = useStore.subscribe((s, was) => {
    if (taking) return
    if (s.mode !== was.mode) {
      if (isSecondView(s.mode)) shown = s.mode
      else {
        // "Split in Check" and the like belong in the main window
        ask(s.mode)
        useStore.setState({ mode: shown })
      }
    }
    if (patchOf(last, shared())) timer ??= setTimeout(send, PACE)
  })
  const bye = () => say({ t: 'bye', from: me })
  if (typeof window !== 'undefined') window.addEventListener('pagehide', bye)
  useStore.setState({ mode: view, loaded: true, projectsOpen: false, undo: () => void ask('undo'), redo: () => void ask('redo') })
  useWindows.setState({ second: true, linked: false, other: null, followers: 0 })
  stop = () => {
    if (timer) clearTimeout(timer)
    if (choosing) clearTimeout(choosing)
    if (waiting) clearTimeout(waiting)
    off()
    bye()
    port.close()
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', bye)
    useStore.setState(own)
    setSecond(false)
    useWindows.setState({ second: false, linked: false })
  }
  look()
  return stop
}
