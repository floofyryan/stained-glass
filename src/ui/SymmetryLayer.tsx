import { useMemo } from 'react'
import { outlinePath, panelOf } from '../geometry/outline'
import { symmetryGuides } from '../geometry/shapes'
import type { Pt } from '../model/types'
import { useStore } from '../store/store'
import { useView } from './viewContext'

/** How far a mirror line runs past the panel, in screen pixels. */
const PAST = 11

/** Two arrowheads back to back across a mirror line: the design flips over it here. */
function FlipMark({ at, along, px }: { at: Pt; along: Pt; px: number }) {
  const deg = (Math.atan2(along.y, along.x) * 180) / Math.PI
  return <path transform={`translate(${at.x} ${at.y}) rotate(${deg}) scale(${px})`} d="M-5.5 -4H5.5L0 -12ZM-5.5 4H5.5L0 12Z" />
}

/** Where symmetry flips the design over (glowing lines), or just turns it (dashes). It goes over the glass, but under the piece numbers and what is being drawn. */
export function SymmetryLayer() {
  const symmetry = useStore((s) => s.symmetry)
  const width = useStore((s) => s.project.width)
  const height = useStore((s) => s.project.height)
  const shape = useStore((s) => s.project.shape)
  const { px } = useView()
  const { mirrors, turns } = useMemo(() => symmetryGuides(symmetry, width, height, PAST * px), [symmetry, width, height, px])
  if (!mirrors.length && !turns.length) return null
  const lines = (ls: [Pt, Pt][], name: string) => ls.map(([a, b], i) => <line key={name + i} className={name} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />)
  return (
    <g className={`sym-guides ${mirrors.length > 6 ? 'many' : ''}`}>
      {lines(mirrors, 'glow')}
      {lines(mirrors, 'edge')}
      {lines(mirrors, 'line')}
      {turns.length > 0 && (
        <>
          <clipPath id="panel-clip">
            <path d={outlinePath(panelOf(width, height, shape).lines)} />
          </clipPath>
          <g clipPath="url(#panel-clip)">
            {lines(turns, 'edge turn')}
            {lines(turns, 'line turn')}
          </g>
        </>
      )}
      {mirrors.length <= 6 &&
        mirrors.flatMap(([a, b], i) => {
          const along = { x: b.x - a.x, y: b.y - a.y }
          return [a, b].map((at, k) => <FlipMark key={`${i}-${k}`} at={at} along={along} px={px} />)
        })}
      {mirrors.length !== 1 && <circle cx={width / 2} cy={height / 2} r={4 * px} />}
    </g>
  )
}
