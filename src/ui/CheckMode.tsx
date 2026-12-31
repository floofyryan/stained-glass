import { LeftAsIs, OpenLead } from './OpenLead'
import { Section } from './Section'
import { useQuickStatus } from './workflow'
import { useState } from 'react'
import { ISSUE_LABEL, type IssueKind } from '../geometry/checks'
import type { Problem } from '../geometry/problems'
import { shapeToSvgPath } from '../geometry/polygon'
import { usePieces } from '../store/analysis'
import { redesignsOf, reviewIn, showProblem, useProblems, useShown } from '../store/problems'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { LeadLines } from './glassLayers'
import { InchInput } from './InchInput'
import { LimitsHint, LimitsOffer } from './Limits'
import { NumInput } from './NumInput'
import { IssueMarks, PieceNumbers } from './layers'
import { useView } from './viewContext'
import { NextStep } from './NextStep'

function CheckOverlay({ hovered }: { hovered: string | null }) {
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
  // the piece in question: the one pointed at in the list, else the one chosen
  const focus = problem ? undefined : pieces.find((p) => p.id === (hovered ?? selPiece))
  return (
    <g>
      {pieces.map((p) => (
        <path
          key={p.id}
          d={shapeToSvgPath(p.outer, p.holes)}
          fillRule="evenodd"
          className={`check-fill ${worst.get(p.id) ?? 'ok'}`}
        />
      ))}
      <LeadLines />
      {/* every piece that's hard to cut is outlined; choosing one fades the rest */}
      {!problem && pieces.map((p) => worst.has(p.id) && <path key={'g' + p.id} d={shapeToSvgPath(p.outer, p.holes)} className={`check-glow ${worst.get(p.id)}`} />)}
      {focus && (
        <>
          <path d={`M-1000 -1000H2000V2000H-1000Z${shapeToSvgPath(focus.outer, focus.holes)}`} fillRule="evenodd" className="check-dim" />
          <path d={shapeToSvgPath(focus.outer, focus.holes)} className="check-glow sel" />
        </>
      )}
      <IssueMarks />
      <PieceNumbers pieces={pieces} />
      {cut
        // a tiny piece is the problem as a whole, so a dot would only hide its number
        .filter((p) => p !== problem && p.kind !== 'tiny')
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
  const checks = useStore((s) => s.project.checks)
  const selPiece = useStore((s) => s.selectedPiece)
  const { update, set } = useStore.getState()
  const [hovered, setHovered] = useState<string | null>(null)
  const redraw = redesignsOf(all, left)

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
        <CheckOverlay hovered={hovered} />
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
          <LimitsOffer />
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
                  <button key={k} className={`chip ${open.some((p) => p.kind === k && p.severity === 'error') ? 'error' : k.startsWith('hinge') || k === 'crowded' ? 'structure' : 'warning'}`} onClick={() => showProblem(first, left)} title="Show the first of these">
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
        {redraw.length > 0 && !selPiece && (
          <section className="redesign">
            <h3>Redesign {redraw.length === 1 ? 'this piece' : `these ${redraw.length} pieces`}</h3>
            <p className="hint">The shape is the problem here, so careful cutting won’t get round it. Click one to see where, and what to change.</p>
            <div className="redesign-list">
              {redraw.map((r) => (
                <button key={r.pieceId} className={r.must ? 'must' : ''} onMouseEnter={() => setHovered(r.pieceId)} onMouseLeave={() => setHovered(null)} onClick={() => reviewIn('check', (p) => p.pieceId === r.pieceId && p.kind === r.kinds[0])}>
                  <span className="pnum">{r.number}</span>
                  <span>{r.kinds.map((k) => ISSUE_LABEL[k]).join(', ')}</span>
                  <b>{r.must ? 'Can’t hand-cut' : 'Risky'}</b>
                </button>
              ))}
            </div>
          </section>
        )}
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
            <button key={p.key} className={`issue-card ${p.severity} ${p.key === problem?.key ? 'sel' : ''}`} onMouseEnter={() => setHovered(p.pieceId ?? null)} onMouseLeave={() => setHovered(null)} onClick={() => showProblem(p, left)} title="Show this one on the drawing">
              <span className="issue-title">
                <span className="pnum">{p.pieceId ? p.where.replace('Piece ', '') : 'Panel'}</span>
                {p.title}
              </span>
              <span className="issue-msg">{p.text}</span>
            </button>
          ))}
        </section>}
        <Section id="check-limits" title="Limits" defaultOpen={false} note="what counts as a problem">
          <div className="row">
            <label>Min area</label>
            <NumInput value={checks.minArea} min={0} max={100} step={0.05} onChange={(minArea) => update((p) => ({ ...p, checks: { ...p.checks, minArea } }))} style={{ width: 80 }} />
            <span className="num">sq in</span>
          </div>
          <div className="row">
            <label>Min width</label>
            <InchInput value={checks.minWidth} min={0.05} max={3} onChange={(v) => update((p) => ({ ...p, checks: { ...p.checks, minWidth: v } }))} />
          </div>
          <LimitsHint />
          <div className="row">
            <label>Curve depth</label>
            <input
              type="range"
              min={0.3}
              max={1.5}
              step={0.05}
              value={checks.maxCurveDepth}
              onChange={(e) => update((p) => ({ ...p, checks: { ...p.checks, maxCurveDepth: +e.target.value } }), false)}
            />
            <span className="num">{checks.maxCurveDepth.toFixed(2)}×</span>
          </div>
          <div className="row">
            <label>Hinge run</label>
            <InchInput value={checks.hingeLength ?? 12} min={1} max={200} onChange={(v) => update((p) => ({ ...p, checks: { ...p.checks, hingeLength: v } }))} />
          </div>
          <p className="hint">
            Straight lead lines at least this long that cross the panel edge to edge are flagged as hinge lines, and so are four-way crossings.
          </p>
          <p className="hint">
            An inside curve is flagged when it is deeper than {checks.maxCurveDepth.toFixed(2)}× its opening. A half circle is 0.5×. Size checks use
            your glass library and the Sheets cutting room.
          </p>
        </Section>
        <NextStep mode="check" />
      </div>
    </>
  )
}
