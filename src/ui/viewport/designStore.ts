import { splitByFace } from '../../geometry/camera3d'
import { isMotif, MOTIFS } from '../../geometry/motifs'
import { facePairs, shapeOf } from '../../geometry/adjust'
import { DEFAULT_MOTIF } from '../../geometry/motifs'
import type { Pt } from '../../model/types'
import { create } from 'zustand'
import { applyPattern, DEFAULT_PATTERN, FACE_PATTERNS, faceShape, patternFaces, type FacePattern, type FaceShape, type PatternScope } from '../../geometry/facePatterns'
import { newLineId, useStore } from '../../store/store'

type State = {
  shape: FaceShape
  pattern: FacePattern
  /** add the pattern to the lines already there */
  keep: boolean
  /** patterns can go wider than lines do: every side, or every face */
  wide: 'sides' | 'all' | null
  /** the pattern or shape just put on, so changing a setting changes it too */
  last: { stepId: string; of: 'pattern' | 'shape'; again: () => void } | null
  snap: boolean
  /** snap to a grid this size on the face (0: none), inches */
  grid: number
  /** change every petal, or both sides, together */
  alike: boolean
  /** the line picked to change */
  picked: string | null
}

/** Settings of the Design tools, shared by the Model step and the 3D view beside Draw. */
export const useDesign = create<State>(() => ({ shape: { kind: 'circle', sides: 6, join: true, motif: DEFAULT_MOTIF }, pattern: DEFAULT_PATTERN, keep: false, wide: null, last: null, snap: true, grid: 0, alike: true, picked: null }))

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
  useDesign.setState({ last: id && id !== before ? { stepId: id, of: 'pattern', again: () => putPattern(face) } : null })
}

/** Draw the chosen shape on a face, from its middle (or a corner) to `b`. */
export function putShape(face: number, a: Pt, b: Pt, even: boolean) {
  const { project, addLines } = useStore.getState()
  const o = project.shape?.object
  if (!o?.faces[face]) return
  const before = top()
  const { shape } = useDesign.getState()
  const name = isMotif(shape.kind) ? MOTIFS.find((m) => m.id === shape.kind)!.label : { circle: 'Circle', rect: 'Rectangle', polygon: 'Polygon', star: 'Star' }[shape.kind as 'circle' | 'rect' | 'polygon' | 'star']
  addLines(faceShape(o, face, a, b, shape, even, project.lines, newLineId), { label: `Drew a ${name.toLowerCase()}`, kind: 'line' })
  const id = top()
  useDesign.setState({ last: id && id !== before ? { stepId: id, of: 'shape', again: () => putShape(face, a, b, even) } : null })
}

/** The picked line's whole shape, with the lead that joins it to the edge. */
export function pickedLines() {
  const { lines } = useStore.getState().project, l = lines.find((x) => x.id === useDesign.getState().picked)
  if (!l) return null
  const shape = shapeOf(lines, l)
  return { line: l, shape, whole: l.part ? lines.filter((x) => x.part?.of === l.part!.of) : [l] }
}
export function removePicked(all: boolean) {
  const p = pickedLines()
  if (!p) return
  const { project, symmetry, deleteLines } = useStore.getState()
  const o = project.shape?.object
  const ids = new Set((all ? p.whole : [p.line]).map((l) => l.id))
  // the same drawing on matching faces goes too, when they're being changed together
  const face = o && splitByFace(o, p.line)[0]?.face
  if (o && face !== undefined && symmetry.mode === 'faces') for (const x of facePairs(project.lines, o, face, new Set(ids))) ids.add(x.to)
  useDesign.setState({ picked: null })
  deleteLines([...ids])
}

/** Change a setting; a pattern or shape just put on, with nothing done since, follows. */
export function changeLast(of: 'pattern' | 'shape', change: () => void) {
  const { last } = useDesign.getState()
  const live = last?.of === of && top() === last.stepId
  change()
  if (!live) return
  useStore.getState().deleteStep(last.stepId)
  last.again()
}
