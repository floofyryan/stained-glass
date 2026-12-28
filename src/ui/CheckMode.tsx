import { OpenLead } from './OpenLead'
import { Section } from './Section'
import { useQuickStatus } from './workflow'
import { useState } from 'react'
import { ISSUE_LABEL, REDESIGN, redesigns, type Issue, type IssueKind } from '../geometry/checks'
import { hasFixes } from '../geometry/relief'
import { shapeToSvgPath } from '../geometry/polygon'
import { usePieces, useIssues } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { Canvas } from './Canvas'
import { LeadLines } from './glassLayers'
import { InchInput } from './InchInput'
import { PieceNumbers } from './layers'
import { useView } from './viewContext'
import { NextStep } from './NextStep'
import { FixAllBar, FixPreview, IssueFixes, LimitsHint, LimitsOffer, type Preview } from './PieceFixes'

function CheckOverlay({ issues, selected, hovered, preview }: { issues: Issue[]; selected: string | null; hovered: string | null; preview: Preview | null }) {
  const { pieces } = usePieces()
  const { px } = useView()
  const worst = new Map<string, 'error' | 'warning'>()
  for (const i of issues) if (worst.get(i.pieceId) !== 'error') worst.set(i.pieceId, i.severity)
  const sel = issues.find((i) => i.id === selected)
  const selPiece = useStore((s) => s.selectedPiece)
  // the piece in question: the one pointed at in the list, else the one chosen
  const focus = pieces.find((p) => p.id === (issues.find((i) => i.id === hovered)?.pieceId ?? sel?.pieceId ?? selPiece))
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
      {!preview && pieces.map((p) => worst.has(p.id) && <path key={'g' + p.id} d={shapeToSvgPath(p.outer, p.holes)} className={`check-glow ${worst.get(p.id)}`} />)}
      {!preview && focus && (
        <>
          <path d={`M-1000 -1000H2000V2000H-1000Z${shapeToSvgPath(focus.outer, focus.holes)}`} fillRule="evenodd" className="check-dim" />
          <path d={shapeToSvgPath(focus.outer, focus.holes)} className="check-glow sel" />
        </>
      )}
      {issues
        .filter((i) => i.split && !hasFixes(i))
        .map((i) => (
          <line
            key={'s' + i.id}
            x1={i.split![0].x}
            y1={i.split![0].y}
            x2={i.split![1].x}
            y2={i.split![1].y}
            className={`split-line ${i.id === selected ? 'sel' : ''}`}
          />
        ))}
      {preview && <FixPreview fix={preview} />}
      <PieceNumbers pieces={pieces} />
      {/* a tiny piece is the problem as a whole, so a dot would only hide its number */}
      {!preview && issues.filter((i) => i.kind !== 'tiny').map((i) => (
        <g key={i.id} transform={`translate(${i.at.x} ${i.at.y})`} className={`issue-mark ${i.severity} ${i.id === selected ? 'sel' : ''}`}>
          <circle r={(i.id === selected ? 9 : 6) * px} />
        </g>
      ))}
      {sel && sel.kind !== 'tiny' && !preview && <circle cx={sel.at.x} cy={sel.at.y} r={18 * px} className="issue-ring" />}
    </g>
  )
}

