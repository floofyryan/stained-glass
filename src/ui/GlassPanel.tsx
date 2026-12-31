import { Section } from './Section'
import { useState } from 'react'
import { useQuickStatus } from './workflow'
import { familyOf } from '../geometry/nesting'
import { defaultGrainAngle, grainAngleOf, TYPE_LABEL } from '../model/glass'
import { fmtArea } from '../model/units'
import { usePieces } from '../store/analysis'
import { assignMany, assignPiece, setReady } from '../store/assign'
import { useStore } from '../store/store'
import { SolderSection } from './SolderSection'
import { BiggerSheetsDialog } from './BiggerSheetsDialog'
import { LibraryDialog, sizeLabel, Swatch } from './LibraryDialog'
import { ColourIdeas } from './ColourIdeas'
import { NextStep } from './NextStep'
import { PieceLinks } from './PieceLinks'
import { ShoppingDialog } from './ShoppingDialog'

export function GlassPanel() {
  const quick = useQuickStatus()
  const library = useStore((s) => s.library)
  const active = useStore((s) => s.activeGlass)
  const lit = useStore((s) => s.litPreview)
  const selectedPiece = useStore((s) => s.selectedPiece)
  const { set } = useStore.getState()
  const { pieces, assigned } = usePieces()
  const [showLib, setShowLib] = useState(false)
  const [dialog, setDialog] = useState<'bigger' | 'shopping' | 'ideas' | null>(null)

  const lib = new Map(library.map((g) => [g.id, g]))
  const usage = new Map<string, { count: number; area: number }>()
  // by kind of glass: every sheet size and scrap of it counts together
  const needs = new Map<string, { count: number; area: number }>()
  let unassigned = 0
  for (const p of pieces) {
    if (assigned.get(p.id)?.ready) continue
    const gid = assigned.get(p.id)?.glassId
    if (!gid || !lib.has(gid)) {
      unassigned++
      continue
    }
    const u = usage.get(gid) ?? { count: 0, area: 0 }
    u.count++
    u.area += p.area
    usage.set(gid, u)
    const family = familyOf(lib.get(gid)!)
    const n = needs.get(family) ?? { count: 0, area: 0 }
    n.count++
    n.area += p.area
    needs.set(family, n)
  }
  const ownedArea = (family: string) => library.reduce((t, g) => (familyOf(g) === family ? t + g.width * g.height * g.quantity : t), 0)
  // other sheet sizes of a glass aren't listed twice to paint with
  const paints = library.filter((g) => g.isScrap || !g.parentId || !lib.has(g.parentId) || usage.has(g.id) || g.id === active)

  const piece = pieces.find((p) => p.id === selectedPiece)
  const pieceAssign = piece ? assigned.get(piece.id) : undefined
  const pieceGlass = pieceAssign?.glassId ? lib.get(pieceAssign.glassId) : undefined
  const angle = grainAngleOf(pieceAssign, pieceGlass)
  /** Pick a glass to paint with; with a piece picked first, it goes on that piece too. */
  const pick = (id: string) => {
    if (active === id) return set({ activeGlass: null })
    if (active === null && piece) assignPiece(piece, { glassId: id || undefined })
    set({ activeGlass: id })
  }
  const activeName = active ? lib.get(active)?.name : undefined

  // kinds of glass you don't have enough of
  const short = [...needs.entries()].filter(([family, u]) => u.area > ownedArea(family)).length
  return (
    <div className="side-panel">
      <section>
        <label className="switch">
          <input type="checkbox" checked={lit} onChange={(e) => set({ litPreview: e.target.checked })} />
          <span className="track" />
          Lit from behind
        </label>
      </section>
      <SolderSection />

      <section>
        <h3>
          Glass
          <button className="link right" onClick={() => setShowLib(true)}>
            Manage my glass…
          </button>
        </h3>
        <p className="hint" role="status">
          {activeName ? (
            <>
              Click pieces to fill them with <b>{activeName}</b>.
            </>
          ) : active === '' ? (
            <>Click pieces to take their glass off.</>
          ) : piece ? (
            <>
              Pick a glass for <b>piece {piece.number}</b>, or to fill more pieces.
            </>
          ) : (
            <>Pick a glass, then click the pieces to fill.</>
          )}
        </p>
        {pieces.length > 1 && (
          <button className="small-btn" onClick={() => setDialog('ideas')}>
            Colour ideas from my glass…
          </button>
        )}
        <div className="palette">
          <button className={`pal-item ${active === '' ? 'active' : ''}`} onClick={() => pick('')} aria-pressed={active === ''} title="Take the glass off pieces">
            <span className="swatch eraser" style={{ width: 30, height: 30 }} />
            <span className="pal-name">Remove glass</span>
          </button>
          {paints.map((g) => {
            const u = usage.get(g.id)
            return (
              <button key={g.id} className={`pal-item ${active === g.id ? 'active' : ''}`} onClick={() => pick(g.id)} aria-pressed={active === g.id} title={`${g.name} — ${TYPE_LABEL[g.type]}, ${sizeLabel(g)} × ${g.quantity}`}>
                <Swatch glass={g} size={30} />
                <span className="pal-name">{g.name}</span>
                <span className="pal-qty">{u ? `${u.count} pc` : ''}</span>
              </button>
            )
          })}
        </div>
        {quick.unassigned > 0 && <p className="hint">Shift-click a piece to pick up the glass it has.</p>}
        {active && activeName && unassigned > 0 && (
          <button
            className="small-btn"
            onClick={() => assignMany(pieces.filter((p) => !assigned.get(p.id)?.ready && !lib.has(assigned.get(p.id)?.glassId ?? '')), active)}
          >
            {unassigned === 1 ? 'Fill the last empty piece' : `Fill all ${unassigned} empty pieces`} with {activeName}
          </button>
        )}
      </section>

      {piece && (
        <section>
          <h3>Piece {piece.number}</h3>
          <p className="stat">{fmtArea(piece.area)}</p>
          {pieceAssign?.ready ? (
            <>
              <div className="row">
                <input type="color" aria-label="Colour of the bought piece" value={pieceAssign.ready.color} onFocus={() => useStore.getState().checkpoint({ label: 'Colour of a bought piece', kind: 'glass' })} onBlur={() => useStore.getState().commitPending()} onChange={(e) => setReady(piece, e.target.value, false)} />
                <span>{pieceAssign.ready.name}, bought</span>
              </div>
              <button onClick={() => setReady(piece, null)}>Cut this one from glass instead</button>
            </>
          ) : pieceGlass ? (
            <div className="row">
              <Swatch glass={pieceGlass} size={26} />
              <span>{pieceGlass.name}</span>
            </div>
          ) : (
            <p className="hint">No glass assigned.</p>
          )}
          {pieceGlass && pieceGlass.grain !== 'none' && (
            <>
              <div className="row">
                <label>Grain</label>
                <input
                  type="range"
                  min={0}
                  max={179}
                  value={angle}
                  onChange={(e) => assignPiece(piece, { grainAngle: +e.target.value }, false)}
                  onPointerDown={() => useStore.getState().checkpoint()}
                />
                <span className="num">{angle}°</span>
              </div>
              <div className="row small">
                <button onClick={() => assignPiece(piece, { grainAngle: 0 })}>↔ Across</button>
                <button onClick={() => assignPiece(piece, { grainAngle: 90 })}>↕ Up/down</button>
                <button onClick={() => assignPiece(piece, { grainAngle: 45 })}>⤢ 45°</button>
                <button onClick={() => assignPiece(piece, { grainAngle: defaultGrainAngle(pieceGlass) })}>Reset</button>
              </div>
              <p className="hint">The sheet layout turns this piece so its grain follows the sheet's grain.</p>
            </>
          )}
        </section>
      )}

      <Section id="glass-needed" title="Glass needed" openWhen={short > 0} note={short ? undefined : needs.size ? `${needs.size} kinds, enough of each` : 'nothing yet'} badge={short ? <span className="tab-badge todo">{short} short</span> : undefined}>
        {[...needs.entries()].map(([id, u]) => {
          const g = lib.get(id) ?? library.find((x) => familyOf(x) === id)!
          const owned = ownedArea(id)
          return (
            <div key={id} className="need-row">
              <Swatch glass={g} size={22} />
              <span className="grow">{g.name}</span>
              <span className={u.area > owned ? 'bad num' : 'num'}>
                {u.count} pc · {u.area.toFixed(1)} / {owned.toFixed(0)} sq in
              </span>
            </div>
          )
        })}
        {unassigned > 0 && (
          <p className="warn-text">
            {unassigned} piece{unassigned > 1 ? 's have' : ' has'} no glass yet: <PieceLinks pieces={pieces.filter((p) => !assigned.get(p.id)?.ready && !lib.has(assigned.get(p.id)?.glassId ?? ''))} />
          </p>
        )}
        {!usage.size && <p className="hint">Nothing assigned yet.</p>}
        <p className="hint">Area shown is finished piece area; the Sheets tab works out exactly what fits.</p>
        {needs.size > 0 && (
          <div className="btn-pair">
            <button onClick={() => setDialog('shopping')}>Shopping list…</button>
            <button onClick={() => setDialog('bigger')}>Bigger sheets…</button>
          </div>
        )}
      </Section>
      {showLib && <LibraryDialog onClose={() => setShowLib(false)} />}
      {dialog === 'bigger' && <BiggerSheetsDialog onClose={() => setDialog(null)} />}
      {dialog === 'ideas' && <ColourIdeas onClose={() => setDialog(null)} />}
      {dialog === 'shopping' && <ShoppingDialog onClose={() => setDialog(null)} />}
      <NextStep mode="glass" />
    </div>
  )
}
