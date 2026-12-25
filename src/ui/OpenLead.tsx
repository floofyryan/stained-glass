import { useMemo } from 'react'
import { closeGaps, fixLooseEnd, symmetricPoints } from '../geometry/fixes'
import { panelOf } from '../geometry/outline'
import { repeatCopies } from '../geometry/object3d'
import { fmtIn } from '../model/units'
import { usePieces } from '../store/analysis'
import { newLineId, useStore } from '../store/store'

/** Gaps, loose ends and lines that break the symmetry, each with one-click fixes that respect symmetry. */
export function OpenLead() {
  const project = useStore((s) => s.project)
  const symmetry = useStore((s) => s.symmetry)
  const { gaps, looseEnds, dangling } = usePieces()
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
  const loose = (at: { x: number; y: number }, how: 'extend' | 'trim') => update((p) => ({ ...p, lines: fixLooseEnd(p.lines, looseEnds, at, how, sym, panel, newLineId) }), { label: how === 'extend' ? 'Extended a loose end' : 'Trimmed a loose end', kind: 'fix' })
  const looseAll = (how: 'extend' | 'trim') =>
    update((p) => ({ ...p, lines: looseEnds.reduce((ls, at) => fixLooseEnd(ls, looseEnds, at, how, null, panel, newLineId), p.lines) }), { label: how === 'extend' ? 'Extended all loose ends' : 'Trimmed all loose ends', kind: 'fix' })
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
  const clean = gaps.length === 0 && looseEnds.length === 0 && dangling.length === 0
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
      {looseEnds.length > 0 && (
        <div className="issue-group">
          <div className="issue-head warn">
            {looseEnds.length} loose end{looseEnds.length > 1 ? 's' : ''}
            <span className="head-actions">
              <button className="link" onClick={() => looseAll('extend')} title="Carry every loose end on to the next line or the panel edge">
                Extend all
              </button>
              <button className="link" onClick={() => looseAll('trim')} title="Cut every loose end back to where it last meets lead">
                Trim all
              </button>
            </span>
          </div>
          {looseEnds.slice(0, 30).map((p, i) => {
            const n = copies(p)
            const x = n > 1 ? ` ×${n}` : ''
            return (
              <div className="issue" key={i}>
                <button className="link" onClick={() => focusOn(p.x, p.y)}>
                  Loose end at {fmtIn(p.x)}, {fmtIn(p.y)}
                </button>
                <span className="head-actions">
                  <button className="link" onClick={() => loose(p, 'extend')} title="Carry the line on, straight ahead, to the next line or the panel edge">
                    Extend{x}
                  </button>
                  <button className="link" onClick={() => loose(p, 'trim')} title="Cut the line back to where it last meets lead (or remove it if it meets nothing)">
                    Trim{x}
                  </button>
                </span>
              </div>
            )
          })}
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
      {symOn && (gaps.length > 0 || looseEnds.length > 0) && <p className="hint">Symmetry is on, so each fix is repeated at every matching position (×n).</p>}
      {clean && missing.length === 0 && <p className="ok">All lines are closed. No gaps.</p>}
    </>
  )
}
