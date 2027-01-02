/** Going through the Model step's problems one at a time. */
import { buildObject, defaultParams } from '../geometry/object3d'
import { evalModifiers } from '../mesh/modifiers'
import { DEFAULT_CHECK } from '../mesh/mesh'
import { noSel } from '../mesh/ops'
import { meshProblems, newEdges, type MeshFix, type MeshProblem } from '../mesh/problems'
import type { CheckSettings, GlassSheet, Mesh, Modifier } from '../model/types'
import { checksOf, type SizeLimit } from '../model/workshop'
import { memoLast } from './analysis'
import { commitMesh, currentMesh, useModel } from './model'
import { useStore } from './store'

/** The largest sheet you have (most are 6 × 4). */
export const biggestSheet = memoLast((library: GlassSheet[]): [number, number] => {
  const big = library.filter((g) => !g.isScrap).sort((a, b) => b.width * b.height - a.width * a.height)[0]
  return big ? [Math.max(big.width, big.height), Math.min(big.width, big.height)] : [6, 4]
})

/** The biggest face you can make: what your sheets allow, or the limit you set if that is less. */
export type FaceLimit = { size: [number, number]; by: 'sheet' | 'limit' }
export const faceLimit = memoLast((library: GlassSheet[], max: SizeLimit | null): FaceLimit => {
  const sheet = biggestSheet(library)
  if (!max) return { size: sheet, by: 'sheet' }
  const size: [number, number] = [Math.min(sheet[0], Math.max(max.width, max.height)), Math.min(sheet[1], Math.min(max.width, max.height))]
  return { size, by: size[0] < sheet[0] || size[1] < sheet[1] ? 'limit' : 'sheet' }
})

const find = memoLast((mesh: Mesh, mods: Modifier[] | undefined, most: FaceLimit, checks: CheckSettings, sharpJoint: number) =>
  meshProblems(mesh, evalModifiers(mesh, mods), { ...DEFAULT_CHECK, sheet: most.size, limited: most.by === 'limit', minPiece: checks.minWidth, sharpJoint }),
)
const split = memoLast((all: MeshProblem[], declined: string[] | undefined) => ({ all, left: all.filter((p) => !declined?.includes(p.key)), declined: all.filter((p) => declined?.includes(p.key)) }))
const NONE: MeshProblem[] = []

function meshProblemsNow() {
  const { project, library, workshop } = useStore.getState()
  const mesh = currentMesh()
  const o = project.shape?.object
  return split(mesh && o ? find(mesh, o.params.kind === 'mesh' ? o.params.modifiers : undefined, faceLimit(library, workshop.maxPiece), checksOf(project, workshop), workshop.minJoint) : NONE, project.declined)
}

export function useMeshProblems() {
  useStore((s) => s.project)
  useStore((s) => s.library)
  useStore((s) => s.workshop)
  return meshProblemsNow()
}

function fitsObject(f: MeshFix): boolean {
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
  if (w && fix && mesh && !w.put.has(fix)) w.put.set(fix, newEdges(mesh, fix.apply(mesh)))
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
  if (!commitMesh(fix.apply(mesh), fix.step)) return
  useModel.getState().set({ sel: noSel(), preview: null, lastOp: null })
  next(left, p, { yes: (r?.yes ?? 0) + 1, no: r?.no ?? 0 })
}

export function declineMeshFix(p: MeshProblem, left: MeshProblem[]) {
  const r = useModel.getState().review
  useStore.getState().decline([p.key])
  next(left, p, { yes: r?.yes ?? 0, no: (r?.no ?? 0) + 1 })
}
