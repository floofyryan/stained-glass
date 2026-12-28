/** What is going on in the Seams step while planning bars and sections. Nothing here is saved with the project. */
import { create } from 'zustand'
import { addLeadBreak, addStraightBreak, removeBreak, straightCut, type Axis, type Section } from '../geometry/sections'
import { panelOf } from '../geometry/outline'
import type { Edge } from '../geometry/structure'
import { dist } from '../geometry/vec'
import { defaultStructure, uid } from '../model/defaults'
import type { Project, Pt, StructureLimits } from '../model/types'
import { useStore } from './store'

export type StructureTool = null | 'bar' | 'lines' | Axis

type State = {
  tool: StructureTool
  /** lead lines picked for a new break */
  picked: string[]
  /** the exact stretches of lead, when the rest was followed for them */
  path: Edge[] | null
  /** where a new straight break would go */
  at: number
  /** the selected bar, and the section being looked at */
  bar: string | null
  section: string | null
}
const idle: State = { tool: null, picked: [], path: null, at: 0, bar: null, section: null }
export const useStructure = create<State>(() => idle)
export const resetStructure = () => useStructure.setState(idle)

const S = () => useStore.getState()

export function startTool(tool: StructureTool) {
  const { width, height } = S().project
  // the hand tool left on from Draw would swallow the clicks
  if (tool && S().tool === 'pan') S().set({ tool: 'select' })
  useStructure.setState({ tool, picked: [], path: null, bar: null, at: tool === 'h' ? height / 2 : width / 2 })
}

/** An optional list left empty is taken off the project, as if it had never been used. */
const setList = <K extends 'bars' | 'breaks' | 'sectionNames'>(p: Project, k: K, list: NonNullable<Project[K]>): Project => {
  const next = { ...p, [k]: list }
  if (!list.length) delete next[k]
  return next
}

export function addBar(a: Pt, b: Pt) {
  if (dist(a, b) < 0.5) return
  const id = uid('bar_')
  S().update((p) => setList(p, 'bars', [...(p.bars ?? []), { id, a, b }]), { label: 'Added a bar', kind: 'other' })
  useStructure.setState({ tool: null, bar: id })
}

/** A bar from edge to edge, starting in the middle of the panel. */
export function addBarAcross(axis: Axis) {
  const p = S().project
  const cuts = straightCut(panelOf(p.width, p.height, p.shape), axis, axis === 'h' ? p.height / 2 : p.width / 2)
  const longest = cuts.sort((x, y) => dist(...y) - dist(...x))[0]
  if (longest) addBar(...longest)
}

export function moveBar(id: string, a: Pt, b: Pt) {
  S().update((p) => ({ ...p, bars: p.bars?.map((x) => (x.id === id ? { ...x, a, b } : x)) }), false)
}

export function deleteBar(id: string) {
  S().update((p) => setList(p, 'bars', (p.bars ?? []).filter((x) => x.id !== id)), { label: 'Deleted a bar', kind: 'delete' })
  useStructure.setState({ bar: null })
}

export function breakAlong(lines: string[], path: Edge[] | null = null) {
  S().update((p) => addLeadBreak(p, lines, path), { label: 'Section break', kind: 'other' })
  useStructure.setState({ tool: null, picked: [], path: null })
}

export function breakStraight(axis: Axis, at: number) {
  S().update((p) => addStraightBreak(p, axis, at), { label: 'Section break', kind: 'other' })
  useStructure.setState({ tool: null })
}

export function deleteBreak(id: string) {
  S().update((p) => removeBreak(p, id), { label: 'Removed a section break', kind: 'delete' })
  useStructure.setState({ section: null })
}

/** Name a section; an empty name goes back to Section A, B… */
export function nameSection(s: Section, name: string, inside: (p: Pt) => boolean) {
  const text = name.trim().slice(0, 60)
  if (text === s.name || (!text && !s.named)) return
  S().update((p) => {
    const old = (p.sectionNames ?? []).filter((n) => inside(n.seed)).at(-1)
    const list = (p.sectionNames ?? []).filter((n) => n === old || !inside(n.seed))
    if (!text) return setList(p, 'sectionNames', list.filter((n) => n !== old))
    return setList(p, 'sectionNames', old ? list.map((n) => (n === old ? { ...n, seed: s.seed, name: text } : n)) : [...list, { id: uid('sec_'), seed: s.seed, name: text }])
  }, { label: 'Named a section', kind: 'settings' })
}

export function setLimits(patch: Partial<StructureLimits>) {
  S().update((p) => ({ ...p, structure: { ...(p.structure ?? defaultStructure()), ...patch } }))
}
