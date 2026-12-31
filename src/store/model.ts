/**
 * The Model step's editor state: object or edit mode, what's selected, the
 * preview of an operation in progress, and the last operation (so its numbers
 * can be changed afterwards, as Blender's "Adjust last operation").
 */
import { create } from 'zustand'
import { defaultParams } from '../geometry/object3d'
import { meshFromObject } from '../mesh/mesh'
import { noSel, type OpResult, type Sel } from '../mesh/ops'
import type { Mesh, Modifier, Object3D, V3 } from '../model/types'
import { evalModifiers } from '../mesh/modifiers'
import { applyObject } from './features'
import { useStore } from './store'

export type SelectMode = 'vert' | 'edge' | 'face'
/** The tool shelf, as Blender's toolbar: what a left-drag in the view does. */
export type EditTool = 'select' | 'cursor' | 'move' | 'rotate' | 'scale' | 'extrude' | 'inset' | 'bevel' | 'loopcut' | 'knife'
/** Menus that open over the view: right-click, Shift+A, and the pie menus. */
export type PopupKind = 'context' | 'add' | 'pie-view' | 'pie-snap' | 'pie-select' | 'pie-shade'
export type Popup = { kind: PopupKind; x: number; y: number }
export type Pivot = 'median' | 'cursor' | 'active'
export type SnapMode = 'off' | 'increment' | 'vertex'

export type OpField = { key: string; label: string; step: number; min?: number; max?: number; unit?: 'in' | '°' | '×' | '' }
export type LastOp = {
  label: string
  before: Mesh
  params: Record<string, number>
  fields: OpField[]
  run: (m: Mesh, params: Record<string, number>) => OpResult
  /** the timeline step it made */
  stepId: string | null
}

type ModelState = {
  edit: boolean
  selectMode: SelectMode
  sel: Sel
  /** the mesh while an operation is in progress (shown instead of the saved one) */
  preview: Mesh | null
  /** going through the glass check one problem at a time */
  review: { key: string; place: number; pick: number; yes: number; no: number } | null
  tool: EditTool
  /** the tool picked on the shelf; one-off tools (Ctrl+R, K) go back to it */
  shelfTool: EditTool
  xray: boolean
  /** proportional editing (O): nearby corners follow, less the further they are */
  prop: boolean
  propSize: number
  popup: Popup | null
  panelOpen: boolean
  shelfOpen: boolean
  redoOpen: boolean
  /** F9 pressed: show the adjust-last panel again */
  redoPing: number
  statsOn: boolean
  /** edge lengths drawn on the selection */
  measure: boolean
  /** faces hidden while editing (H), by id; Alt+H shows them again */
  hidden: string[]
  /** the last command run on the selection, for Shift+R */
  lastRun: { label: string; fn: (m: Mesh, sel: Sel) => OpResult } | null
  /** key hints for the status bar while an operation is in progress */
  hints: [string, string][]
  xMirror: boolean
  snap: SnapMode
  pivot: Pivot
  cursor3d: V3
  lastOp: LastOp | null
  /** what an operation in progress is doing (for the status bar) */
  status: string
  helpOpen: boolean
  searchOpen: boolean
  set: (p: Partial<ModelState>) => void
}

export const useModel = create<ModelState>((set) => ({
  edit: false,
  selectMode: 'face',
  sel: noSel(),
  preview: null,
  review: null,
  tool: 'select',
  shelfTool: 'select',
  xray: false,
  prop: false,
  propSize: 2,
  popup: null,
  panelOpen: true,
  shelfOpen: true,
  redoOpen: true,
  redoPing: 0,
  statsOn: true,
  measure: true,
  hidden: [],
  lastRun: null,
  hints: [],
  xMirror: false,
  snap: 'off',
  pivot: 'median',
  cursor3d: [0, 0, 0],
  lastOp: null,
  status: '',
  helpOpen: false,
  searchOpen: false,
  set: (p) => set(p),
}))

const fromObject = new WeakMap<Object3D, Mesh>()

/** The mesh being modelled: the saved model, or the current object turned into one. */
export function currentMesh(): Mesh | null {
  const o = useStore.getState().project.shape?.object
  if (!o) return null
  if (o.params.kind === 'mesh' && o.params.mesh) return o.params.mesh
  let m = fromObject.get(o)
  if (!m) {
    m = meshFromObject(o)
    fromObject.set(o, m)
  }
  return m
}

const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))

