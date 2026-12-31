import { useEffect, useMemo, useState } from 'react'
import type { LeadLine } from '../model/types'
import { dist } from '../geometry/vec'
import { addParallel, parallelSides, setLine, slopeOf } from '../store/precise'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { Section } from './Section'

/** A straight line's length and angle, to read or type. */
export function LineSize({ line }: { line: LeadLine }) {
  const length = dist(line.p0, line.p1)
  const angle = slopeOf(line)
  const turn = (box: HTMLInputElement) => {
    const a = parseFloat(box.value)
    if (Number.isFinite(a) && Math.abs(a - angle) > 1e-6) setLine(line, length, a)
    else box.value = String(angle)
  }
  return (
    <>
      <div className="row">
        <label>Length</label>
        <InchInput value={length} min={0.05} max={300} onChange={(v) => setLine(line, v, slopeOf(line))} />
      </div>
      <div className="row">
        <label htmlFor="line-angle">Angle</label>
        <span className="inch-input" title="0 is flat, 90 is upright">
          <input id="line-angle" key={angle} defaultValue={angle} onBlur={(e) => turn(e.currentTarget)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          <span className="unit">°</span>
        </span>
      </div>
    </>
  )
}

/** Copies of the selected lines an even distance away. */
export function ParallelSection() {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const [d, setD] = useState(0.5)
  const { set } = useStore.getState()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sides = useMemo(() => parallelSides(selection, d), [project.lines, project.shape, selection, d])
  useEffect(() => () => useStore.getState().set({ ghost: [] }), [])
  if (!sides.length) return null
  return (
    <Section id="parallel" title="Parallel copy" defaultOpen={false}>
      <div className="row">
        <label>Distance</label>
        <InchInput value={d} min={0.05} max={48} onChange={setD} />
      </div>
      <div className="row small">
        {sides.map((s) => (
          <button key={s.label} onMouseEnter={() => set({ ghost: s.lines() })} onMouseLeave={() => set({ ghost: [] })} onFocus={() => set({ ghost: s.lines() })} onBlur={() => set({ ghost: [] })} onClick={() => addParallel(s.lines())}>
            {s.label}
          </button>
        ))}
      </div>
      <p className="hint">Makes a second line the same distance away all along, for borders, stems and ribbons. Point at a button to see it first.</p>
    </Section>
  )
}
