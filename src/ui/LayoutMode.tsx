import { Section } from './Section'
import { useEffect, useState } from 'react'
import type { GlassPlan, SheetLayout } from '../geometry/nesting'
import { polyToSvgPath } from '../geometry/polygon'
import { libraryAfterCut } from '../model/cut'
import type { GlassSheet } from '../model/types'
import { fmtArea, fmtIn, formatFraction } from '../model/units'
import { useLayoutPlan } from '../store/analysis'
import { loadCut, saveCut, type CutNote } from '../store/persist'
import { reviewIn } from '../store/problems'
import { useStore } from '../store/store'
import { BiggerSheetsDialog } from './BiggerSheetsDialog'
import { InchInput } from './InchInput'
import { LayoutProgress } from './LayoutProgress'
import { Swatch } from './LibraryDialog'
import { Modal } from './Modal'
import { NextStep } from './NextStep'
import { PieceLinks } from './PieceLinks'
import { ShoppingDialog } from './ShoppingDialog'

const SCALES = [
  { label: 'S', px: 26 },
  { label: 'M', px: 40 },
  { label: 'L', px: 60 },
]

function polyCentroid(p: { x: number; y: number }[]) {
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < p.length; i++) {
    const q = p[i]
    const r = p[(i + 1) % p.length]
    const f = q.x * r.y - r.x * q.y
    a += f
    cx += (q.x + r.x) * f
    cy += (q.y + r.y) * f
  }
  if (Math.abs(a) < 1e-9) return p[0]
  return { x: cx / (3 * a), y: cy / (3 * a) }
}

function SheetCard({ lay, glass, px, trim, highlight, onPick }: { lay: SheetLayout; glass?: GlassSheet; px: number; trim: number; highlight: string | null; onPick: (id: string) => void }) {
  const s = lay.sheet
  const used = lay.usedArea / (s.width * s.height)
  const pad = 0.15
  const color = glass?.color ?? '#ccc'
  const patternId = `photo-${s.key.replace(/[^a-z0-9]/gi, '_')}`
  const grainId = `grain-${s.key.replace(/[^a-z0-9]/gi, '_')}`
  return (
    <div className={`sheet-card ${s.virtual ? 'virtual' : ''}`}>
      <svg width={(s.width + 2 * pad) * px} height={(s.height + 2 * pad) * px} viewBox={`${-pad} ${-pad} ${s.width + 2 * pad} ${s.height + 2 * pad}`}>
        <defs>
          {glass?.photo && (
            <pattern id={patternId} patternUnits="userSpaceOnUse" width={s.width} height={s.height}>
              <image href={glass.photo} width={s.width} height={s.height} preserveAspectRatio="xMidYMid slice" />
            </pattern>
          )}
          {s.grain !== 'none' && (
            <pattern id={grainId} patternUnits="userSpaceOnUse" width={0.25} height={0.25} patternTransform={s.grain === 'vertical' ? 'rotate(90)' : undefined}>
              <path d="M0 0.125 Q0.0625 0.08 0.125 0.125 T0.25 0.125" fill="none" stroke="rgba(0,0,0,0.18)" strokeWidth={0.015} />
            </pattern>
          )}
        </defs>
        <rect x={0} y={0} width={s.width} height={s.height} fill={s.virtual ? '#fff' : glass?.photo ? `url(#${patternId})` : color} className="sheet-rect" />
        {s.virtual && <rect x={0} y={0} width={s.width} height={s.height} fill={color} opacity={0.25} />}
        {s.grain !== 'none' && <rect x={0} y={0} width={s.width} height={s.height} fill={`url(#${grainId})`} />}
        {trim > 0 && <rect x={trim} y={trim} width={s.width - 2 * trim} height={s.height - 2 * trim} className="trim-line" />}
        {lay.scraps.map((r, i) => (
          <g key={i} className="scrap">
            <rect x={r.x} y={r.y} width={r.w} height={r.h} />
            <text x={r.x + r.w / 2} y={r.y + r.h / 2} fontSize={Math.min(0.3, r.w / 5, r.h / 2.5)}>
              {formatFraction(r.w, 8)} × {formatFraction(r.h, 8)}
            </text>
          </g>
        ))}
        {lay.placements.map((pl) => {
          const c = polyCentroid(pl.polygon)
          return (
            <g key={pl.pieceId} className={`placed ${highlight === pl.pieceId ? 'hl' : ''}`} onClick={() => onPick(pl.pieceId)}>
              <path d={polyToSvgPath(pl.polygon)} />
              <text x={c.x} y={c.y} fontSize={0.32}>
                {pl.number}
              </text>
            </g>
          )
        })}
      </svg>
      <div className="sheet-caption">
        <span>
          {s.virtual ? 'To buy' : s.isScrap ? 'Scrap' : 'Sheet'} {s.isScrap ? '' : s.index + 1} · {formatFraction(s.width)} × {formatFraction(s.height)}
        </span>
        <span className="muted">
          {lay.placements.length} pcs · {Math.round(used * 100)}% used
        </span>
      </div>
    </div>
  )
}

