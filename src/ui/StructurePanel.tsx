/** Seams step, for flat panels: how big the panel is, the sections it is built in, and its reinforcing bars. */
import { useEffect, useMemo, useState } from 'react'
import { panelOf } from '../geometry/outline'
import { pointInShape } from '../geometry/polygon'
import { betterCut, cutCost, followLead, NO_BREAKS, sectionGlass, tryBreak, type Section as Part } from '../geometry/sections'
import { barFixed, barInside, estimateWeight, sizeAdvice, WEIGHTS, type Advice, type Edge } from '../geometry/structure'
import { dist } from '../geometry/vec'
import { defaultStructure } from '../model/defaults'
import { fmtArea, fmtIn, formatFraction } from '../model/units'
import { useBars, useCutting, usePieces, useSections, useStructureIssues } from '../store/analysis'
import { useStore } from '../store/store'
import { addBar, addBarAcross, breakAlong, breakStraight, deleteBar, deleteBreak, nameSection, resetStructure, setLimits, startTool, useStructure } from '../store/structure'
import { InchInput } from './InchInput'
import { Section } from './Section'

/** the controls of a tool open below the button; bring them up from behind the footer */
const reveal = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: 'center' })

const lb = (w: number) => (w < 1 ? 'under 1 lb' : `about ${Math.round(w)} lb`)
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const NOTE = { ok: 'hint', note: 'hint', warn: 'warn-text small-text' }

export function StructurePanel() {
  const object = useStore((s) => !!s.project.shape?.object)
  return object ? null : <FlatStructure />
}

