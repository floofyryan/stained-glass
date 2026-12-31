/** The text tool's settings, for glass letters in Draw and wire or tape letters in Accessories. */
import { useEffect, useRef } from 'react'
import { TEXT_SIZES } from '../geometry/text'
import type { Project, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { settleText } from '../store/features'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { NumInput } from './NumInput'

/** Put the typing cursor in the text box. */
export const focusText = () => {
  window.dispatchEvent(new Event('gs-text'))
}

/** The face text goes on until another is pointed at: the one picked, or else the first that isn't underneath. */
const textFace = (p: Project, face: number | null) => {
  const fs = p.shape?.object?.faces
  return fs && ((face !== null && fs[face]) || fs.find((f) => !/^(bottom|base)/i.test(f.name)) || fs[0])
}

/** The middle of the panel, or of that face on a 3D object. */
export function textMiddle(p: Project, face: number | null): Pt {
  const f = textFace(p, face)
  if (!f) return { x: p.width / 2, y: p.height / 2 }
  const { net } = f
  return { x: net.reduce((a, q) => a + q.x, 0) / net.length, y: net.reduce((a, q) => a + q.y, 0) / net.length }
}

const list = (cs: string[]) => cs.map((c) => `“${c}”`).join(', ')

export function TextOptions() {
  const copper = useStore((s) => s.mode === 'accessories')
  const text = useStore((s) => s.text)
  const project = useStore((s) => s.project)
  const pickedFace = useStore((s) => s.pickedFace)
  const library = useStore((s) => s.library)
  const symmetry = useStore((s) => s.symmetry.mode !== 'off')
  const { set, textAt, addText } = useStore.getState()
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const on = () => box.current?.focus()
    // straight to typing, unless that would bring up a phone's keyboard over the drawing
    if (!useStore.getState().text.value && window.matchMedia?.('(pointer: fine)').matches) on()
    window.addEventListener('gs-text', on)
    return () => window.removeEventListener('gs-text', on)
  }, [])

  const edit = (patch: Partial<typeof text>) => set({ text: { ...text, placed: false, ...patch } })
  const lead = (patch: Partial<typeof text.lead>) => edit({ lead: { ...text.lead, ...patch } })
  const wire = (patch: Partial<typeof text.copper>) => edit({ copper: { ...text.copper, ...patch } })
  const middle = textMiddle(project, pickedFace)
  const on = textFace(project, pickedFace)
  const place = settleText(project, textAt(middle))
  const height = copper ? text.copper.height : text.lead.height
  const size = TEXT_SIZES[copper ? 'copper' : 'lead']
  const made = place?.layout.height ?? height
  const missing = place?.layout.missing ?? []
  const put = () => {
    const err = addText(middle)
    if (err) window.dispatchEvent(new CustomEvent('gs-toast', { detail: err }))
  }
  return (
    <section className="text-options">
      <h3>Text</h3>
      <input
        ref={box}
        type="text"
        className="text-words"
        value={text.value}
        maxLength={60}
        placeholder="A name, a date, a number…"
        aria-label="Words to add"
        onChange={(e) => edit({ value: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      {missing.length > 0 && <p className="warn-text">There’s no letter for {list(missing)}, so it is left out.</p>}
      {copper ? (
        <div className="seg" role="group" aria-label="Lettering">
          <button className={text.copper.style === 'script' ? 'active' : ''} aria-pressed={text.copper.style === 'script'} onClick={() => wire({ style: 'script' })}>
            Joined-up
          </button>
          <button className={text.copper.style === 'plain' ? 'active' : ''} aria-pressed={text.copper.style === 'plain'} onClick={() => wire({ style: 'plain' })}>
            Plain
          </button>
        </div>
      ) : (
        <div className="seg" role="group" aria-label="Around the letters">
          <button className={text.lead.around === 'box' ? 'active' : ''} aria-pressed={text.lead.around === 'box'} title="A box round the text, joined to the design at each corner" onClick={() => lead({ around: 'box' })}>
            In a box
          </button>
          <button className={text.lead.around === 'strip' ? 'active' : ''} aria-pressed={text.lead.around === 'strip'} title="Two lines that run on to the nearest lead or the edge" onClick={() => lead({ around: 'strip' })}>
            In a strip
          </button>
        </div>
      )}
      <div className="row">
        <label>Height</label>
        <InchInput value={height} min={size.min} max={size.max} onChange={(h) => (copper ? wire({ height: h }) : lead({ height: h }))} />
      </div>
      <div className="row">
        <label>Turn</label>
        <NumInput value={text.turn} min={-180} max={180} step={15} onChange={(turn) => edit({ turn })} />
        <span>°</span>
      </div>
      {!copper &&
        ([['glassId', 'Letter glass'], ['behindId', 'Glass behind']] as const).map(([k, label]) => (
          <div className="row" key={k}>
            <label htmlFor={`text-${k}`}>{label}</label>
            <select id={`text-${k}`} value={library.some((g) => g.id === text.lead[k]) ? text.lead[k] : ''} onChange={(e) => lead({ [k]: e.target.value })}>
              <option value="">Choose later</option>
              {library.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        ))}
      {place?.shrunk && <p className="hint">Made {fmtIn(made)} tall to fit.</p>}
      {!copper && made < TEXT_SIZES.lead.easy - 1e-6 && <p className="warn-text">Letters under {TEXT_SIZES.lead.easy}" have small pieces and tight curves that are hard to cut.{place?.shrunk ? ' Fewer letters would fit bigger.' : ''}</p>}
      <button className="primary" disabled={!place} onClick={put}>
        {on ? `Put it on “${on.name}”` : 'Put it in the middle'}
      </button>
      {symmetry && <p className="hint">Symmetry leaves text alone, as a mirrored copy would read backwards.</p>}
      <p className="hint">
        Or click where you want it. {copper ? 'It is made of the wire or tape chosen above.' : 'Capitals and numbers, each made of pieces you can cut. “&” is drawn as “+”.'} To change the words or move them later, click the step in the timeline.
      </p>
    </section>
  )
}
