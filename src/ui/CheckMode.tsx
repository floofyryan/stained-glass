import { LeftAsIs, OpenLead } from './OpenLead'
import { Section } from './Section'
import { useQuickStatus } from './workflow'
import { ISSUE_LABEL, type IssueKind } from '../geometry/checks'
import type { Problem } from '../geometry/problems'
import { shapeToSvgPath } from '../geometry/polygon'
import { usePieces } from '../store/analysis'
import { checksOf } from '../model/workshop'
import type { CheckSettings } from '../model/types'
import { showProblem, useProblems, useShown } from '../store/problems'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { LeadLines } from './glassLayers'
import { InchInput } from './InchInput'
import { NumInput } from './NumInput'
import { IssueMarks, PieceNumbers } from './layers'
import { useView } from './viewContext'
import { NextStep } from './NextStep'

function CheckOverlay() {
  const { pieces } = usePieces()
  const { px } = useView()
  const { all, declined } = useProblems()
  const { problem } = useShown()
  // warnings you've accepted as they are no longer colour the piece; what can't be cut still does
  const quiet = new Set(declined.filter((p) => p.severity !== 'error'))
  const cut = all.filter((p) => p.group === 'cut' && !quiet.has(p))
  const worst = new Map<string, Problem['severity']>()
  for (const p of cut) if (p.pieceId && worst.get(p.pieceId) !== 'error') worst.set(p.pieceId, p.severity)
  const selPiece = useStore((s) => s.selectedPiece)
  return (
    <g>
      {pieces.map((p) => (
        <path
          key={p.id}
          d={shapeToSvgPath(p.outer, p.holes)}
          fillRule="evenodd"
          className={`check-fill ${worst.get(p.id) ?? 'ok'} ${p.id === selPiece ? 'sel' : ''}`}
        />
      ))}
      <LeadLines />
      <IssueMarks />
      <PieceNumbers pieces={pieces} />
      {cut
        .filter((p) => p !== problem)
        .map((p) => (
          <g key={p.key} transform={`translate(${p.at.x} ${p.at.y})`} className={`issue-mark ${p.severity}`}>
            <circle r={6 * px} />
          </g>
        ))}
    </g>
  )
}

