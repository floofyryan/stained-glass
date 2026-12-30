/**
 * The design timeline. Every change is a step that records what it did as a
 * diff (lines and glass added, removed or changed by id, and any other project
 * fields it set). Because a step is a diff and not a snapshot, it can be replayed
 * on a different starting point: roll back to an earlier step, change something
 * there, and the later steps are re-applied on top, as in a parametric CAD
 * timeline. Steps made by a feature with settings (panel shape, border, 3D object)
 * keep those settings so they can be edited later.
 */
import { eachCopper } from '../geometry/copper'
import type { CopperLine, LeadLine, PieceAssignment, Project } from '../model/types'

type ById<T> = { add: T[]; del: string[]; mod: T[] }
export type Diff = {
  lines: ById<LeadLine>
  assignments: ById<PieceAssignment>
  /** absent when the step left the copper alone */
  copper?: ById<CopperLine>
  /** other top-level fields this step set (absent key = untouched; value undefined = removed) */
  fields: Partial<Record<keyof Project, unknown>>
}

/** Settings of a feature step, so it can be re-run with new values. */
export type StepEdit =
  | { kind: 'shape'; shape: Project['shape'] | undefined }
  | { kind: 'border'; width: number; corners: 'square' | 'mitre'; design: 'fit' | 'clip' | 'keep'; pieces: number | null }
  | { kind: 'object'; params: NonNullable<NonNullable<Project['shape']>['object']>['params'] }

export type StepKind = 'line' | 'delete' | 'move' | 'glass' | 'shape' | 'border' | 'object' | 'fix' | 'import' | 'settings' | 'picture' | 'copper' | 'other'

export type Step = {
  id: string
  label: string
  kind: StepKind
  at: number
  edit?: StepEdit
  diff: Diff
  /** the project after this step (kept up to date when earlier steps change) */
  after: Project
}

export type StepMeta = { label?: string; kind?: StepKind; edit?: StepEdit }

const SKIP = new Set<keyof Project>(['lines', 'assignments', 'copper', 'updatedAt', 'id', 'createdAt'])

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

export function diffProjects(a: Project, b: Project): Diff {
  const fields: Diff['fields'] = {}
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof Project)[])
  for (const k of keys) {
    if (SKIP.has(k)) continue
    if (a[k] !== b[k] && JSON.stringify(a[k]) !== JSON.stringify(b[k])) fields[k] = b[k]
  }
  const copper = diffById(a.copper ?? [], b.copper ?? [])
  return { lines: diffById(a.lines, b.lines), assignments: diffById(a.assignments, b.assignments), ...(changes(copper) ? { copper } : {}), fields }
}

const changes = (d: ById<unknown>) => d.add.length + d.del.length + d.mod.length > 0

function applyById<T extends { id: string }>(list: T[], d: ById<T>): T[] {
  if (!changes(d)) return list
  const del = new Set(d.del)
  const mod = new Map(d.mod.map((x) => [x.id, x]))
  const out = list.filter((x) => !del.has(x.id)).map((x) => mod.get(x.id) ?? x)
  const have = new Set(out.map((x) => x.id))
  for (const x of d.add) if (!have.has(x.id)) out.push(x)
  return out
}

/** Replay a step's diff on a (possibly different) project. Changes to things that are gone are skipped. */
export function applyDiff(p: Project, d: Diff): Project {
  const out: Project = { ...p, lines: applyById(p.lines, d.lines), assignments: applyById(p.assignments, d.assignments), ...(d.copper ? { copper: applyById(p.copper ?? [], d.copper) } : {}) }
  for (const [k, v] of Object.entries(d.fields)) {
    if (v === undefined) delete (out as Record<string, unknown>)[k]
    else (out as Record<string, unknown>)[k] = v
  }
  return out
}

export const isEmpty = (d: Diff) =>
  !changes(d.lines) && !changes(d.assignments) && !d.copper && !Object.keys(d.fields).length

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
export function mapDiff(d: Diff, line: (l: LeadLine) => LeadLine | null, point: (q: PieceAssignment['seed']) => PieceAssignment['seed'] | null): Diff {
  const lines = (ls: LeadLine[]) => ls.map(line).filter((l): l is LeadLine => !!l)
  const seeds = (as: PieceAssignment[]) => as.flatMap((a) => {
    const s = point(a.seed)
    return s ? [{ ...a, seed: s }] : []
  })
  const copper = (cs: CopperLine[]) => eachCopper(cs, lines)
  return {
    ...d,
    ...(d.copper ? { copper: { add: copper(d.copper.add), del: d.copper.del, mod: copper(d.copper.mod) } } : {}),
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
  const C = d.copper
  if (C) {
    const verb = !C.del.length && !C.mod.length ? 'Added' : !C.add.length && !C.mod.length ? 'Removed' : 'Changed'
    return { label: `${verb} ${n(Math.max(C.add.length, C.del.length, C.mod.length), 'copper line')}`, kind: 'copper' }
  }
  if (A.add.length || A.mod.length || A.del.length) {
    if (A.del.length && !A.add.length && !A.mod.length) return { label: `Cleared glass on ${n(A.del.length, 'piece')}`, kind: 'glass' }
    return { label: `Glass on ${n(A.add.length + A.mod.length, 'piece')}`, kind: 'glass' }
  }
  if (f.includes('traces')) return { label: 'Pictures', kind: 'picture' }
  if (f.includes('seams')) return { label: 'Seam settings', kind: 'settings' }
  if (f.includes('layout')) return { label: 'Sheet settings', kind: 'settings' }
  if (f.includes('checks')) return { label: 'Check limits', kind: 'settings' }
  if (f.includes('name')) return { label: 'Renamed', kind: 'settings' }
  return { label: 'Change', kind: 'other' }
}
