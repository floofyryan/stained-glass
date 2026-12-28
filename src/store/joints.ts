import { disconnect, endsToFree, networkOf, sharedJoint, twinsOf, type Network } from '../geometry/joints'
import { panelOf } from '../geometry/outline'
import { symmetryMaps } from '../geometry/slivers'
import type { Project } from '../model/types'
import { useStore } from './store'

export const networkIn = (p: Project): Network => {
  const panel = panelOf(p.width, p.height, p.shape)
  return networkOf(p.lines, [...panel.lines, ...panel.folds])
}

/** What Disconnect would do to the selected lines, or null when they touch nothing. */
export function disconnectOffer(p: Project, ids: string[]): { joint: boolean; ends: number } | null {
  const chosen = ids.filter((id) => p.lines.some((l) => l.id === id))
  if (!chosen.length) return null
  const net = networkIn(p)
  const ends = endsToFree(net, chosen).length
  return ends ? { joint: sharedJoint(net, chosen) !== null, ends } : null
}

/** Pull the selected lines apart where they meet, or away from what they touch. */
export function disconnectSelection() {
  const { project, selection, symmetry, update } = useStore.getState()
  if (!disconnectOffer(project, selection)) return
  const net = networkIn(project)
  const panel = panelOf(project.width, project.height, project.shape)
  const twins = twinsOf(net, selection, (at) => symmetryMaps(at, symmetry, panel))
  update((p) => ({ ...p, lines: disconnect(net, selection, twins) }), { label: 'Disconnected lines', kind: 'move' })
}
