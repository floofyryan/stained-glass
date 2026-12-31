import type { Piece } from '../geometry/regions'
import { bbox } from '../geometry/polygon'
import { useStore, type Mode } from '../store/store'

const MOST = 12

/** Go to a piece: its step, with the piece picked and in view. */
export function showPiece(p: Piece, mode?: Mode) {
  const st = useStore.getState()
  st.set({ ...(mode ? { mode } : {}), review: null, selectedPiece: p.id })
  const b = bbox(p.outer)
  st.focusOn((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1.6)
}

/** The numbers of the pieces a warning is about; click one to see it. */
export function PieceLinks({ pieces, mode }: { pieces: Piece[]; mode?: Mode }) {
  const picked = useStore((s) => s.selectedPiece)
  return (
    <span className="piece-links">
      {pieces.slice(0, MOST).map((p) => (
        <button key={p.id} className={p.id === picked ? 'on' : ''} onClick={() => showPiece(p, mode)} title={`Show piece ${p.number}`}>
          {p.number}
        </button>
      ))}
      {pieces.length > MOST && <span>and {pieces.length - MOST} more</span>}
    </span>
  )
}