function GlassGroup({ plan, lib, px, trim, highlight, onPick, onBigger }: { plan: GlassPlan; lib: Map<string, GlassSheet>; px: number; trim: number; highlight: string | null; onPick: (id: string) => void; onBigger: () => void }) {
  const glass = lib.get(plan.family)
  const shown = plan.withExtra ?? plan.result
  const pieceCount = shown.sheets.reduce((t, s) => t + s.placements.length, 0) + shown.unplaced.length + shown.oversize.length
  const realUsed = shown.sheets.filter((s) => !s.sheet.virtual).length
  const owned = [...lib.values()].filter((g) => (g.parentId ?? g.id) === plan.family).reduce((t, g) => t + g.quantity, 0)
  const short = plan.result.unplaced.length
  return (
    <section className="glass-group">
      <header>
        {glass && <Swatch glass={glass} size={28} />}
        <div>
          <strong>{glass?.name ?? 'Unknown glass'}</strong>
          <div className="muted">
            {pieceCount} piece{pieceCount === 1 ? '' : 's'} · uses {realUsed} of {owned} sheet{owned === 1 ? '' : 's'} you have
          </div>
        </div>
        {short > 0 && (
          <div className="short-badge">
            {Number.isFinite(plan.extraSheets)
              ? `Short: ${short} piece${short === 1 ? '' : 's'}, buy ${plan.extraSheets} more ${plan.standard ? `${formatFraction(plan.standard.width)}×${formatFraction(plan.standard.height)}` : ''}`
              : `Short: ${short} pieces`}
          </div>
        )}
        {plan.result.oversize.length > 0 && <div className="short-badge bad">{plan.result.oversize.length} too big for this glass</div>}
      </header>
      <div className="sheet-row">
        {shown.sheets.map((lay) => (
          <SheetCard key={lay.sheet.key} lay={lay} glass={lib.get(lay.sheet.glassId) ?? glass} px={px} trim={trim} highlight={highlight} onPick={onPick} />
        ))}
        {shown.sheets.length === 0 && <div className="muted">Nothing fits on the sheets you have.</div>}
      </div>
      {(shown.oversize.length > 0 || (!plan.withExtra && shown.unplaced.length > 0)) && (
        <div className="leftover">
          {shown.oversize.length > 0 && <>Too big for any sheet: {shown.oversize.map((p) => `#${p.number}`).join(', ')}. Split them in Check, or <button className="link" onClick={onBigger}>use bigger sheets…</button> </>}
          {!plan.withExtra && shown.unplaced.length > 0 && <>Not placed: {shown.unplaced.map((p) => `#${p.number}`).join(', ')}.</>}
        </div>
      )}
    </section>
  )
}

/** Holds a colour's place while its layout is being worked out. */
function PendingGroup({ glass, pieces }: { glass?: GlassSheet; pieces: number }) {
  return (
    <section className="glass-group pending" aria-busy>
      <header>
        {glass && <Swatch glass={glass} size={28} />}
        <div>
          <strong>{glass?.name ?? 'Unknown glass'}</strong>
          <div className="muted">
            Fitting {pieces} piece{pieces === 1 ? '' : 's'}…
          </div>
        </div>
      </header>
    </section>
  )
}