export function CheckMode() {
  const quick = useQuickStatus()
  const issues = useIssues()
  const { pieces } = usePieces()
  const checks = useStore((s) => s.project.checks)
  const selPiece = useStore((s) => s.selectedPiece)
  const { update, set, focusOn } = useStore.getState()
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)

  const applySplits = (list: Issue[]) => {
    const lines = list.filter((i) => i.split).map((i) => ({ id: newLineId(), p0: i.split![0], p1: i.split![1] }))
    // through addLines, so with symmetry on the same split goes into every matching piece
    if (lines.length) useStore.getState().addLines(lines)
    setSelected(null)
  }

  const shown = selPiece ? issues.filter((i) => i.pieceId === selPiece) : issues
  const byKind = new Map<IssueKind, number>()
  for (const i of issues) byKind.set(i.kind, (byKind.get(i.kind) ?? 0) + 1)
  const errors = issues.filter((i) => i.severity === 'error').length
  const flagged = new Set(issues.filter((i) => i.number > 0).map((i) => i.pieceId)).size
  const structural = issues.filter((i) => i.number === 0).length
  const redraw = redesigns(issues)
  const tooBig = issues.filter((i) => i.kind === 'too-big' && i.split)

  return (
    <>
      <Canvas
        onPieceClick={(pid) => {
          set({ selectedPiece: pid })
          const first = issues.find((i) => i.pieceId === pid)
          setSelected(first?.id ?? null)
        }}
      >
        <CheckOverlay issues={issues} selected={selected} hovered={hovered} preview={preview} />
      </Canvas>
      <div className="side-panel">
        <section>
          <h3>Cuttability</h3>
          <LimitsOffer />
          {issues.length === 0 ? (
            <p className="ok">All {pieces.length} pieces look cuttable with your glass.</p>
          ) : (
            <>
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
              <div className="kind-chips">
                {[...byKind.entries()].map(([k, n]) => (
                  <span key={k} className={`chip ${issues.some((i) => i.kind === k && i.severity === 'error') ? 'error' : k.startsWith('hinge') || k === 'crowded' ? 'structure' : 'warning'}`}>
                    {ISSUE_LABEL[k]} · {n}
                  </span>
                ))}
              </div>
              {tooBig.length > 1 && (
                <button className="small-btn" onClick={() => applySplits(tooBig)}>
                  Split all {tooBig.length} oversized pieces
                </button>
              )}
              <FixAllBar issues={issues} busy={!!selected && issues.some((i) => i.id === selected && hasFixes(i))} onStart={() => setSelected(null)} onPreview={setPreview} />
            </>
          )}
          {issues.some((i) => i.split && !hasFixes(i)) && <p className="hint">Dashed blue lines are suggested splits. Click one in the list to apply it. You can undo.</p>}
        </section>
        {redraw.length > 0 && !selPiece && (
          <section className="redesign">
            <h3>Redesign {redraw.length === 1 ? 'this piece' : `these ${redraw.length} pieces`}</h3>
            <p className="hint">The shape is the problem here, so careful cutting won’t get round it. Click one to see where, and what to change.</p>
            <div className="redesign-list">
              {redraw.map((r) => (
                <button
                  key={r.pieceId}
                  className={r.must ? 'must' : ''}
                  onClick={() => {
                    const i = issues.find((x) => x.pieceId === r.pieceId && x.kind === r.kinds[0])!
                    set({ selectedPiece: r.pieceId })
                    setSelected(i.id)
                    focusOn(i.at.x, i.at.y)
                  }}
                >
                  <span className="pnum">{r.number}</span>
                  <span>{r.kinds.map((k) => ISSUE_LABEL[k]).join(', ')}</span>
                  <b>{r.must ? 'Can’t hand-cut' : 'Risky'}</b>
                </button>
              ))}
            </div>
          </section>
        )}
        {(issues.length > 0 || selPiece) && <section className="issue-list">
          <h3>
            {selPiece ? `Piece ${pieces.find((p) => p.id === selPiece)?.number ?? ''}` : 'All issues'}
            {selPiece && (
              <button className="link right" onClick={() => set({ selectedPiece: null })}>
                Show all
              </button>
            )}
          </h3>
          {shown.length === 0 && <p className="hint">{selPiece ? 'No problems with this piece.' : 'Nothing to fix.'}</p>}
          {shown.map((i) => (
            <div
              key={i.id}
              className={`issue-card ${i.severity} ${i.id === selected ? 'sel' : ''}`}
              onMouseEnter={() => setHovered(i.id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => {
                setSelected(i.id)
                focusOn(i.at.x, i.at.y)
              }}
            >
              <div className="issue-title">
                <span className="pnum">{i.number || 'Panel'}</span>
                {ISSUE_LABEL[i.kind]}
              </div>
              <div className="issue-msg">
                {i.message}
                {REDESIGN[i.kind] && (
                  <span className="redesign-tip">
                    <b>Redesign it:</b> {REDESIGN[i.kind]}
                  </span>
                )}
              </div>
              {hasFixes(i) && i.id === selected && <IssueFixes issue={i} onPreview={setPreview} />}
              {hasFixes(i) && i.id !== selected && <button className="link">See fixes</button>}
              {i.split && !hasFixes(i) && (
                <button
                  className="link"
                  onClick={(e) => {
                    e.stopPropagation()
                    applySplits([i])
                  }}
                >
                  Apply suggested split
                </button>
              )}
            </div>
          ))}
        </section>}
        {quick.open > 0 && (
          <section>
            <h3>Open lead</h3>
            <OpenLead />
          </section>
        )}
        <Section id="check-limits" title="Limits" defaultOpen={false} note="what counts as a problem">
          <div className="row">
            <label>Min area</label>
            <input
              type="number"
              step={0.05}
              min={0}
              value={checks.minArea}
              onChange={(e) => update((p) => ({ ...p, checks: { ...p.checks, minArea: Math.max(0, +e.target.value) } }))}
              style={{ width: 80 }}
            />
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
