import { useMemo, useState } from 'react'
import type { Drawing, PrintSource } from '../print/layout'
import { markStructure, sectionSource } from '../print/sections'
import { useBars, useSections } from '../store/analysis'

const WHOLE = ''
const EACH = 'each'

/** What to print of a panel built in sections: all of it, one section, or every section in turn. */
export function useSectionPrint(whole: PrintSource) {
  const { sections, cuts } = useSections()
  const bars = useBars()
  const [choice, setChoice] = useState(WHOLE)
  const many = sections.length > 1
  const one = many ? sections.find((s) => s.id === choice) : undefined
  const each = many && choice === EACH
  return useMemo(() => {
    const list = one ? [one] : each ? sections : null
    const sources = list?.map((s) => sectionSource(whole, s, bars)) ?? null
    const single = one && sources ? sources[0] : null
    return {
      /** what the pattern and templates are drawn from */
      src: single?.src ?? whole,
      /** adds the bars, and on the whole panel the breaks */
      mark: (d: Drawing) => markStructure(d, single?.bars ?? bars, single ? [] : cuts),
      /** the sections to print one after another, or null for the whole panel */
      sections: sources,
      suffix: one ? ` ${one.name}` : each ? ' sections' : '',
      picker: many ? (
        <>
          <select className="wide-select" aria-label="Which part to print" value={one || each ? choice : WHOLE} onChange={(e) => setChoice(e.target.value)}>
            <option value={WHOLE}>Whole panel</option>
            <option value={EACH}>Every section, one after another</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                Only {s.name}
              </option>
            ))}
          </select>
          {(one || each) && <p className="hint">Each section starts with a build sheet listing its pieces by glass. {each && 'The SVG buttons save the whole panel.'}</p>}
        </>
      ) : null,
    }
  }, [whole, bars, cuts, sections, one, each, many, choice])
}
