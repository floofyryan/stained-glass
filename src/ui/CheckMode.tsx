import { OpenLead } from './OpenLead'
import { Section } from './Section'
import { useQuickStatus } from './workflow'
import { useState } from 'react'
import { ISSUE_LABEL, type Issue, type IssueKind } from '../geometry/checks'
import { shapeToSvgPath } from '../geometry/polygon'
import { usePieces, useIssues } from '../store/analysis'
import { newLineId, useStore } from '../store/store'
import { Canvas } from './Canvas'
import { LeadLines } from './glassLayers'
import { InchInput } from './InchInput'
import { NumInput } from './NumInput'
import { IssueMarks, PieceNumbers } from './layers'
import { useView } from './viewContext'
import { NextStep } from './NextStep'

function CheckOverlay({ issues, selected }: { issues: Issue[]; selected: string | null }) {
  const { pieces } = usePieces()
  const { px } = useView()
  const worst = new Map<string, 'error' | 'warning'>()
  for (const i of issues) if (worst.get(i.pieceId) !== 'error') worst.set(i.pieceId, i.severity)
  const sel = issues.find((i) => i.id === selected)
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
      {issues
        .filter((i) => i.split)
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
      <PieceNumbers pieces={pieces} />
      {issues.map((i) => (
        <g key={i.id} transform={`translate(${i.at.x} ${i.at.y})`} className={`issue-mark ${i.severity} ${i.id === selected ? 'sel' : ''}`}>
          <circle r={(i.id === selected ? 9 : 6) * px} />
        </g>
      ))}
      {sel && <circle cx={sel.at.x} cy={sel.at.y} r={18 * px} className="issue-ring" />}
    </g>
  )
}

export function CheckMode() {
  const quick = useQuickStatus()
  const drawn = useStore((s) => s.project.lines.length > 0)
  const issues = useIssues()
  const { pieces } = usePieces()
  const checks = useStore((s) => s.project.checks)
  const selPiece = useStore((s) => s.selectedPiece)
  const { update, set, focusOn } = useStore.getState()
  const [selected, setSelected] = useState<string | null>(null)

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
        <CheckOverlay issues={issues} selected={selected} />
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
                  <span key={k} className={`chip ${k === 'too-big' || k === 'island' ? 'error' : k.startsWith('hinge') ? 'structure' : 'warning'}`}>
                    {ISSUE_LABEL[k]} · {n}
                  </span>
                ))}
              </div>
              {tooBig.length > 1 && (
                <button className="small-btn" onClick={() => applySplits(tooBig)}>
                  Split all {tooBig.length} oversized pieces
                </button>
              )}
            </>
          )}
          {issues.some((i) => i.split) && <p className="hint">Dashed blue lines are suggested splits. Use “Apply suggested split” in the list to add one.</p>}
        </section>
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
              onClick={() => {
                setSelected(i.id)
                focusOn(i.at.x, i.at.y)
              }}
            >
              <div className="issue-title">
                <span className="pnum">{i.number || 'Panel'}</span>
                {ISSUE_LABEL[i.kind]}
              </div>
              <div className="issue-msg">{i.message}</div>
              {i.split && (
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
