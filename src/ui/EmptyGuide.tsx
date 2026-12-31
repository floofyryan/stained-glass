import { useEffect, useState } from 'react'
import { useStore } from '../store/store'
import { choosePicture } from './dropIn'

/** A short start guide on an empty panel: how to get the first lines down. Goes once anything is drawn. */
export function EmptyGuide() {
  const empty = useStore((s) => s.project.lines.length === 0 && !(s.project.traces ?? []).length)
  const is3d = useStore((s) => !!s.project.shape?.object)
  const writing = useStore((s) => s.tool === 'text')
  const [hidden, setHidden] = useState(false)
  // it makes way as soon as you start on the canvas
  useEffect(() => {
    if (!empty || hidden) return
    const on = (e: PointerEvent) => (e.target as Element | null)?.closest?.('.canvas') && setHidden(true)
    window.addEventListener('pointerdown', on)
    return () => window.removeEventListener('pointerdown', on)
  }, [empty, hidden])
  // the text tool says what to do itself, and shows the words where this would be
  if (!empty || hidden || writing) return null
  const { set } = useStore.getState()
  return (
    <div className="empty-guide" role="note">
      <button className="link close" aria-label="Hide the guide" onClick={() => setHidden(true)}>
        ✕
      </button>
      <h3>{is3d ? 'Design each face' : 'Start your design'}</h3>
      <ol>
        <li>
          <b>Click to start a line</b>, then click where it ends. Ends snap to other lines and to the edge.
        </li>
        <li>
          Lines that meet make <b>pieces</b>. Each one gets a number, ready for its glass.
        </li>
        <li>
          Got a picture? <b>Drop it here</b>, or{' '}
          <button className="link" onClick={choosePicture}>
            choose one
          </button>
          , to turn it into a design or trace over it.
        </li>
      </ol>
      <p className="hint">{is3d ? 'Lines repeat on every matching face: see Symmetry on the right. ' : ''}Changed your mind? Undo takes back any step.</p>
      {!is3d && (
        <button className="link" onClick={() => set({ projectsOpen: true })}>
          Or open a sample to see how one is put together
        </button>
      )}
    </div>
  )
}
