import { useMemo } from 'react'
import { closeGaps, fixLooseEnd, sticksOut, symmetricPoints, trimAll } from '../geometry/fixes'
import type { HangingLine } from '../geometry/hanging'
import { panelOf, type Panel } from '../geometry/outline'
import type { Symmetry } from '../geometry/shapes'
import { repeatCopies } from '../geometry/object3d'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'

/** Gaps, hanging lines and lines that break the symmetry, each with one-click fixes that respect symmetry. */
export function OpenLead() {
  const project = useStore((s) => s.project)
  const symmetry = useStore((s) => s.symmetry)
  const { gaps, looseEnds, hanging } = usePieces()
  const { update, focusOn } = useStore.getState()
  const panel = panelOf(project.width, project.height, project.shape)
  const symOn = symmetry.mode !== 'off'
  const sym = symOn ? symmetry : null
  const copies = (p: { x: number; y: number }) => (symOn ? symmetricPoints(p, symmetry, panel).length : 1)

  // lines whose symmetric copies are missing
  const missing = useMemo(
    () => (symOn && project.lines.length <= 600 ? repeatCopies(project.lines, symmetry, panel, project.lines, newLineId) : []),
    [symOn, symmetry, project.lines, project.width, project.height, panel],
  )

  const closeOne = (i: number) => update((p) => ({ ...p, lines: closeGaps(p.lines, gaps, gaps[i].at, sym, panel) }), { label: 'Closed a gap', kind: 'fix' })
  const closeAll = () => update((p) => ({ ...p, lines: gaps.reduce((ls, g) => closeGaps(ls, [g], g.at, null, panel), p.lines) }), { label: 'Closed all gaps', kind: 'fix' })
  const extendAll = () => update((p) => ({ ...p, lines: looseEnds.reduce((ls, at) => fixLooseEnd(ls, looseEnds, at, 'extend', null, panel, newLineId), p.lines) }), { label: 'Extended all hanging lines', kind: 'fix' })
  const removeAll = () => update((p) => ({ ...p, lines: trimAll(p.lines, panel, newLineId) }), { label: 'Trimmed all hanging lines', kind: 'fix' })
  // copies cut off by the panel edge have copies of their own, so repeat until nothing new appears
  const addMissing = () =>
    update((p) => {
      let lines = [...p.lines, ...missing]
      for (let round = 0; round < 4; round++) {
        const more = repeatCopies(lines, symmetry, panel, lines, newLineId)
        if (!more.length) break
        lines = [...lines, ...more]
      }
      return { ...p, lines }
    }, { label: 'Added missing symmetric copies', kind: 'fix' })

  if (!project.lines.length) return null
  const clean = gaps.length === 0 && hanging.length === 0
  return (
    <>
      {gaps.length > 0 && (
        <div className="issue-group">
          <div className="issue-head bad">
            {gaps.length} gap{gaps.length > 1 ? 's' : ''}
            <button className="link" onClick={closeAll}>
              Close all
            </button>
          </div>
          {gaps.map((g, i) => (
            <div className="issue" key={i}>
              <button className="link" onClick={() => focusOn(g.at.x, g.at.y)}>
                Gap of {fmtIn(g.distance, 32)}
              </button>
              <button className="link" onClick={() => closeOne(i)} title={copies(g.at) > 1 ? `Also closes the matching gap at the other ${copies(g.at) - 1} symmetric positions` : undefined}>
                Close{copies(g.at) > 1 ? ` ×${copies(g.at)}` : ''}
              </button>
            </div>
          ))}
        </div>
      )}
      {hanging.length > 0 && (
        <div className="issue-group">
          <div className="issue-head warn">
            {hanging.length} hanging line{hanging.length > 1 ? 's' : ''}
            {hanging.length > 1 && (
              <span className="head-actions">
                <button className="link" onClick={extendAll} title="Carry every hanging line on to the next line or the edge">
                  Extend all
                </button>
                <button className="link" onClick={removeAll} title="Cut every hanging line back to where it last joins, and remove those that join nothing">
                  Trim all
                </button>
              </span>
            )}
          </div>
          <p className="hint">Every line needs to join another line or the edge at both ends.</p>
          {hanging.slice(0, 30).map((h) => (
            <HangingRow key={h.line.id} h={h} panel={panel} sym={sym} copies={copies(h.line[h.ends[0]])} />
          ))}
          {hanging.length > 30 && <p className="hint">And {hanging.length - 30} more.</p>}
        </div>
      )}
      {missing.length > 0 && (
        <div className="issue-group">
          <div className="issue-head warn">
            Symmetry broken in {missing.length} place{missing.length > 1 ? 's' : ''}
            <button className="link" onClick={addMissing}>
              Add missing copies
            </button>
          </div>
          <p className="hint">Some lines have no matching copy at the other symmetric positions, usually lines drawn while symmetry was off or fixed in one place only.</p>
        </div>
      )}
      {symOn && (gaps.length > 0 || hanging.length > 0) && <p className="hint">Symmetry is on, so each fix is repeated at every matching position (×n).</p>}
      {clean && missing.length === 0 && <p className="ok">Every line joins up at both ends. No gaps.</p>}
    </>
  )
}

/** One hanging line: what is wrong with it, and how to put it right. Click it to find it. */
function HangingRow({ h, panel, sym, copies }: { h: HangingLine; panel: Panel; sym: Symmetry | null; copies: number }) {
  const lines = useStore((s) => s.project.lines)
  const { looseEnds } = usePieces()
  const picked = useStore((s) => s.selection.includes(h.line.id))
  const { update, focusOn, set } = useStore.getState()
  const out = useMemo(() => h.ends.map((e) => sticksOut(h.line, e, lines, panel)), [h, lines, panel])
  // a line that crosses nothing has no part worth keeping
  const whole = out.includes(null)
  const text = whole ? (h.ends.length > 1 ? 'Neither end is joined' : 'One end isn’t joined') : h.ends.length > 1 ? 'Both ends stick out' : `One end sticks out ${fmtIn(out[0]!)}`
  const x = copies > 1 ? ` ×${copies}` : ''
  const fix = (how: 'extend' | 'trim') =>
    update((p) => ({ ...p, lines: h.ends.reduce((ls, e) => fixLooseEnd(ls, looseEnds, h.line[e], how, sym, panel, newLineId), p.lines) }), {
      label: how === 'extend' ? 'Extended a hanging line' : whole ? 'Removed a hanging line' : 'Trimmed a hanging line',
      kind: 'fix',
    })
  const show = () => {
    const at = h.line[h.ends[0]]
    set({ selection: [h.line.id] })
    focusOn(at.x, at.y)
  }
  return (
    <div className={`issue ${picked ? 'picked' : ''}`}>
      <button className="link" onClick={show} title="Show this line on the drawing">
        {text}
      </button>
      <span className="head-actions">
        <button className="link" onClick={() => fix('extend')} title="Carry the line on, straight ahead, to the next line or the edge">
          Extend{x}
        </button>
        <button className="link" onClick={() => fix('trim')} title={whole ? 'Take this line out' : 'Cut the line back to where it last joins'}>
          {whole ? 'Remove' : 'Trim'}
          {x}
        </button>
      </span>
    </div>
  )
}
