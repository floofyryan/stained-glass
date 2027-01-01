/**
 * The design timeline. Every change is a step that records what it did as a
 * diff (lines and glass added, removed or changed by id, and any other project
 * fields it set). Because a step is a diff and not a snapshot, it can be replayed
 * on a different starting point: roll back to an earlier step, change something
 * there, and the later steps are re-applied on top, as in a parametric CAD
 * timeline. Steps made by a feature with settings (panel shape, border, 3D object)
 * keep those settings so they can be edited later.
 */
import { carryStrokes, type CarryMode } from '../geometry/carry'
import { eachCopper } from '../geometry/copper'
import { carryFittings, FITTINGS } from '../geometry/fittings'
import type { Feature } from '../features/types'
import type { CopperLine, Fitting, LeadLine, Mesh, PaintStroke, PieceAssignment, Project } from '../model/types'
import type { TextSettings } from './features'

type ById<T> = { add: T[]; del: string[]; mod: T[] }
/** Progress on the bench is a record of what was done, not part of the design, so no step holds it. */
export const keepProgress = (p: Project, now: Project): Project => {
  if (p.progress === now.progress) return p
  const { progress: _was, ...rest } = p
  return now.progress ? { ...rest, progress: now.progress } : rest
}

/** optional lists whose entries are also followed one by one, so replayed steps don't undo each other's */
const LISTS = ['bars', 'breaks', 'sectionNames', 'paint', 'copper', 'fittings'] as const
type ListKey = (typeof LISTS)[number]

export type Diff = {
  lines: ById<LeadLine>
  assignments: ById<PieceAssignment>
  lists?: Partial<Record<ListKey, ById<{ id: string }>>>
  /** other top-level fields this step set (absent key = untouched; value undefined = removed) */
  fields: Partial<Record<keyof Project, unknown>>
}

/** Settings of a feature step, so it can be re-run with new values. */
export type StepEdit =
  | { kind: 'shape'; shape: Project['shape'] | undefined }
  | { kind: 'border'; width: number; corners: 'square' | 'mitre'; design: 'fit' | 'clip' | 'keep'; pieces: number | null }
  | { kind: 'object'; params: NonNullable<NonNullable<Project['shape']>['object']>['params']; /** a whole new shape, not a change to the one before */ fresh?: boolean; carry?: CarryMode }
  | { kind: 'text'; text: TextSettings }
  | { kind: 'feature'; feature: Feature }

export type StepKind = 'line' | 'delete' | 'move' | 'glass' | 'shape' | 'border' | 'object' | 'fix' | 'import' | 'settings' | 'picture' | 'copper' | 'fitting' | 'text' | 'other'

export type Step = {
  id: string
  label: string
  kind: StepKind
  at: number
  edit?: StepEdit
  /** why this step is being skipped */
  problem?: string
  /** a skipped corner-by-corner change: the shapes it was made between */
  kept?: { before: Mesh; after: Mesh }
  diff: Diff
  /** the project after this step (kept up to date when earlier steps change) */
  after: Project
}

export type StepMeta = { label?: string; kind?: StepKind; edit?: StepEdit }

const SKIP = new Set<keyof Project>(['lines', 'assignments', 'updatedAt', 'id', 'createdAt', 'progress', 'declined', ...LISTS])

function diffById<T extends { id: string }>(a: T[], b: T[]): ById<T> {
  if (a === b) return { add: [], del: [], mod: [] }
  const am = new Map(a.map((x) => [x.id, x]))
  const bm = new Map(b.map((x) => [x.id, x]))
  const add: T[] = []
  const mod: T[] = []
  const del: string[] = []
  for (const x of b) {
    const o = am.get(x.id)
    if (!o) add.push(x)
    else if (o !== x && JSON.stringify(o) !== JSON.stringify(x)) mod.push(x)
  }
  for (const x of a) if (!bm.has(x.id)) del.push(x.id)
  return { add, del, mod }
}

const noChange = (d: ById<unknown>) => !d.add.length && !d.del.length && !d.mod.length

