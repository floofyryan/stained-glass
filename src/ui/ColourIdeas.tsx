import { useMemo, useState } from 'react'
import { shapeToSvgPath } from '../geometry/polygon'
import { colourIdeas, type ColourIdea } from '../model/colourIdeas'
import { usePieces } from '../store/analysis'
import { assignEach } from '../store/assign'
import { useStore } from '../store/store'
import { Swatch } from './LibraryDialog'
import { Modal } from './Modal'

/** Schemes from the user's own glass, side by side with what is there now. */
export function ColourIdeas({ onClose }: { onClose: () => void }) {
  const { pieces, assigned } = usePieces()
  const library = useStore((s) => s.library)
  const project = useStore((s) => s.project)
  const [turn, setTurn] = useState(0)
  const ideas = useMemo(() => colourIdeas(pieces, assigned, library, turn), [pieces, assigned, library, turn])
  const lib = new Map(library.map((g) => [g.id, g]))
  const picture = (idea: ColourIdea | null) => (
    <svg viewBox={`-0.1 -0.1 ${project.width + 0.2} ${project.height + 0.2}`} aria-hidden>
      {pieces.map((p) => {
        const a = assigned.get(p.id)
        const color = a?.ready?.color ?? lib.get(idea?.glass.get(p.id) ?? a?.glassId ?? '')?.color ?? '#fff'
        return <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fill={color} fillRule="evenodd" stroke="#2c2a28" strokeWidth={Math.max(project.width, project.height) / 130} strokeLinejoin="round" />
      })}
    </svg>
  )
  const use = (idea: ColourIdea) => {
    assignEach(pieces.flatMap((p) => (idea.glass.has(p.id) ? [[p, idea.glass.get(p.id)!] as const] : [])), `Colour idea: ${idea.name}`)
    onClose()
  }
  return (
    <Modal title="Colour ideas" onClose={onClose} wide>
      <p className="hint">Made from the glass in My glass that you have sheets of. Pieces that share a glass now stay alike. Undo brings your own colours back.</p>
      <div className="ideas">
        <figure>
          {picture(null)}
          <figcaption>
            <b>As it is now</b>
          </figcaption>
        </figure>
        {ideas.map((i) => (
          <figure key={i.id}>
            {picture(i)}
            <figcaption>
              <b>{i.name}</b>
              <span className="idea-glass">
                {i.uses.map((g) => (
                  <span key={g.id} title={g.name}>
                    <Swatch glass={g} size={18} />
                  </span>
                ))}
              </span>
              <span className={i.short.length ? 'warn-text' : 'hint'}>{i.short.length ? `Not enough ${i.short.map((g) => g.name).join(', ')}` : 'Enough glass by area'}</span>
              <button onClick={() => use(i)}>Use this</button>
            </figcaption>
          </figure>
        ))}
      </div>
      {!ideas.length && <p className="hint">Add at least two colours to My glass, and divide the panel into pieces, to get some ideas.</p>}
      <div className="form-actions">
        <button className="primary" disabled={!ideas.length} onClick={() => setTurn(turn + 1)}>
          More ideas
        </button>
      </div>
    </Modal>
  )
}
