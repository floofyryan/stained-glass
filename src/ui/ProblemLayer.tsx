import { lineToSvgPath } from '../geometry/bezier'
import { shapeToSvgPath } from '../geometry/polygon'
import { useProblems, useReview, useShown } from '../store/problems'
import type { Pt } from '../model/types'
import { useStore } from '../store/store'
import { useView } from './viewContext'

type Curve = Parameters<typeof lineToSvgPath>[0]
const d = (l: Omit<Curve, 'id'>) => lineToSvgPath({ id: '', ...l })
const way = (...ps: Pt[]) => `M${ps.map((p) => `${p.x} ${p.y}`).join('L')}`

/** Every place the symmetry is broken: the lines at fault glow, and dashes show where their copies belong. */
export function SymmetryMarks() {
  const { left } = useProblems()
  const reviewing = !!useShown().problem
  const ps = left.filter((p) => p.group === 'symmetry')
  if (!ps.length) return null
  return (
    <g className={`sym-marks ${reviewing ? 'quiet' : ''}`}>
      {ps.map((p) => (
        <g key={p.key}>
          {p.show.lines?.map((l, i) => (
            <path key={i} d={d(l)} className="off" />
          ))}
          {p.missing?.map((l) => (
            <path key={l.id} d={d(l)} className="wanted" />
          ))}
        </g>
      ))}
    </g>
  )
}

/** The problem being looked at: what is wrong in red, what the fix would put there in green. */
export function ProblemLayer() {
  const { problem: p, change, fix } = useReview()
  const library = useStore((st) => st.library)
  const { px } = useView()
  if (!p) return null
  const s = p.show
  const gone = new Set(change?.gone.map((l) => l.id))
  const at = s.measure ? { x: (s.measure[0].x + s.measure[1].x) / 2, y: (s.measure[0].y + s.measure[1].y) / 2 } : (s.corner?.[1] ?? s.circle?.at ?? p.at)
  const w = (s.note.length * 6.7 + 16) * px
  const h = 20 * px
  // beside the spot, not on it
  const pill = { x: at.x, y: at.y - 30 * px }
  return (
    <g className={`problem ${p.severity}`}>
      {/* the glass the changed pieces would be */}
      {fix?.pieces?.map((q, i) => (
        <path key={i} d={shapeToSvgPath(q.outer, q.holes)} fillRule="evenodd" fill={library.find((g) => g.id === q.glassId)?.color ?? 'none'} className="fix-piece" />
      ))}
      {s.area && <path d={shapeToSvgPath(s.area.outer, s.area.holes)} fillRule="evenodd" className="area" />}
      {s.across && <path d={way(...s.across)} className="across" />}
      {s.circle && <circle cx={s.circle.at.x} cy={s.circle.at.y} r={s.circle.r} className="fits" />}
      {p.like?.filter((l) => !gone.has(l.id)).map((l) => <path key={l.id} d={d(l)} className="like" />)}
      {!change?.come.length && p.missing?.map((l) => <path key={l.id} d={d(l)} className="wanted" />)}
      {change?.gone.filter((l) => !s.lines?.some((x) => 'id' in x && x.id === l.id)).map((l) => <path key={'-' + l.id} d={d(l)} className="was" />)}
      {change?.come.map((l) => (
        <g key={'+' + l.id}>
          <path d={d(l)} className="fix-edge" />
          <path d={d(l)} className="fix" />
        </g>
      ))}
      {/* over the fix, so both show where a line only grows */}
      {s.lines?.map((l, i) => (
        <path key={i} d={d(l)} className={'id' in l && gone.has(l.id as string) ? 'was' : 'bad'} />
      ))}
      {s.corner && <path d={way(...s.corner)} className="corner" />}
      {s.measure && (
        <>
          <path d={way(...s.measure)} className="measure-edge" />
          <path d={way(...s.measure)} className="measure" />
          {s.measure.map((q, i) => (
            <circle key={i} cx={q.x} cy={q.y} r={3 * px} className="measure-end" />
          ))}
        </>
      )}
      <circle key={p.key} cx={at.x} cy={at.y} r={18 * px} className="here" />
      <g className="note">
        <path d={way({ x: at.x, y: at.y - 18 * px }, { x: pill.x, y: pill.y })} />
        <rect x={pill.x - w / 2} y={pill.y - h} width={w} height={h} rx={h / 2} />
        <text x={pill.x} y={pill.y - h / 2} dy="0.35em" fontSize={12 * px}>
          {s.note}
        </text>
      </g>
    </g>
  )
}