export function diffProjects(a: Project, b: Project): Diff {
  const fields: Diff['fields'] = {}
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof Project)[])
  for (const k of keys) {
    if (SKIP.has(k)) continue
    // a modelled shape is never changed in place, so a different one is a change (comparing them as text is slow)
    if (k === 'shape' && a.shape?.object?.params.mesh !== b.shape?.object?.params.mesh) fields[k] = b[k]
    else if (a[k] !== b[k] && JSON.stringify(a[k]) !== JSON.stringify(b[k])) fields[k] = b[k]
  }
  const lists: NonNullable<Diff['lists']> = {}
  for (const k of LISTS) {
    const d = diffById<{ id: string }>(a[k] ?? [], b[k] ?? [])
    if (!noChange(d)) lists[k] = d
  }
  return { lines: diffById(a.lines, b.lines), assignments: diffById(a.assignments, b.assignments), fields, ...(Object.keys(lists).length ? { lists } : {}) }
}

function applyById<T extends { id: string }>(list: T[], d: ById<T>): T[] {
  if (noChange(d)) return list
  const del = new Set(d.del)
  const mod = new Map(d.mod.map((x) => [x.id, x]))
  const out = list.filter((x) => !del.has(x.id)).map((x) => mod.get(x.id) ?? x)
  const have = new Set(out.map((x) => x.id))
  for (const x of d.add) if (!have.has(x.id)) out.push(x)
  return out
}

/** Replay a step's diff on a (possibly different) project. Changes to things that are gone are skipped. */
export function applyDiff(p: Project, d: Diff): Project {
  const out: Project = { ...p, lines: applyById(p.lines, d.lines), assignments: applyById(p.assignments, d.assignments) }
  for (const [k, v] of Object.entries(d.fields)) {
    if (v === undefined) delete (out as Record<string, unknown>)[k]
    else (out as Record<string, unknown>)[k] = v
  }
  for (const k of LISTS) {
    const l = d.lists?.[k]
    if (!l) continue
    const next = applyById<{ id: string }>(out[k] ?? [], l)
    if (next.length) (out as Record<string, unknown>)[k] = next
    else delete out[k]
  }
  return out
}

export const isEmpty = (d: Diff) => noChange(d.lines) && noChange(d.assignments) && !d.lists && !Object.keys(d.fields).length

/** A saved step's changes. Timelines from before kept copper and hardware beside the lines, not among the lists. */
export function readDiff(d: Diff & Partial<Record<'copper' | 'fittings', ById<{ id: string }>>>): Diff {
  if (!d.copper && !d.fittings) return d
  const { copper, fittings, ...rest } = d
  return { ...rest, lists: { ...d.lists, ...(copper ? { copper } : {}), ...(fittings ? { fittings } : {}) } }
}

/**
 * Whether two projects hold the same design. Their lists may be in another
 * order: replayed steps put what they add last, while drawing and lettering
 * can put it anywhere.
 */
export const sameDesign = (a: Project, b: Project): boolean => {
  const sorted = (xs: { id: string }[] = []) => [...xs].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  const text = (p: Project) => JSON.stringify([p.lines, p.assignments, p.bars, p.breaks, p.sectionNames, p.copper, p.fittings].map(sorted))
  return sameShape(a, b) && text(a) === text(b)
}

/** The same panel, or the same 3D shape. A project saved without its 3D shape (as early versions did) can only be compared by its outline. */
const sameShape = (a: Project, b: Project): boolean => {
  const tidy = (x: unknown) => JSON.stringify(x, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v))
  const both = a.shape?.object && b.shape?.object
  const of = (p: Project) => tidy([p.width, p.height, p.shape?.kind ?? 'rect', p.shape?.path, both ? p.shape?.object?.params : null])
  return of(a) === of(b)
}

/** Re-apply steps on top of a new starting point. */
export function rebase(steps: Step[], start: Project): Step[] {
  let prev = start
  return steps.map((s) => {
    const after = { ...applyDiff(prev, s.diff), updatedAt: Date.now() }
    prev = after
    return { ...s, after }
  })
}

