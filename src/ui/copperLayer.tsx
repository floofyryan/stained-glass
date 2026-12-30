import { lineToSvgPath } from '../geometry/bezier'
import { tapeFirst } from '../geometry/copper'
import type { CopperLine } from '../model/types'
import { useView } from './viewContext'

/** Copper at its real size on the glass, never too thin to see. A dark edge keeps it clear of amber glass. */
export function CopperLines({ copper, faint, lit }: { copper: CopperLine[]; /** just a reminder that it's there */ faint?: boolean; /** light from behind: copper lets none through */ lit?: boolean }) {
  const { px } = useView()
  if (!copper.length) return null
  const all = tapeFirst(copper).map((c) => ({ ...c, d: lineToSvgPath(c), w: Math.max(c.width, 2.5 * px) }))
  const layer = (cs: typeof all) => (
    <>
      {cs.map((c) => (
        <path key={'e' + c.id} d={c.d} className="copper-rim" strokeWidth={c.w + 1.6 * px} />
      ))}
      {cs.map((c) => (
        <path key={c.id} d={c.d} className={`copper-${c.kind}`} strokeWidth={c.w} />
      ))}
    </>
  )
  const wire = all.filter((c) => c.kind === 'wire')
  return (
    <g className={`copper ${faint ? 'faint' : ''} ${lit ? 'lit' : ''}`} style={{ pointerEvents: 'none' }}>
      {layer(all.filter((c) => c.kind === 'tape'))}
      {layer(wire)}
      {wire.map((c) => (
        <path key={'s' + c.id} d={c.d} className="copper-shine" strokeWidth={c.w * 0.3} />
      ))}
    </g>
  )
}
