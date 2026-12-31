import { useState } from 'react'
import { boxOf } from '../geometry/arrange'
import { strokePath } from '../geometry/paint'
import { lineToSvgPath } from '../geometry/bezier'
import { BOUGHT_KINDS } from '../model/bought'
import { STARTERS } from '../model/starters'
import type { LeadLine, PaintStroke } from '../model/types'
import { formatFraction } from '../model/units'
import { placeBought, placeStarter } from '../store/place'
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
    <Section id="starters" title="Or click one to add it">
      <div className="my-shapes">
        {STARTERS.map((s) => (
          <div key={s.id}>
            <button title={`Place ${s.name.toLowerCase()}`} onClick={() => placeStarter(s)}>
              <ShapeThumb lines={s.lines} />
              <span>{s.name}</span>
            </button>
          </div>
        ))}
      </div>
      <p className="hint">Click one to place it, then drag, turn or resize it. The background round it needs a line or two out to the edge: Check suggests where.</p>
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
