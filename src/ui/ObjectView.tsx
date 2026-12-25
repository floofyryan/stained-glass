import { useMemo, useState } from 'react'
import { usePieces } from '../store/analysis'
import { useStore } from '../store/store'
import { Viewer3D, viewPieces } from './Viewer3D'

/** Floating 3D view of the object being designed, in its glass colours. */
export function ObjectView() {
  const object = useStore((s) => s.project.shape?.object)
  const open = useStore((s) => s.show3d)
  const library = useStore((s) => s.library)
  const { pieces, assigned } = usePieces()
  const [big, setBig] = useState(false)
  const vp = useMemo(() => {
    const lib = new Map(library.map((g) => [g.id, g]))
    return viewPieces(pieces, (id) => lib.get(assigned.get(id)?.glassId ?? '')?.color ?? null)
  }, [pieces, assigned, library])
  if (!object || !open) return null
  return (
    <div className={`object-view ${big ? 'big' : ''}`}>
      <div className="object-view-head">
        <span>3D view</span>
        <span className="head-actions">
          <button className="link" onClick={() => setBig(!big)}>
            {big ? 'Smaller' : 'Bigger'}
          </button>
          <button className="link" aria-label="Close 3D view" onClick={() => useStore.getState().set({ show3d: false })}>
            ✕
          </button>
        </span>
      </div>
      <Viewer3D object={object} pieces={vp} size={big ? 440 : 260} />
      <p className="hint">Drag to turn. Glass colours show as you assign them.</p>
    </div>
  )
}
