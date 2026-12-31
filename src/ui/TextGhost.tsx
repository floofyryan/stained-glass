import { lineToSvgPath } from '../geometry/bezier'
import type { TextPlace } from '../geometry/text'
import { useStore } from '../store/store'
import { useView } from './viewContext'

/** Text about to be put down: solid letters for glass, bent lines for copper. */
export function TextGhost({ place, outline, reach, copper, waiting }: { place: TextPlace; outline: string; reach: number; /** width of the wire or tape, or null for glass */ copper: number | null; /** still being typed */ waiting: boolean }) {
  const { px } = useView()
  const around = useStore((s) => s.text.lead.around)
  const { layout, box: b, m } = place
  const at = `matrix(${m.join(' ')})`
  const mid = `M0 ${-reach}V${reach}`
  return (
    <g className={`text-ghost ${waiting ? 'waiting' : ''}`}>
      <clipPath id="text-clip">
        <path d={outline} />
      </clipPath>
      {copper === null ? (
        <g clipPath="url(#text-clip)">
          <g transform={at}>
            {layout.parts.map((p, i) => (
              <path key={i} className="text-fill" d={p.map((l, k) => (k ? lineToSvgPath(l).replace(/^M[^LC]*/, '') : lineToSvgPath(l))).join('') + 'Z'} />
            ))}
            {layout.lines.map((l, i) => (
              <path key={i} className="draft" d={lineToSvgPath(l)} />
            ))}
            <path className="draft" d={around === 'box' ? `M${b.x0} ${b.y0}H${b.x1}V${b.y1}H${b.x0}Z` : `M${-reach} ${b.y0}H${reach}M${-reach} ${b.y1}H${reach}`} />
          </g>
        </g>
      ) : (
        <g transform={at}>
          <g className="copper-ghost" style={{ strokeWidth: Math.max(copper, 2.5 * px) }}>
            {layout.lines.map((l, i) => (
              <path key={i} className="draft" d={lineToSvgPath(l)} />
            ))}
          </g>
        </g>
      )}
      {!waiting && place.centred.x && (
        <g clipPath="url(#text-clip)">
          <path className="centre-line" d={mid} transform={at} />
        </g>
      )}
    </g>
  )
}
