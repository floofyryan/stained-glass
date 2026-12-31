import { usePieces } from '../store/analysis'
import { assignPiece, matchingPieces, setSmallTape } from '../store/assign'
import { useStore } from '../store/store'
import { Canvas } from './Canvas'
import { GlassFills } from './glassLayers'
import { GlassPanel } from './GlassPanel'

export function GlassMode() {
  const { pieces, assigned } = usePieces()
  const active = useStore((s) => s.activeGlass)
  const selectedPiece = useStore((s) => s.selectedPiece)
  const { set } = useStore.getState()
  return (
    <>
      <Canvas
        onPieceClick={(pid, _p, mods) => {
          const piece = pieces.find((p) => p.id === pid)
          if (!piece) return set({ selectedPiece: null })
          if (useStore.getState().pickTape) return setSmallTape(matchingPieces(piece, pieces), !assigned.get(piece.id)?.smallTape)
          if (mods.shift) return set({ activeGlass: assigned.get(piece.id)?.glassId ?? null, selectedPiece: pid })
          if (active === '') assignPiece(piece, { glassId: undefined })
          else if (active) assignPiece(piece, { glassId: active })
          set({ selectedPiece: pid })
        }}
      >
        <GlassFills highlight={selectedPiece} />
      </Canvas>
      <GlassPanel />
    </>
  )
}
