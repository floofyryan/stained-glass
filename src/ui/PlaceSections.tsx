import { useState } from 'react'
import { boxOf } from '../geometry/arrange'
import { strokePath } from '../geometry/paint'
import { lineToSvgPath } from '../geometry/bezier'
import { BOUGHT_KINDS } from '../model/bought'
import { letterText, letteringWidth } from '../model/letters'
import { STARTERS } from '../model/starters'
import type { LeadLine, PaintStroke } from '../model/types'
import { fmtIn, formatFraction } from '../model/units'
import { placeBought, placeLetters, placeStarter } from '../store/place'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { Section } from './Section'

export function ShapeThumb({ lines, paint }: { lines: LeadLine[]; paint?: Omit<PaintStroke, 'id'>[] }) {
  const b = boxOf(lines)
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 0.1) * 1.15
  const [x, y] = [(b.minX + b.maxX - size) / 2, (b.minY + b.maxY - size) / 2]
  return (
    <svg viewBox={`${x} ${y} ${size} ${size}`} width="56" height="56" fill="none" stroke="currentColor" strokeWidth={size / 34} strokeLinecap="round" aria-hidden>
      <path d={lines.map(lineToSvgPath).join('')} />
      {paint?.map((s, i) => <path key={i} d={strokePath(s)} strokeWidth={s.width} opacity={0.5} />)}
    </svg>
  )
}

export function StarterShapes() {
  return (
    <Section id="starters" title="Ready-drawn shapes">
      <div className="my-shapes">
        {STARTERS.map((s) => (
          <div key={s.id}>
            <button title={`Place ${s.name.toLowerCase()}`} onClick={() => placeStarter(s)}>
              <ShapeThumb lines={s.lines} paint={s.paint} />
              <span>{s.name}</span>
            </button>
          </div>
        ))}
      </div>
      <p className="hint">Click one to place it, then drag, turn or resize it. The background round it needs a line or two out to the edge: Check suggests where.</p>
    </Section>
  )
}

export function LettersSection() {
  const width = useStore((s) => s.project.width)
  const library = useStore((s) => s.library)
  const [text, setText] = useState('')
  const [size, setSize] = useState<number | null>(null)
  const [on, setOn] = useState('')
  const [off, setOff] = useState('')
  const [band, setBand] = useState(true)
  const t = letterText(text)
  const per = letteringWidth(text)
  const most = per ? Math.floor(((width * 0.98) / per) * 8) / 8 : 3
  // unless told otherwise, as big as looks right
  const height = size ?? Math.max(0.5, Math.min(most, 4, Math.floor(((width * 0.85) / Math.max(per, 0.1)) * 8) / 8))
  const wide = per * height
  // the strokes are a fifth of the height
  const thin = height / 5 < 3 / 8
  const glass = library.filter((g) => !g.isScrap && !g.parentId)
  const pick = (label: string, value: string, set: (v: string) => void) => (
    <div className="row">
      <label htmlFor={`letters-${label}`}>{label}</label>
      <select id={`letters-${label}`} value={value} onChange={(e) => set(e.target.value)} className="grow">
        <option value="">Choose later</option>
        {glass.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    </div>
  )
  return (
    <Section id="letters" title="Letters & numbers" defaultOpen={false}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (per && wide <= width) placeLetters({ text, height, on: on || undefined, off: off || undefined, band })
        }}
      >
        <input className="wide-input" value={text} maxLength={30} placeholder="A name, date or house number" aria-label="Letters to place" onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <label>Height</label>
          <InchInput value={height} min={0.5} max={48} onChange={setSize} />
          {size !== null && (
            <button type="button" className="link" onClick={() => setSize(null)}>
              Fit
            </button>
          )}
        </div>
        {pick('Letters', on, setOn)}
        {pick('Behind', off, setOff)}
        <label className="check">
          <input type="checkbox" checked={band} onChange={(e) => setBand(e.target.checked)} /> Carry the lines out to the edges
        </label>
        <button className="primary" disabled={!per || wide > width}>
          Place{t.text ? ` “${t.text}”` : ''}
        </button>
      </form>
      {t.missing.length > 0 && <p className="hint warn-text">There is no letter for {t.missing.join(' ')}, so it is left out.</p>}
      {per > 0 && wide > width ? (
        <p className="hint warn-text">
          {fmtIn(wide)} wide, which is wider than the panel. {fmtIn(most)} high would fit.
        </p>
      ) : (
        per > 0 && (
          <p className={`hint ${thin ? 'warn-text' : ''}`}>
            {fmtIn(wide)} wide.{thin && ' The strokes come out under 3/8", which is fiddly to cut. Try fewer letters or a wider panel.'}
          </p>
        )
      )}
      <p className="hint">Block capitals. Every letter, and the middle of an A or O, is made of pieces with no inside corners.</p>
    </Section>
  )
}

export function BoughtSection() {
  const [k, setK] = useState(0)
  const kind = BOUGHT_KINDS[k]
  const [size, setSize] = useState<[number, number]>(kind.sizes[2])
  const [color, setColor] = useState(kind.color)
  const round = kind.shape === 'round'
  const choose = (i: number) => {
    setK(i)
    setSize(BOUGHT_KINDS[i].sizes[Math.min(2, BOUGHT_KINDS[i].sizes.length - 1)])
    setColor(BOUGHT_KINDS[i].color)
  }
  return (
    <Section id="bought" title="Bevels, jewels & nuggets" defaultOpen={false}>
      <select className="wide-select" aria-label="Kind of bought glass" value={k} onChange={(e) => choose(+e.target.value)}>
        {BOUGHT_KINDS.map((b, i) => (
          <option key={b.label} value={i}>
            {b.label}
          </option>
        ))}
      </select>
      <div className="size-chips">
        {kind.sizes.map(([w, h]) => (
          <button key={`${w} ${h}`} className={size[0] === w && size[1] === h ? 'active' : ''} onClick={() => setSize([w, h])}>
            {round ? `${formatFraction(w)}"` : `${formatFraction(w)} × ${formatFraction(h)}`}
          </button>
        ))}
      </div>
      <div className="row">
        <label>{round ? 'Across' : 'Width'}</label>
        <InchInput value={size[0]} min={0.25} max={24} onChange={(v) => setSize(round ? [v, v] : [v, size[1]])} />
      </div>
      {!round && (
        <div className="row">
          <label>Height</label>
          <InchInput value={size[1]} min={0.25} max={24} onChange={(v) => setSize([size[0], v])} />
        </div>
      )}
      <div className="row">
        <label htmlFor="bought-color">Colour</label>
        <input id="bought-color" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </div>
      <button className="primary" onClick={() => placeBought({ ...kind, width: size[0], height: size[1], color })}>
        Place
      </button>
      <p className="hint">The lead is drawn to fit the glass exactly, so measure yours: sizes vary a little. Bought pieces get no template and use none of your sheets, and the shopping list counts them.</p>
    </Section>
  )
}
