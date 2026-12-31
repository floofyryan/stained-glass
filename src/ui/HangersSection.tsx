import type { PanelHangers } from '../model/types'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { NumInput } from './NumInput'
import { Section } from './Section'

/** Rings or chain to hang a flat panel by, spaced along its top edge. (A 3D object's are put on in Model.) */
export function HangersSection() {
  const project = useStore((s) => s.project)
  if (project.shape?.object) return null
  const h = project.hangers
  const put = (hangers: PanelHangers | undefined) => useStore.getState().update((p) => {
    const { hangers: _, ...rest } = p
    return hangers ? { ...rest, hangers } : rest
  }, { label: !hangers ? 'Removed the hangers' : `${hangers.count} hanging ${hangers.kind === 'ring' ? 'ring' : 'chain'}${hangers.count > 1 ? 's' : ''}`, kind: 'fitting' })
  const start: PanelHangers = h ?? { kind: 'ring', count: 2, inset: Math.min(1, project.width / 4), size: 0.5 }
  return (
    <Section id="hangers" title="Hang it by the top" defaultOpen={false} note={h ? `${h.count} ${h.kind === 'ring' ? (h.count > 1 ? 'rings' : 'ring') : h.count > 1 ? 'chains' : 'chain'}` : 'none'}>
      <div className="seg">
        {([[undefined, 'None'], ['ring', 'Rings'], ['chain', 'Chain']] as const).map(([k, label]) => (
          <button key={label} className={h?.kind === k ? 'active' : ''} onClick={() => put(k && { ...start, kind: k })}>
            {label}
          </button>
        ))}
      </div>
      {h && (
        <>
          <div className="row">
            <label>How many</label>
            <NumInput value={h.count} min={1} max={6} whole onChange={(count) => put({ ...h, count })} />
          </div>
          {h.count > 1 && (
            <div className="row">
              <label>In from the sides</label>
              <InchInput value={h.inset} min={0} max={project.width / 2} onChange={(inset) => put({ ...h, inset })} />
            </div>
          )}
          <div className="row">
            <label>Ring size</label>
            <InchInput value={h.size} min={0.1} max={4} onChange={(size) => put({ ...h, size })} />
          </div>
          <p className="hint">Evenly spaced along the top, and marked on the printed pattern. Solder them where a lead line or the border seam meets the top, not to a plain edge.</p>
        </>
      )}
    </Section>
  )
}
