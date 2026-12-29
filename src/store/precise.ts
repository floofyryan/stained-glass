/** Exact sizes: a line's length and angle, and parallel copies. */
import { dragJoint, keepGlass } from '../geometry/joints'
import { panelOf } from '../geometry/outline'
import { angleOf, atAngle, offsetLines, runsOf, sidesOf } from '../geometry/parallel'
import { clipLinesToPanel } from '../geometry/shapes'
import { symmetryMaps } from '../geometry/slivers'
import { add, dist, scale, sub } from '../geometry/vec'
import type { LeadLine } from '../model/types'
import { detect } from './analysis'
import { networkIn, unlocked } from './joints'
import { newLineId, useStore } from './store'

/** The end that moves when a line's size is typed: the one less held by other lead. */
function movingEnd(l: LeadLine): 'p0' | 'p1' {
  const net = networkIn(useStore.getState().project)
  const held = (end: 'p0' | 'p1') => {
    const j = net.joints[net.at.get(`${l.id} ${end}`)!]
    return j.ends.length + (j.host ? 1 : 0) + (net.pinned.has(net.at.get(`${l.id} ${end}`)!) ? 1000 : 0)
  }
  return held('p0') < held('p1') ? 'p0' : 'p1'
}

/** 0 and 180 are both flat: a line's angle is half a turn at most. */
export const slopeOf = (l: LeadLine) => (Math.round(angleOf(sub(l.p1, l.p0)) * 10) % 1800) / 10

/** Give a straight line this length and angle. One end stays; lines joined to the other follow it. */
export function setLine(l: LeadLine, length: number, angle: number) {
  if (!unlocked([l.id]).length) return
  const { project, symmetry, update } = useStore.getState()
  const net = networkIn(project)
  const end = movingEnd(l)
  const fixed = l[end === 'p0' ? 'p1' : 'p0']
  const now = sub(l[end], fixed)
  const way = [atAngle(angle), atAngle(angle + 180)].sort((a, b) => b.x * now.x + b.y * now.y - (a.x * now.x + a.y * now.y))[0]
  const panel = panelOf(project.width, project.height, project.shape)
  const lines = dragJoint(net, net.at.get(`${l.id} ${end}`)!, add(fixed, scale(way, length)), (at) => symmetryMaps(at, symmetry, panel))
  const pieces = (ls: LeadLine[]) => ({ lines: ls, pieces: detect(project.width, project.height, ls, project.shape).pieces })
  update((p) => ({ ...p, lines, assignments: keepGlass(p.assignments, pieces(project.lines), pieces(lines)) }), { label: 'Set a line’s size', kind: 'move' })
}

/** The sides a parallel copy can go on, and what it would draw there. */
export function parallelSides(selection: string[], d: number): { label: string; lines: () => LeadLine[] }[] {
  const { project } = useStore.getState()
  const mine = project.lines.filter((l) => selection.includes(l.id) && dist(l.p0, l.p1) > 1e-4)
  if (!mine.length) return []
  const panel = panelOf(project.width, project.height, project.shape)
  const rests = [...project.lines.filter((l) => !selection.includes(l.id)), ...panel.lines, ...panel.folds]
  const runs = runsOf(mine)
  const draw = (signs: number[]) => clipLinesToPanel(offsetLines(runs, signs, d, rests, newLineId), panel, 'inside', newLineId)
  const sides = sidesOf(runs).map((s) => ({ label: s.label, lines: () => draw(s.signs) }))
  return [...sides, { label: 'Both', lines: () => sides.flatMap((s) => s.lines()) }]
}

export function addParallel(lines: LeadLine[]) {
  const { addLines, set } = useStore.getState()
  set({ ghost: [] })
  if (!lines.length) return
  addLines(lines, { label: 'Parallel copy', kind: 'line' })
  set({ selection: lines.map((l) => l.id) })
}