/** Save a new mesh as a timeline step; the design follows faces that keep their name and shape. Returns the step id, or null. */
export function commitMesh(mesh: Mesh, label: string, modifiers?: Modifier[]): string | null {
  const st = useStore.getState()
  const o = st.project.shape?.object
  const base = o?.params.kind === 'mesh' ? o.params : { ...defaultParams('mesh'), top: o?.params.top ?? true, bottom: o?.params.bottom ?? true }
  const params = { ...base, kind: 'mesh' as const, mesh, modifiers: modifiers ?? base.modifiers }
  let failed: string | null = null
  const prevId = st.steps[st.cursor - 1]?.id ?? null
  st.update(
    (p) => {
      const r = applyObject(p, params)
      if ('error' in r) {
        failed = r.error
        return p
      }
      return r
    },
    { label, kind: 'object', edit: { kind: 'object', params } },
  )
  if (failed) {
    toast(failed)
    return null
  }
  const after = useStore.getState()
  const id = after.steps[after.cursor - 1]?.id ?? null
  return id !== prevId ? id : null
}

/** Run an operation on the current mesh and save it. */
export function runOp(label: string, fn: (m: Mesh, sel: Sel) => OpResult, adjust?: { params: Record<string, number>; fields: OpField[]; run: LastOp['run'] }): boolean {
  const m = currentMesh()
  if (!m) return false
  const md = useModel.getState()
  const r = fn(m, md.sel)
  if (r.note) toast(r.note)
  if (r.mesh === m) return false
  const id = commitMesh(r.mesh, label)
  if (!id) return false
  md.set({ lastRun: { label, fn } })
  md.set({ sel: r.sel, preview: null, lastOp: adjust ? { label, before: m, params: adjust.params, fields: adjust.fields, run: adjust.run, stepId: id } : null })
  return true
}

/** Change the last operation's numbers: it is undone and run again. */
export function adjustLast(params: Record<string, number>) {
  const md = useModel.getState()
  const op = md.lastOp
  if (!op) return
  const st = useStore.getState()
  const last = st.steps[st.cursor - 1]
  if (!last || last.id !== op.stepId || st.cursor !== st.steps.length) {
    md.set({ lastOp: null })
    return
  }
  let r: OpResult
  try {
    r = op.run(op.before, params)
  } catch {
    return toast(`${op.label} can’t be done with that number.`)
  }
  const { project, steps, cursor } = st
  st.undo()
  useStore.getState().discardAfterMarker()
  const id = commitMesh(r.mesh, op.label)
  // it couldn't be made with those numbers: put the step back as it was
  if (!id) return void useStore.setState({ project, steps, cursor })
  md.set({ sel: r.sel, lastOp: { ...op, params, stepId: id } })
}

/** Shift+R: do the last thing again (an extrude again from the new faces, say). */
export function repeatLast() {
  const md = useModel.getState()
  const m = currentMesh()
  if (!m) return
  const op = md.lastOp
  if (op) {
    const r = op.run(m, op.params)
    if (r.mesh === m || r.mesh.faces.length === 0) return toast(`Can’t repeat ${op.label.toLowerCase()} here.`)
    const id = commitMesh(r.mesh, op.label)
    if (id) md.set({ sel: r.sel, lastOp: { ...op, before: m, stepId: id } })
    return
  }
  if (md.lastRun) {
    runOp(md.lastRun.label, md.lastRun.fn)
    return
  }
  toast('Nothing to repeat yet.')
}

/** The live modifiers on the model (mirror, repeats). */
export function currentModifiers(): Modifier[] {
  const o = useStore.getState().project.shape?.object
  return o?.params.kind === 'mesh' ? (o.params.modifiers ?? []) : []
}

/** Save a new list of modifiers (the mesh stays as it is). */
export function commitModifiers(mods: Modifier[], label: string) {
  const m = currentMesh()
  if (m) commitMesh(m, label, mods)
}

/** The model with its modifiers worked out: what becomes glass. */
export function evaluatedMesh(): Mesh | null {
  const m = currentMesh()
  return m ? evalModifiers(m, currentModifiers()) : null
}

/** Make the modifiers part of the mesh, so their copies can be edited one by one. */
export function applyModifiers(): boolean {
  const mods = currentModifiers()
  const m = currentMesh()
  if (!m || !mods.length) return false
  const id = commitMesh(evalModifiers(m, mods), 'Apply modifiers', [])
  if (id) useModel.getState().set({ sel: noSel(), lastOp: null })
  return !!id
}
