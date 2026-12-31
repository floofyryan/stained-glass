import { strokePath } from '../geometry/paint'
import type { PaintStroke } from '../model/types'
import type { ReactNode } from 'react'
import { shapeToSvgPath } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import { usePieces } from '../store/analysis'
import { SymmetryMarks } from './ProblemLayer'
import { SymmetryLayer } from './SymmetryLayer'
import { useStore } from '../store/store'
import { useView } from './viewContext'

const tint = (n: number) => `hsl(${(n * 47) % 360} 55% 88%)`

/** Piece numbers, sized in screen units but capped by the piece size. */
export function PieceNumbers({ pieces, highlight }: { pieces: Piece[]; highlight?: string | null }) {
  const { px } = useView()
  return (
    <g className="piece-numbers">
      {pieces.map((p) => {
        const fs = Math.min(13 * px, Math.sqrt(p.area) * 0.45)
        return (
          <text key={p.id} x={p.label.x} y={p.label.y} fontSize={fs} className={p.id === highlight ? 'hl' : ''} dy="0.35em">
            {p.number}
          </text>
        )
      })}
    </g>
  )
}

export function DrawOverlay() {
  const { pieces } = usePieces()
  const showNumbers = useStore((s) => s.showNumbers)
  return (
    <g>
      <g className="piece-tints">
        {pieces.map((p) => (
          <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fill={tint(p.number)} fillRule="evenodd" />
        ))}
      </g>
      <IssueMarks />
      <SymmetryLayer />
      {showNumbers && <PieceNumbers pieces={pieces} />}
    </g>
  )
}

/** Gaps, hanging lines and broken symmetry, marked on the drawing. ProblemLayer shows the one being looked at. */
export function IssueMarks(): ReactNode {
  const { gaps, dangling, looseEnds } = usePieces()
  const { px } = useView()
  return (
    <g style={{ pointerEvents: 'none' }}>
      <SymmetryMarks />
      {dangling.map(([a, b], i) => (
        <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="dangling" />
      ))}
      {looseEnds.map((p, i) => (
        <circle key={'e' + i} cx={p.x} cy={p.y} r={6 * px} className="loose-end" />
      ))}
      {gaps.map((g, i) => (
        <g key={'g' + i}>
          <line x1={g.at.x} y1={g.at.y} x2={g.to.x} y2={g.to.y} className="gap-line" />
          <circle cx={g.at.x} cy={g.at.y} r={9 * px} className="gap" />
        </g>
      ))}
    </g>
  )
}

/** Painted details, on top of the glass. */
export function PaintLayer({ paint }: { paint: PaintStroke[] }) {
  return (
    <g style={{ pointerEvents: 'none' }}>
      {paint.map((s) => (
        <path key={s.id} className="paint" d={strokePath(s)} strokeWidth={s.width} />
      ))}
    </g>
  )
}