/** Carry a step's geometry through a mapping (lines or seeds that can't be carried are left out). */
export function mapDiff(d: Diff, line: (l: LeadLine) => LeadLine[], point: (q: PieceAssignment['seed']) => PieceAssignment['seed'] | null): Diff {
  const lines = (ls: LeadLine[]) => ls.flatMap(line)
  const seeds = (as: PieceAssignment[]) => as.flatMap((a) => {
    const s = point(a.seed)
    return s ? [{ ...a, seed: s }] : []
  })
  const lists: NonNullable<Diff['lists']> = { ...d.lists }
  const carry = <T extends { id: string }>(k: ListKey, fn: (xs: T[]) => T[]) => {
    const l = d.lists?.[k] as ById<T> | undefined
    if (l) lists[k] = { add: fn(l.add), del: l.del, mod: fn(l.mod) }
  }
  carry<PaintStroke>('paint', (xs) => carryStrokes(xs, point))
  carry<CopperLine>('copper', (xs) => eachCopper(xs, lines))
  carry<Fitting>('fittings', (xs) => carryFittings(xs, point))
  return {
    ...d,
    ...(d.lists ? { lists } : {}),
    lines: { add: lines(d.lines.add), del: d.lines.del, mod: lines(d.lines.mod) },
    assignments: { add: seeds(d.assignments.add), del: d.assignments.del, mod: seeds(d.assignments.mod) },
  }
}

const n = (k: number, one: string, many = one + 's') => `${k} ${k === 1 ? one : many}`

/** A short description of what a diff did, for steps that weren't given a label. */
export function describe(d: Diff): { label: string; kind: StepKind } {
  const L = d.lines
  const A = d.assignments
  const f = Object.keys(d.fields)
  if (f.includes('shape')) return { label: 'Panel shape', kind: 'shape' }
  if (f.includes('width') || f.includes('height')) return { label: 'Panel size', kind: 'settings' }
  if (L.add.length && L.del.length && !L.mod.length && L.add.length >= L.del.length && L.del.length <= 2) return { label: L.del.length === 1 && L.add.length === 2 ? 'Split line' : `Reshaped ${n(L.del.length, 'line')}`, kind: 'line' }
  if (L.add.length && !L.del.length) return { label: `Drew ${n(L.add.length, 'line')}`, kind: 'line' }
  if (L.del.length && !L.add.length && !L.mod.length) return { label: `Deleted ${n(L.del.length, 'line')}`, kind: 'delete' }
  if (L.mod.length && !L.add.length && !L.del.length) return { label: `Moved ${n(L.mod.length, 'line')}`, kind: 'move' }
  if (L.add.length || L.del.length || L.mod.length) return { label: `Edited ${n(L.add.length + L.del.length + L.mod.length, 'line')}`, kind: 'line' }
  const verb = (c: ById<unknown>) => (!c.del.length && !c.mod.length ? 'Added' : !c.add.length && !c.mod.length ? 'Removed' : 'Changed')
  const most = (c: ById<unknown>) => Math.max(c.add.length, c.del.length, c.mod.length)
  const C = d.lists?.copper
  const F = d.lists?.fittings as ById<Fitting> | undefined
  if (C && F) return { label: `${verb(C)} accessories`, kind: 'copper' }
  if (C) return { label: `${verb(C)} ${n(most(C), 'copper line')}`, kind: 'copper' }
  if (F) {
    const kinds = new Set([...F.add, ...F.mod].map((f) => f.kind))
    const t = kinds.size === 1 ? FITTINGS[[...kinds][0]] : null
    return { label: `${verb(F)} ${t ? n(most(F), t.label.toLowerCase(), t.many) : 'hardware'}`, kind: 'fitting' }
  }
  if (A.add.length || A.mod.length || A.del.length) {
    if (A.del.length && !A.add.length && !A.mod.length) return { label: `Cleared glass on ${n(A.del.length, 'piece')}`, kind: 'glass' }
    return { label: `Glass on ${n(A.add.length + A.mod.length, 'piece')}`, kind: 'glass' }
  }
  if (d.lists?.bars) return { label: 'Reinforcing bars', kind: 'other' }
  if (d.lists?.paint) return { label: d.lists.paint.add.length ? 'Painted details' : 'Erased painted details', kind: 'line' }
  if (d.lists) return { label: 'Sections', kind: 'other' }
  if (f.includes('structure')) return { label: 'Size limits', kind: 'settings' }
  if (f.includes('traces')) return { label: 'Pictures', kind: 'picture' }
  if (f.includes('seams')) return { label: 'Seam settings', kind: 'settings' }
  if (f.includes('solder')) return { label: 'Solder colour', kind: 'settings' }
  if (f.includes('layout')) return { label: 'Sheet settings', kind: 'settings' }
  if (f.includes('checks')) return { label: 'Check limits', kind: 'settings' }
  if (f.includes('name')) return { label: 'Renamed', kind: 'settings' }
  return { label: 'Change', kind: 'other' }
}
