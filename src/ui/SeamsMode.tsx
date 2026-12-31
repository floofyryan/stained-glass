import { outlinePath, panelOf } from '../geometry/outline'
import { minAreaRect, shapeToSvgPath } from '../geometry/polygon'
import { polygonArea, seamGap } from '../geometry/seams'
import { fmtArea, fmtIn } from '../model/units'
import { useCutting, usePieces } from '../store/analysis'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { InchInput } from './InchInput'
import { PieceNumbers } from './layers'
import { NextStep } from './NextStep'
import { PieceLinks } from './PieceLinks'
import { matchingPieces, setSmallTape } from '../store/assign'
import { TapePicks } from './glassLayers'
import { TapeWidth } from './TapeWidth'
import { StructurePanel } from './StructurePanel'
import { AssemblySection } from './AssemblySection'

function SeamsOverlay() {
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const library = useStore((s) => s.library)
  const project = useStore((s) => s.project)
  const sel = useStore((s) => s.selectedPiece)
  const lib = new Map(library.map((g) => [g.id, g]))
  // nothing would be left of these once the seams are taken off
  const lost = new Set(cutting.filter((c) => c.collapsed).map((c) => c.pieceId))
  return (
    <g>
      {/* the seam itself: everything that is not glass */}
      <path d={outlinePath(panelOf(project.width, project.height, project.shape).lines)} className="seam-bg" />
      {cutting.map((c) => {
        const a = assigned.get(c.pieceId)
        const g = a?.glassId ? lib.get(a.glassId) : undefined
        if (c.collapsed) return null
        return <path key={c.pieceId} d={shapeToSvgPath(c.outline, c.holes)} fillRule="evenodd" fill={g?.color ?? '#efeae0'} className={`cut-piece ${c.pieceId === sel ? 'sel' : ''}`} />
      })}
      {pieces.map((p) => (
        <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} className={`finished-outline ${lost.has(p.id) ? 'lost' : ''} ${p.id === sel ? 'sel' : ''}`} />
      ))}
      <PieceNumbers pieces={pieces} highlight={sel} />
    </g>
  )
}

const FOIL_PRESETS = [
  { label: 'Tight foil 1/32"', v: 1 / 32 },
  { label: 'Loose foil 3/64"', v: 3 / 64 },
]
const CAME_PRESETS = [
  { label: 'Standard came heart 1/16"', v: 1 / 16 },
  { label: 'Thin heart 3/64"', v: 3 / 64 },
]

export function SeamsMode() {
  const project = useStore((s) => s.project)
  const sel = useStore((s) => s.selectedPiece)
  const { update, set } = useStore.getState()
  const { pieces, assigned } = usePieces()
  const cutting = useCutting()
  const s = project.seams
  const setSeams = (patch: Partial<typeof s>) => update((p) => ({ ...p, seams: { ...p.seams, ...patch } }))
  const gap = seamGap(s)
  const finishedArea = pieces.reduce((t, p) => t + p.area, 0)
  const cutArea = cutting.reduce((t, c) => t + (c.collapsed ? 0 : polygonArea(c)), 0)
  const collapsed = cutting.filter((c) => c.collapsed)
  const piece = pieces.find((p) => p.id === sel)
  const cut = cutting.find((c) => c.pieceId === sel)
  const dims = (pts: { x: number; y: number }[]) => {
    const r = minAreaRect(pts)
    return `${fmtIn(Math.max(r.width, r.height), 32)} × ${fmtIn(Math.min(r.width, r.height), 32)}`
  }

  return (
    <>
      <Canvas
        onPieceClick={(pid) => {
          const hit = pieces.find((p) => p.id === pid)
          if (useStore.getState().pickTape && hit) return setSmallTape(matchingPieces(hit, pieces), !assigned.get(hit.id)?.smallTape)
          set({ selectedPiece: pid })
        }}
      >
        <SeamsOverlay />
        <TapePicks />
      </Canvas>
      <div className="side-panel">
        <section>
          <h3>Seam method</h3>
          <div className="seg">
            <button className={s.method === 'foil' ? 'active' : ''} onClick={() => setSeams({ method: 'foil' })}>
              Copper foil
            </button>
            <button className={s.method === 'came' ? 'active' : ''} onClick={() => setSeams({ method: 'came' })}>
              Lead came
            </button>
          </div>
          {s.method === 'foil' ? (
            <>
              <TapeWidth />
              <div className="row">
                <label>Glass gap</label>
                <InchInput value={s.foilGap} min={0} max={0.5} denominator={64} onChange={(v) => setSeams({ foilGap: v })} />
              </div>
              <div className="row small">
                {FOIL_PRESETS.map((p) => (
                  <button key={p.label} onClick={() => setSeams({ foilGap: p.v })}>
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="hint">Space between neighbouring pieces of glass for foil and solder.</p>
            </>
          ) : (
            <>
              <div className="row">
                <label>Heart</label>
                <InchInput value={s.cameHeart} min={0} max={0.5} denominator={64} onChange={(v) => setSeams({ cameHeart: v })} />
              </div>
              <div className="row small">
                {CAME_PRESETS.map((p) => (
                  <button key={p.label} onClick={() => setSeams({ cameHeart: p.v })}>
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="hint">The heart of the came sits between neighbouring pieces, so the glass stops that far apart.</p>
            </>
          )}
          <div className="row">
            <label>Border</label>
            <InchInput value={s.borderInset} min={0} max={1} denominator={64} onChange={(v) => setSeams({ borderInset: v })} />
          </div>
          <p className="hint">
            How far the glass stops short of the finished outside edge, for the border came or zinc channel. Usually the channel's heart thickness.
          </p>
        </section>
        <section>
          <h3>Result</h3>
          <p className="stat">
            Finished panel stays <b>{fmtIn(project.width)} × {fmtIn(project.height)}</b>
          </p>
          <p className="stat">
            Pieces shrink by {fmtIn(gap / 2, 64)} along each seam and {fmtIn(s.borderInset, 64)} along the outside edge.
          </p>
          <p className="stat">
            Glass to cut {fmtArea(cutArea)} <span className="num">(finished {fmtArea(finishedArea)})</span>
          </p>
          {collapsed.length > 0 && (
            <p className="bad">
              {collapsed.length} piece{collapsed.length > 1 ? 's are' : ' is'} too small to survive the seam allowance: <PieceLinks pieces={pieces.filter((p) => collapsed.some((c) => c.pieceId === p.id))} />
            </p>
          )}
          <p className="hint">Coloured shapes are the glass you cut. Thin lines show the finished outlines. Zoom in to see the gaps.</p>
        </section>
        {project.shape?.object && <AssemblySection object={project.shape.object} />}
        <StructurePanel />
        {piece && cut && (
          <section>
            <h3>Piece {piece.number}</h3>
            <p className="stat">Finished {dims(piece.outer)}</p>
            {!cut.collapsed && <p className="stat">Cut {dims(cut.outline)}</p>}
            <p className="stat num">
              {fmtArea(piece.area)} → {cut.collapsed ? 'nothing left' : fmtArea(polygonArea(cut))}
            </p>
          </section>
        )}
        <NextStep mode="seams" />
      </div>
    </>
  )
}