export function LayoutMode() {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const sel = useStore((s) => s.selectedPiece)
  const { update, set, setLibrary } = useStore.getState()
  const live = useLayoutPlan()
  // straight after recording a cut the plan stays as it was cut, not laid out again on what's left
  const cut = useStore((s) => (s.cut && s.cut.project === s.project && s.cut.after === s.library ? s.cut : null))
  const plan = cut?.plan ?? live
  const [scale, setScale] = useState(1)
  const [confirm, setConfirm] = useState(false)
  const [last, setLast] = useState<CutNote | undefined>()
  useEffect(() => {
    let on = true
    void loadCut(project.id).then((c) => on && setLast(c))
    return () => {
      on = false
    }
  }, [project.id])
  const [dialog, setDialog] = useState<'bigger' | 'shopping' | null>(null)
  const L = project.layout
  const setLayout = (patch: Partial<typeof L>) => update((p) => ({ ...p, layout: { ...p.layout, ...patch } }))
  const lib = new Map((cut?.before ?? library).map((g) => [g.id, g]))
  const px = SCALES[scale].px

  const shortPlans = plan.plans.filter((p) => p.result.unplaced.length > 0)
  const oversize = plan.plans.flatMap((p) => p.result.oversize)
  const totalReal = plan.plans.reduce((t, p) => t + (p.withExtra ?? p.result).sheets.filter((s) => !s.sheet.virtual).length, 0)
  const totalScraps = plan.plans.reduce((t, p) => t + (p.withExtra ?? p.result).sheets.filter((s) => !s.sheet.virtual).reduce((u, s) => u + s.scraps.length, 0), 0)
  const allPlaced = shortPlans.length === 0 && oversize.length === 0 && plan.unassigned.length === 0 && plan.missingGlass.length === 0
  const groups: { family: string; plan?: GlassPlan; pieces: number }[] = [...plan.plans.map((p) => ({ family: p.family, plan: p, pieces: 0 })), ...plan.pending]
  groups.sort((a, b) => (lib.get(a.family)?.name ?? '').localeCompare(lib.get(b.family)?.name ?? ''))

  const record = () => {
    // only ever act on a finished plan of the design and glass as they are now
    const now = useStore.getState()
    if (!plan.ready || now.library !== library || now.project !== project) return
    const r = libraryAfterCut(library, plan.plans, L.minScrap)
    const note = { at: Date.now(), sheets: r.usedSheets }
    setLibrary(() => r.library)
    set({ cut: { project, before: library, after: r.library, plan: live, sheets: r.usedSheets, scraps: r.scraps } })
    setLast(note)
    void saveCut(project.id, note)
    setConfirm(false)
  }
  const undoCut = () => {
    if (!cut) return
    setLibrary(() => cut.before)
    set({ cut: null })
    setLast(undefined)
    void saveCut(project.id, null)
  }

  return (
    <>
      <div className="layout-main">
        {groups.length === 0 && plan.ready && (
          <div className="placeholder">
            <p>Give the pieces some glass first, and this shows how to cut them from your sheets.</p>
            <button className="primary" onClick={() => set({ mode: 'glass' })}>
              Choose glass
            </button>
          </div>
        )}
        {groups.map((p) =>
          p.plan ? (
            <GlassGroup key={p.family} plan={p.plan} lib={lib} px={px} trim={L.edgeTrim} highlight={sel} onPick={(id) => set({ selectedPiece: id })} onBigger={() => setDialog('bigger')} />
          ) : (
            <PendingGroup key={p.family} glass={lib.get(p.family)} pieces={p.pieces} />
          ),
        )}
      </div>
      <div className="side-panel">
        <section>
          <h3>Summary</h3>
          <LayoutProgress plan={plan} />
          <div className="row">
            <span>Sheets to cut</span>
            <strong className="right">{plan.ready ? totalReal : '…'}</strong>
          </div>
          <div className="row">
            <span>Usable scraps left</span>
            <strong className="right">{plan.ready ? totalScraps : '…'}</strong>
          </div>
          {!plan.ready ? null : allPlaced ? (
            !cut && <div className="ok-note">{plan.plans.length ? 'Everything fits on the glass you have.' : 'Nothing to lay out yet.'}</div>
          ) : (
            <ul className="short-list">
              {shortPlans.map((p) => {
                const g = lib.get(p.family)
                return (
                  <li key={p.family}>
                    {g && <Swatch glass={g} size={16} />}
                    <span>
                      <strong>{g?.name}</strong>: {p.result.unplaced.length} piece{p.result.unplaced.length === 1 ? '' : 's'} short
                      {Number.isFinite(p.extraSheets) ? `, buy ${p.extraSheets} more sheet${p.extraSheets === 1 ? '' : 's'}` : ''}
                    </span>
                  </li>
                )
              })}
              {oversize.length > 0 && (
                <li className="bad">
                  <span>
                    {oversize.length} piece{oversize.length === 1 ? ' is' : 's are'} bigger than any sheet of its glass.{' '}
                    <button className="link" onClick={() => reviewIn('check', (p) => p.kind === 'too-big')}>
                      Split in Check
                    </button>{' '}
                    or{' '}
                    <button className="link" onClick={() => setDialog('bigger')}>
                      use bigger sheets…
                    </button>
                  </span>
                </li>
              )}
              {plan.unassigned.length > 0 && (
                <li>
                  <span>
                    {plan.unassigned.length} piece{plan.unassigned.length === 1 ? ' has' : 's have'} no glass yet: <PieceLinks pieces={plan.unassigned} mode="glass" />
                  </span>
                </li>
              )}
              {plan.missingGlass.length > 0 && (
                <li className="bad">
                  <span>
                    {plan.missingGlass.length} piece{plan.missingGlass.length === 1 ? ' uses' : 's use'} glass you’ve deleted from My glass. Choose another for: <PieceLinks pieces={plan.missingGlass} mode="glass" />
                  </span>
                </li>
              )}
            </ul>
          )}
          <button className="wide list-btn" onClick={() => setDialog('shopping')} disabled={groups.length === 0}>
            Shopping list…
          </button>
          {cut ? (
            <div className="ok-note" role="status">
              <b>Cut recorded.</b> {cut.sheets} sheet{cut.sheets === 1 ? '' : 's'} came out of My glass and {cut.scraps} scrap{cut.scraps === 1 ? ' was' : 's were'} added.{' '}
              <button className="link" onClick={undoCut}>
                Undo
              </button>
            </div>
          ) : (
            <>
              <button className="wide" disabled={!plan.ready || totalReal === 0} onClick={() => setConfirm(true)} title="Once you’ve cut the glass: takes these sheets out of My glass and adds the scraps">
                I’ve cut this glass…
              </button>
              {last ? (
                <p className="hint">You recorded a cut for this project on {new Date(last.at).toLocaleDateString()}. This plan uses the glass you have left.</p>
              ) : (
                totalReal > 0 && <p className="hint">Keeps My glass up to date: used sheets come out, scraps go in.</p>
              )}
            </>
          )}
        </section>
        <Section id="sheets-cutting" title="Cutting" defaultOpen={false} note={`${fmtIn(L.cuttingRoom)} between pieces`}>
          <label className="row">
            <span>Cutting room</span>
            <InchInput value={L.cuttingRoom} min={0} max={1} onChange={(v) => setLayout({ cuttingRoom: v })} />
          </label>
          <p className="hint">Space between pieces for the score line and grinding.</p>
          <label className="row">
            <span>Edge trim</span>
            <InchInput value={L.edgeTrim} min={0} max={1} onChange={(v) => setLayout({ edgeTrim: v })} />
          </label>
          <p className="hint">Rough factory edge to stay clear of.</p>
          <label className="row">
            <span>Smallest scrap to keep</span>
            <InchInput value={L.minScrap} min={0.25} max={6} onChange={(v) => setLayout({ minScrap: v })} />
          </label>
          <label className="row">
            <input type="checkbox" checked={L.allowRotation} onChange={(e) => setLayout({ allowRotation: e.target.checked })} />
            <span>Rotate pieces on glass with no grain</span>
          </label>
          <p className="hint">Pieces on grained glass always follow the grain you set in the Glass tab.</p>
        </Section>
        <section>
          <h3>View</h3>
          <div className="seg">
            {SCALES.map((s, i) => (
              <button key={s.label} className={i === scale ? 'active' : ''} onClick={() => setScale(i)}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="hint">
            Dashed green boxes are scraps big enough to keep. Dashed sheets are ones you would need to buy.
          </p>
        </section>
        <NextStep mode="layout" />
      </div>
      {dialog === 'bigger' && <BiggerSheetsDialog onClose={() => setDialog(null)} />}
      {dialog === 'shopping' && <ShoppingDialog onClose={() => setDialog(null)} />}
      {confirm && !plan.ready && (
        <Modal title="Record this cut?" onClose={() => setConfirm(false)}>
          <p>The design or your glass has changed, so the layout is being worked out again.</p>
          <LayoutProgress plan={plan} />
        </Modal>
      )}
      {confirm && plan.ready && (
        <Modal title="Record this cut?" onClose={() => setConfirm(false)}>
          <p>
            This takes the {totalReal} sheet{totalReal === 1 ? '' : 's'} shown here out of your glass library and adds {totalScraps} scrap{totalScraps === 1 ? '' : 's'} at least{' '}
            {fmtIn(L.minScrap)} on a side. Do it once you have cut the glass. You can undo it straight after.
          </p>
          {last && <p className="warn-text">You already recorded a cut for this project on {new Date(last.at).toLocaleDateString()}. Record another only if you’re cutting it again.</p>}
          {!allPlaced && <p className="warn-text">Some pieces aren't placed yet. Only the sheets you own are recorded.</p>}
          <p className="muted">Total glass in pieces: {fmtArea(plan.plans.reduce((t, p) => t + (p.withExtra ?? p.result).sheets.reduce((u, s) => u + s.usedArea, 0), 0))}</p>
          <div className="form-actions">
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button className="primary" onClick={record}>
              Record cut
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
