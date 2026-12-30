import { useMemo } from 'react'
import { placedShapes, shapeColor, type PlacedShape } from '../geometry/fittings'
import type { Fitting, Object3D } from '../model/types'

const path = (s: PlacedShape) => s.pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join('') + (s.closed ? 'Z' : '')

/** Hardware at its real size. */
export function FittingShapes({ fittings, object, px, faint, lit }: { fittings: Fitting[]; object?: Object3D; /** one screen pixel, in inches */ px: number; /** just a reminder that it's there */ faint?: boolean; /** light from behind: metal lets none through */ lit?: boolean }) {
  const shapes = useMemo(() => placedShapes(fittings, object), [fittings, object])
  if (!shapes.length) return null
  return (
    <g className={`fittings ${faint ? 'faint' : ''}`} style={{ pointerEvents: 'none' }}>
      {shapes.map((s, i) => {
        const color = lit && s.fill !== 'gem' ? '#1d1a17' : shapeColor(s)
        const d = path(s)
        if (s.wire && s.fill !== 'dark')
          return (
            <g key={i}>
              <path d={d} stroke="#4a3a1c" strokeWidth={Math.max(s.wire, 2.5 * px) + 1.6 * px} />
              <path d={d} stroke={color} strokeWidth={Math.max(s.wire, 2.5 * px)} />
            </g>
          )
        if (s.wire) return <path key={i} d={d} stroke={color} strokeWidth={Math.max(s.wire, px)} />
        return <path key={i} d={d} style={{ fill: color }} stroke={s.fill === 'light' || lit ? undefined : '#4a3a1c'} strokeWidth={px} opacity={s.fill === 'light' && s.of.kind === 'gem' ? 0.6 : undefined} />
      })}
    </g>
  )
}