function FlatStructure() {
  const project = useStore((s) => s.project)
  const { graph } = usePieces()
  const { sections, cuts, problems } = useSections()
  const bars = useBars()
  const hinges = useStructureIssues().filter((i) => i.kind === 'hinge-line')
  const { tool, bar: selected } = useStructure()
  const { focusOn } = useStore.getState()
  const limits = project.structure ?? defaultStructure()
  const method = project.seams.method
  const lead = useMemo(() => graph.edges.map(([u, v]): Edge => [graph.verts[u], graph.verts[v]]), [graph])

  // tools and selections are for this step only
  useEffect(() => resetStructure, [project.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || document.querySelector('.modal-backdrop')) return
      const st = useStructure.getState()
      if (e.key === 'Escape') {
        if (st.tool) startTool(null)
        else useStructure.setState({ bar: null })
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.bar) deleteBar(st.bar)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const many = sections.length > 1
  const info = useMemo(
    () =>
      sections.map((s) => {
        const w = estimateWeight(s, s.pieces, bars, method)
        const width = s.bbox.maxX - s.bbox.minX
        const height = s.bbox.maxY - s.bbox.minY
        return { s, w, width, height, advice: sizeAdvice({ ...s, width, height, weight: w.total }, bars, limits, sections.length > 1 ? 'section' : 'panel') }
      }),
    [sections, bars, method, limits.maxSide, limits.maxWeight], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const total = info.reduce((t, i) => t + i.w.total, 0)
  const glass = info.reduce((t, i) => t + i.w.glass, 0)
  const flagged = info.some((i) => i.advice.tone === 'warn')
  const breaks = project.breaks ?? NO_BREAKS

  return (
    <>
      <section>
        <h3>Size and weight</h3>
        <p className="stat">
          {fmtIn(project.width)} × {fmtIn(project.height)} · <b>{lb(total)}</b> <span className="num">({glass.toFixed(0)} glass, {(total - glass).toFixed(0)} metal)</span>
        </p>
        {!many && info[0] && info[0].advice.tone !== 'ok' && <p className={NOTE[info[0].advice.tone]}>{info[0].advice.text}</p>}
        {many && flagged && <p className={NOTE.warn}>Some sections are over your limits: see Sections.</p>}
        {hinges.map((h) => (
          <div key={h.id} className="hinge-row">
            <span>
              Can fold along a {fmtIn(dist(...h.line!), 4)} line.{' '}
              <button className="link" onClick={() => focusOn(h.at.x, h.at.y)}>
                Show
              </button>
            </span>
            <button onClick={() => addBar(...h.line!)}>Add a bar along it</button>
          </div>
        ))}
        <p className="hint">A rule of thumb for planning, not an engineering check. For anything large, overhead or in a door, ask someone who installs windows.</p>
      </section>

      <Section id="seams-sections" title="Sections" openWhen={many || breaks.length > 0 || Math.max(project.width, project.height) > limits.maxSide} note={many ? count(sections.length, 'section') : 'built in one piece'}>
        {!many && !breaks.length && <p className="hint">Split a large panel into sections you build one at a time and join when it’s installed.</p>}
        {many && info.map((i) => <SectionCard key={i.s.id} part={i.s} weight={i.w.total} width={i.width} height={i.height} advice={i.advice} />)}
        {breaks.map((b, i) => {
          const bad = problems.find((p) => p.breakId === b.id)
          return (
            <div key={b.id} className={`break-row ${bad ? 'bad-row' : ''}`}>
              <div>
                Break {i + 1} · {b.own ? 'straight' : count(b.lines.length, 'lead line')}
                <button className="link right" onClick={() => deleteBreak(b.id)}>
                  Remove
                </button>
              </div>
              {bad && (
                <p className="bad small-text">
                  {bad.message}{' '}
                  {bad.at && (
                    <button className="link" onClick={() => focusOn(bad.at!.x, bad.at!.y)}>
                      Show
                    </button>
                  )}
                </p>
              )}
            </div>
          )
        })}
        <div className="seg break-tools">
          <button className={tool === 'lines' ? 'active' : ''} onClick={() => startTool(tool === 'lines' ? null : 'lines')} title="Break along lead that is already there">
            Along lead
          </button>
          <button className={tool === 'h' ? 'active' : ''} onClick={() => startTool(tool === 'h' ? null : 'h')} title="A new straight line across the panel">
            Across
          </button>
          <button className={tool === 'v' ? 'active' : ''} onClick={() => startTool(tool === 'v' ? null : 'v')} title="A new straight line down the panel">
            Down
          </button>
        </div>
        {tool && tool !== 'bar' && (
          <div key={tool} ref={reveal}>
            {tool === 'lines' ? <LeadBreak cuts={cuts} /> : <StraightBreak axis={tool} />}
          </div>
        )}
        {many && <p className="hint">Each section has its own edge channel, so glass beside a break stops short by the Border amount above, as it does round the outside.</p>}
      </Section>

      <Section id="seams-bars" title="Reinforcing bars" openWhen={bars.length > 0 || hinges.length > 0 || flagged} note={bars.length ? count(bars.length, 'bar') : 'none'}>
        {bars.map((b, i) => {
          const inside = sections.some((s) => barInside(b, s.outer, s.holes).length)
          return (
            <div key={b.id} className={`break-row ${b.id === selected ? 'sel' : ''}`} onClick={() => useStructure.setState({ bar: b.id, tool: null })}>
              <div>
                Bar {i + 1} · {fmtIn(dist(b.a, b.b))}
                <button
                  className="link right"
                  onClick={(e) => {
                    e.stopPropagation()
                    deleteBar(b.id)
                  }}
                >
                  Delete
                </button>
              </div>
              {!inside ? <p className="bad small-text">This bar is outside the panel.</p> : !barFixed(b, lead) && <p className="warn-text small-text">It needs to meet lead or the edge in two places, or there is nothing to fix it to.</p>}
            </div>
          )
        })}
        <div className="btn-pair">
          <button className={tool === 'bar' ? 'active' : ''} onClick={() => startTool(tool === 'bar' ? null : 'bar')}>
            Draw a bar
          </button>
          <button onClick={() => addBarAcross('h')}>Across</button>
          <button onClick={() => addBarAcross('v')}>Down</button>
        </div>
        <p className="hint">Drag a bar sideways to move it, or select it and drag an end. A bar stops a hinge line folding when it runs along it, or crosses it and is fixed to lead at least 1" out on both sides. Bars print on the pattern as dashed outlines.</p>
      </Section>

      <Section id="seams-limits" title="Size limits" defaultOpen={false} note={`${formatFraction(limits.maxSide)} in, ${Math.round(limits.maxWeight)} lb`}>
        <div className="row">
          <label>Longest side</label>
          <InchInput value={limits.maxSide} min={6} max={240} onChange={(v) => setLimits({ maxSide: v })} />
        </div>
        <div className="row">
          <label>Weight</label>
          <input type="number" min={1} max={1000} value={limits.maxWeight} style={{ width: 80 }} onChange={(e) => +e.target.value >= 1 && setLimits({ maxWeight: Math.min(1000, +e.target.value) })} />
          <span className="num">lb</span>
        </div>
        <p className="hint">A panel or section over either one gets a warning. The starting values are only this app’s cautious guess, not a standard: set what you’re happy to build and lift.</p>
        <p className="hint">
          Weight assumes 1/8" glass ({WEIGHTS.glass} lb a square foot), {method === 'foil' ? `solder on both faces (${WEIGHTS.seam.foil} lb a foot)` : `3/16" lead came (${WEIGHTS.seam.came} lb a foot)`}, an edge channel ({WEIGHTS.edge} lb a foot) and flat steel bars ({WEIGHTS.bar} lb a foot). Yours will differ.
        </p>
      </Section>
    </>
  )
}

function SectionCard({ part, weight, width, height, advice }: { part: Part; weight: number; width: number; height: number; advice: Advice }) {
  const open = useStructure((s) => s.section === part.id)
  const save = (box: HTMLInputElement) => {
    nameSection(part, box.value, (p) => pointInShape(p, part.outer, part.holes))
    if (!box.value.trim()) box.value = part.name
  }
  return (
    <div className={`section-card ${open ? 'sel' : ''}`}>
      <div className="section-head">
        <button className="fold-head" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${part.name}`} onClick={() => useStructure.setState({ section: open ? null : part.id })}>
          <span aria-hidden>{open ? '▾' : '▸'}</span>
        </button>
        <input key={part.name} defaultValue={part.name} aria-label="Section name" onBlur={(e) => save(e.currentTarget)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </div>
      <div className="num">
        {fmtIn(width, 8)} × {fmtIn(height, 8)} · {count(part.pieces.length, 'piece')} · {lb(weight)}
      </div>
      {advice.tone !== 'ok' && <p className={NOTE[advice.tone]}>{advice.text}</p>}
      {open && <SectionDetail part={part} />}
    </div>
  )
}

/** The pieces and glass of one section; laid out only while it is open. */
function SectionDetail({ part }: { part: Part }) {
  const cutting = useCutting()
  const { assigned } = usePieces()
  const library = useStore((s) => s.library)
  const layout = useStore((s) => s.project.layout)
  const { plans, noGlass } = useMemo(() => sectionGlass(part, cutting, assigned, library, layout), [part, cutting, assigned, library, layout])
  const lib = new Map(library.map((g) => [g.id, g]))
  const rows = plans
    .map((p) => {
      const r = p.withExtra ?? p.result
      const sheets = r.sheets.filter((s) => !s.sheet.virtual).length
      const nums = [...r.sheets.flatMap((s) => s.placements.map((x) => x.number)), ...r.unplaced.map((x) => x.number), ...r.oversize.map((x) => x.number)].sort((a, b) => a - b)
      const need = [sheets && count(sheets, 'sheet'), p.extraSheets > 0 && (Number.isFinite(p.extraSheets) ? `buy ${p.extraSheets} more` : 'more than 30 sheets short'), r.oversize.length && `${r.oversize.length} too big`].filter(Boolean).join(', ')
      return { id: p.family, name: lib.get(p.family)?.name ?? 'Unknown glass', color: lib.get(p.family)?.color, need, nums, short: p.extraSheets > 0 || r.oversize.length > 0, area: r.sheets.reduce((t, s) => t + s.usedArea, 0) }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <div className="section-detail">
      {rows.map((r) => (
        <div key={r.id} className="section-glass">
          <div>
            <i style={{ background: r.color }} /> <b>{r.name}</b> <span className={r.short ? 'warn-text' : 'num'}>{r.need}</span>
          </div>
          <div className="num">
            Pieces {r.nums.join(', ')} · {fmtArea(r.area)}
          </div>
        </div>
      ))}
      {noGlass > 0 && <p className="warn-text small-text">{count(noGlass, 'piece')} without glass.</p>}
      <p className="hint">Sheets are for this section cut by itself. Cutting all the sections together in Sheets can use fewer.</p>
      <button className="small-btn" onClick={() => useStore.getState().set({ mode: 'print', selectedPiece: null })}>
        Print by section
      </button>
    </div>
  )
}

/** Choosing lead that is already there. */
function LeadBreak({ cuts }: { cuts: Edge[] }) {
  const picked = useStructure((s) => s.picked)
  const path = useStructure((s) => s.path)
  const project = useStore((s) => s.project)
  const { graph } = usePieces()
  /** the choice that led nowhere */
  const [dead, setDead] = useState<string[] | null>(null)
  const stuck = dead === picked
  const panel = panelOf(project.width, project.height, project.shape)
  const t = useMemo(() => tryBreak(panel, project.lines, project.breaks ?? NO_BREAKS, picked, path), [panel, project.lines, project.breaks, picked, path])
  const works = t.after > t.before
  const follow = () => {
    const way = followLead(panel, project.lines, graph, cuts, picked)
    if (way) useStructure.setState({ picked: way.lines, path: way.edges })
    else setDead(picked)
  }
  if (!picked.length) return <p className="hint">Click a lead line that runs where the sections should part. Start with one near the middle of the break.</p>
  return (
    <>
      <p className={works ? 'ok' : 'warn-text small-text'}>{works ? `${count(picked.length, 'line')}: divides the panel into ${t.after} sections.` : `${count(picked.length, 'line')} so far. The break has to run from edge to edge${cuts.length ? ', or to another break,' : ''} without a gap.`}</p>
      {!works && !stuck && (
        <button className="small-btn" onClick={follow}>
          Follow the lead to the edges
        </button>
      )}
      {stuck && <p className="bad small-text">There’s no way on along the lead from here. Pick the next lines yourself, or use a straight break.</p>}
      <div className="btn-pair">
        <button className="primary" disabled={!works} onClick={() => breakAlong(picked, path)}>
          Break here
        </button>
        <button onClick={() => useStructure.setState({ picked: [], path: null })}>Clear</button>
      </div>
    </>
  )
}

/** Placing a new straight line right across the panel. */
function StraightBreak({ axis }: { axis: 'h' | 'v' }) {
  const at = useStructure((s) => s.at)
  const { pieces } = usePieces()
  const project = useStore((s) => s.project)
  const size = axis === 'h' ? project.height : project.width
  const small = project.checks
  const cost = useMemo(() => cutCost(pieces, axis, at, small), [pieces, axis, at, small])
  const better = useMemo(() => betterCut(pieces, axis, at, size, small), [pieces, axis, at, size, small])
  const gain = useMemo(() => cutCost(pieces, axis, better, small), [pieces, axis, better, small])
  return (
    <>
      <div className="row">
        <label>{axis === 'h' ? 'From the top' : 'From the left'}</label>
        <InchInput value={at} min={0.5} max={size - 0.5} onChange={(v) => useStructure.setState({ at: v })} />
      </div>
      <p className={cost.small ? 'warn-text small-text' : 'hint'}>
        {cost.cut ? `Cuts through ${count(cost.cut, 'piece')}${cost.small ? `, and leaves ${cost.small} of them with a bit too small to cut well` : ''}. Both halves keep their glass.` : 'Follows lead already there, so no pieces are cut.'}
      </p>
      {gain.small < cost.small && (
        <button className="small-btn" onClick={() => useStructure.setState({ at: better })}>
          Move to {fmtIn(better)}: {gain.small ? `only ${gain.small} small` : 'no small bits'}
        </button>
      )}
      <button className="primary small-btn" onClick={() => breakStraight(axis, at)}>
        Break here
      </button>
    </>
  )
}
