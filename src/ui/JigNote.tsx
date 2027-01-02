import { angleGroups } from '../geometry/assembly'
import type { Object3D } from '../model/types'
import { hasJigs, jigFor } from '../model/workshop'
import { useStore } from '../store/store'

const MOST = 4

/** Whether your jigs hold every joint of an object, and the angles they don't. Nothing until you've said which jigs you have. */
export function JigNote({ object }: { object: Object3D }) {
  const workshop = useStore((s) => s.workshop)
  if (!hasJigs(workshop)) return null
  const missing = angleGroups(object).flatMap((g) => {
    const fit = jigFor(g.angle, workshop)
    return fit.kind === 'none' ? [{ ...g, nearest: fit.nearest }] : []
  })
  if (!missing.length) return <p className="ok-text small">Your jigs hold every joint.</p>
  return (
    <p className="warn-text">
      No jig of yours holds{' '}
      {missing.slice(0, MOST).map((g, i) => (
        <span key={g.angle}>
          {i > 0 && ', '}
          <b>{g.angle}°</b> ({g.count} {g.count === 1 ? 'joint' : 'joints'}
          {g.nearest !== null && `, nearest is ${g.nearest}°`})
        </span>
      ))}
      {missing.length > MOST && ` and ${missing.length - MOST} more angles`}.
    </p>
  )
}
