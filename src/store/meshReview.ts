/** Going through the Model step's problems one at a time. */
import { buildObject, defaultParams } from '../geometry/object3d'
import { evalModifiers } from '../mesh/modifiers'
import { DEFAULT_CHECK } from '../mesh/mesh'
import { noSel } from '../mesh/ops'
import { meshProblems, newEdges, type MeshFix, type MeshProblem } from '../mesh/problems'
import type { GlassSheet, Mesh, Modifier, Project } from '../model/types'
import { memoLast } from './analysis'
import { commitMesh, currentMesh, useModel } from './model'
import { make } from './session'
import { useStore } from './store'

/** The largest sheet you have (most are 6 × 4). */
export const biggestSheet = memoLast((library: GlassSheet[]): [number, number] => {
  const big = library.filter((g) => !g.isScrap).sort((a, b) => b.width * b.height - a.width * a.height)[0]
  return big ? [Math.max(big.width, big.height), Math.min(big.width, big.height)] : [6, 4]
})

/** The room at a sheet's edges, as Check allows, less what the seams take off a piece. */
export const sheetWaste = (p: Project) => Math.max(0, 2 * p.layout.edgeTrim + p.layout.cuttingRoom - 1 / 32)

const find = memoLast((mesh: Mesh, mods: Modifier[] | undefined, sheet: [number, number], waste: number) => {
  const full = evalModifiers(mesh, mods)
  return meshProblems(mesh, full.faces.some((f) => f.open) ? { ...full, faces: full.faces.filter((f) => !f.open) } : full, { ...DEFAULT_CHECK, sheet, waste })
})
const split = memoLast((all: MeshProblem[], declined: string[] | undefined) => ({ all, left: all.filter((p) => !declined?.includes(p.key)), declined: all.filter((p) => declined?.includes(p.key)) }))
const NONE: MeshProblem[] = []

function meshProblemsNow() {
  const { project, library } = useStore.getState()
  const mesh = currentMesh()
  const o = project.shape?.object
  return split(mesh && o ? find(mesh, o.params.kind === 'mesh' ? o.params.modifiers : undefined, biggestSheet(library), sheetWaste(project)) : NONE, project.declined)
}

export function useMeshProblems() {
  useStore((s) => s.project)
  useStore((s) => s.library)
  return meshProblemsNow()
}

function fitsObject(f: MeshFix): boolean {
  if (f.join) return true
  const mesh = currentMesh()
  const o = useStore.getState().project.shape?.object
  if (!mesh || !o) return false
  try {
    return !buildObject({ ...(o.params.kind === 'mesh' ? o.params : defaultParams('mesh')), kind: 'mesh', mesh: f.apply(mesh) }).overlaps
  } catch {
    return false
  }
}

const worked = new WeakMap<MeshProblem, { fixes: MeshFix[]; put: Map<MeshFix, ReturnType<typeof newEdges>> }>()

export function useMeshReview() {
  const { left } = useMeshProblems()
  const review = useModel((s) => s.review)
  const problem = review?.key ? (left.find((p) => p.key === review.key) ?? left[Math.min(review.place, left.length - 1)] ?? null) : null
  let w = problem ? worked.get(problem) : undefined
  // only fixes the object can take: it still has to lie flat without its faces overlapping
  if (problem && !w) worked.set(problem, (w = { fixes: problem.fixes().filter((f) => fitsObject(f)), put: new Map() }))
  const fixes = w?.fixes ?? []
  const fix = fixes[Math.min(review?.pick ?? 0, fixes.length - 1)] ?? null
  const mesh = currentMesh()
  if (w && fix && !fix.join && mesh && !w.put.has(fix)) w.put.set(fix, newEdges(mesh, fix.apply(mesh)))
  return { review, left, problem, fixes, fix, pick: Math.max(0, fixes.indexOf(fix!)), put: (w && fix && w.put.get(fix)) ?? null }
}

export function showMeshProblem(p: MeshProblem, left: MeshProblem[], tally?: { yes: number; no: number }) {
  const was = tally ?? useModel.getState().review ?? { yes: 0, no: 0 }
  useModel.getState().set({ review: { key: p.key, place: Math.max(0, left.indexOf(p)), pick: 0, yes: was.yes, no: was.no } })
}

function next(before: MeshProblem[], from: MeshProblem, tally: { yes: number; no: number }) {
  const { left } = meshProblemsNow()
  const to = before.slice(before.indexOf(from) + 1).map((p) => left.find((x) => x.key === p.key)).find(Boolean) ?? left.find((p) => p.key !== from.key)
  if (to) showMeshProblem(to, left, tally)
  else useModel.getState().set({ review: { key: '', place: 0, pick: 0, ...tally } })
}

export function acceptMeshFix(p: MeshProblem, fix: MeshFix, left: MeshProblem[]) {
  const mesh = currentMesh()
  const r = useModel.getState().review
  if (!mesh) return
  // the object may refuse the change, and says why
  if (fix.join ? !make({ kind: 'combine', target: fix.join[0], tools: [fix.join[1]], op: 'join', keep: false }) : !commitMesh(fix.apply(mesh), fix.step)) return
  useModel.getState().set({ sel: noSel(), preview: null, lastOp: null })
  next(left, p, { yes: (r?.yes ?? 0) + 1, no: r?.no ?? 0 })
}

export function declineMeshFix(p: MeshProblem, left: MeshProblem[]) {
  const r = useModel.getState().review
  useStore.getState().decline([p.key])
  next(left, p, { yes: r?.yes ?? 0, no: (r?.no ?? 0) + 1 })
}