export function CheckMode() {
  const quick = useQuickStatus()
  const drawn = useStore((s) => s.project.lines.length > 0)
  const { pieces } = usePieces()
  const { all, left } = useProblems()
  const { problem } = useShown()
  const workshop = useStore((s) => s.workshop)
  const own = useStore((s) => !!s.project.checks)
  const checks = checksOf({ checks: useStore((s) => s.project.checks) }, workshop)
  const selPiece = useStore((s) => s.selectedPiece)
  const { update, set } = useStore.getState()
  // a limit changed here is for this project alone
  const setChecks = (patch: Partial<CheckSettings>, history = true) => update((p) => ({ ...p, checks: { ...checks, ...patch, own: true } }), history)

  const cut = all.filter((p) => p.group === 'cut')
  const open = left.filter((p) => p.group === 'cut')
  const shown = selPiece ? open.filter((p) => p.pieceId === selPiece) : open
  const byKind = new Map<IssueKind, { n: number; first: Problem }>()
  for (const p of open) byKind.set(p.kind as IssueKind, { n: (byKind.get(p.kind as IssueKind)?.n ?? 0) + 1, first: byKind.get(p.kind as IssueKind)?.first ?? p })
  const errors = cut.filter((p) => p.severity === 'error').length
  const flagged = new Set([...open, ...cut.filter((p) => p.severity === 'error')].filter((p) => p.pieceId).map((p) => p.pieceId)).size
  const structural = open.filter((p) => !p.pieceId).length

  return (
    <>
      <Canvas
        onPieceClick={(pid) => {
          set({ selectedPiece: pid })
          const first = open.find((p) => p.pieceId === pid)
          if (first) showProblem(first, left)
          else set({ review: null })
          set({ selectedPiece: pid })
        }}
      >
        <CheckOverlay />
      </Canvas>
      <div className="side-panel">
        {drawn && (
          <section>
            <h3>Lines</h3>
            {quick.open > 0 ? <OpenLead /> : <p className="ok">Every line joins another line or the edge at both ends.</p>}
          </section>
        )}
        <section>
          <h3>Cuttability</h3>
          {cut.length === 0 ? (
            <p className="ok">All {pieces.length} pieces look cuttable with your glass.</p>
          ) : (
            <>
              {(flagged > 0 || structural > 0) && (
                <p className="stat">
                  <b>{flagged}</b> of {pieces.length} pieces need attention
                  {structural > 0 && <> · {structural} structural</>}
                  {errors > 0 && (
                    <>
                      {' '}
                      · <span className="bad">{errors} must fix</span>
                    </>
                  )}
                </p>
              )}
              <div className="kind-chips">
                {[...byKind.entries()].map(([k, { n, first }]) => (
                  <button key={k} className={`chip ${k === 'too-big' || k === 'over-limit' || k === 'island' ? 'error' : k.startsWith('hinge') || k === 'panel-big' ? 'structure' : 'warning'}`} onClick={() => showProblem(first, left)} title="Show the first of these">
                    {ISSUE_LABEL[k]} · {n}
                  </button>
                ))}
              </div>
              {open.length > 0 && (
                <button className="small-btn" onClick={() => showProblem(open[0], left, { yes: 0, no: 0 })} title="See each one on the drawing, and accept or decline its fix">
                  {open.length === 1 ? 'Show me' : `Go through all ${open.length}, one at a time`}
                </button>
              )}
              <LeftAsIs of={['cut']} />
            </>
          )}
        </section>
        {(open.length > 0 || selPiece) && <section className="issue-list">
          <h3>
            {selPiece ? `Piece ${pieces.find((p) => p.id === selPiece)?.number ?? ''}` : 'All issues'}
            {selPiece && (
              <button className="link right" onClick={() => set({ selectedPiece: null })}>
                Show all
              </button>
            )}
          </h3>
          {shown.length === 0 && <p className="hint">{selPiece ? 'No problems with this piece.' : 'Nothing to fix.'}</p>}
          {shown.map((p) => (
            <button key={p.key} className={`issue-card ${p.severity} ${p.key === problem?.key ? 'sel' : ''}`} onClick={() => showProblem(p, left)} title="Show this one on the drawing">
              <span className="issue-title">
                <span className="pnum">{p.pieceId ? p.where.replace('Piece ', '') : 'Panel'}</span>
                {p.title}
              </span>
              <span className="issue-msg">{p.text}</span>
            </button>
          ))}
        </section>}
        <Section id="check-limits" title="Limits" defaultOpen={false} note={own ? 'this project’s own' : 'from your workshop'}>
          <p className="hint">
            {own ? 'This project has limits of its own.' : 'These are your workshop’s limits. Changing one here changes it for this project only.'}{' '}
            {own && (
              <>
                <button className="link" onClick={() => update((p) => ({ ...p, checks: undefined }), { label: 'Workshop limits', kind: 'settings' })}>
                  Go back to my workshop’s
                </button>{' '}
                ·{' '}
              </>
            )}
            <button className="link" onClick={() => set({ settingsAt: 'sizes' })}>
              Settings
            </button>
          </p>
          <div className="row">
            <label>Min area</label>
            <NumInput value={checks.minArea} min={0} max={100} step={0.05} onChange={(minArea) => setChecks({ minArea })} style={{ width: 80 }} />
            <span className="num">sq in</span>
          </div>
          <div className="row">
            <label>Min width</label>
            <InchInput value={checks.minWidth} min={0.05} max={3} onChange={(minWidth) => setChecks({ minWidth })} />
          </div>
          {!workshop.saw && (
            <div className="row">
              <label>Curve depth</label>
              <input type="range" min={0.3} max={1.5} step={0.05} value={checks.maxCurveDepth} onChange={(e) => setChecks({ maxCurveDepth: +e.target.value }, false)} />
              <span className="num">{checks.maxCurveDepth.toFixed(2)}×</span>
            </div>
          )}
          <div className="row">
            <label>Hinge run</label>
            <InchInput value={checks.hingeLength ?? 12} min={1} max={200} onChange={(hingeLength) => setChecks({ hingeLength })} />
          </div>
          <p className="hint">
            Straight lead lines at least this long that cross the panel edge to edge are flagged as hinge lines, and so are four-way crossings.
          </p>
          <p className="hint">
            {workshop.saw ? 'Inside curves and corners aren’t flagged, since you have a saw.' : `An inside curve is flagged when it is deeper than ${checks.maxCurveDepth.toFixed(2)}× its opening. A half circle is 0.5×.`} Size checks use
            your glass library and the Sheets cutting room{workshop.maxPiece ? ', and the biggest piece set in Settings' : ''}.
          </p>
        </Section>
        <NextStep mode="check" />
      </div>
    </>
  )
}
