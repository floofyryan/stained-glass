import { create } from 'zustand'
import { applyPattern, DEFAULT_PATTERN, FACE_PATTERNS, patternFaces, type FacePattern, type FaceShape, type PatternScope } from '../../geometry/facePatterns'
import { newLineId, useStore } from '../../store/store'

type State = {
  shape: FaceShape
  pattern: FacePattern
  /** add the pattern to the lines already there */
  keep: boolean
  /** patterns can go wider than lines do: every side, or every face */
  wide: 'sides' | 'all' | null
  /** the pattern just put on, so changing a setting changes it too */
  last: { stepId: string; face: number } | null
}

/** Settings of the Design tools, shared by the Model step and the 3D view beside Draw. */
export const useDesign = create<State>(() => ({ shape: { kind: 'circle', sides: 6, join: true }, pattern: DEFAULT_PATTERN, keep: false, wide: null, last: null }))

const top = () => {
  const s = useStore.getState()
  return !s.pendingBase ? (s.steps[s.cursor - 1]?.id ?? null) : null
}

export function patternScope(): PatternScope {
  return useDesign.getState().wide ?? (useStore.getState().symmetry.mode === 'faces' ? 'match' : 'one')
}

/** Put the chosen pattern on the face clicked, and on the others the setting takes in. */
export function putPattern(face: number) {
  const { pattern, keep } = useDesign.getState()
  const o = useStore.getState().project.shape?.object
  if (!o?.faces[face]) return
  const faces = patternFaces(o, face, patternScope())
  const name = FACE_PATTERNS.find((p) => p.id === pattern.kind)!.label
  const before = useStore.getState().steps[useStore.getState().cursor - 1]?.id ?? null
  useStore.getState().update((p) => ({ ...p, lines: applyPattern(p.lines, o, faces, pattern, keep, newLineId) }), {
    label: pattern.kind === 'plain' ? `Cleared ${faces.length === 1 ? 'a face' : `${faces.length} faces`}` : `${name} on ${faces.length === 1 ? o.faces[face].name : `${faces.length} faces`}`,
    kind: 'line',
  })
  const id = top()
  useDesign.setState({ last: id && id !== before ? { stepId: id, face } : null })
}

/** The pattern just put on is still the last thing done, so a new setting can change it. */
export const patternLive = () => {
  const { last } = useDesign.getState()
  return !!last && top() === last.stepId
}

/** Change a setting; a pattern just put on follows. */
export function changePattern(change: () => void) {
  const { last } = useDesign.getState()
  const live = patternLive()
  change()
  if (!live || !last) return
  useStore.getState().deleteStep(last.stepId)
  putPattern(last.face)
}
