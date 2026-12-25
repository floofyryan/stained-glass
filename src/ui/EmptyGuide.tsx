import { useState } from 'react'
import { useStore } from '../store/store'

/** A short start guide on an empty panel: how to get the first lines down. Goes once anything is drawn. */
export function EmptyGuide() {
  const empty = useStore((s) => s.project.lines.length === 0 && !(s.project.traces ?? []).length)
  const is3d = useStore((s) => !!s.project.shape?.object)
  const [hidden, setHidden] = useState(false)
  if (!empty || hidden) return null
  const { set } = useStore.getState()
  return (
    <div className="empty-guide" role="note">
      <button className="link close" aria-label="Hide the guide" onClick={() => setHidden(true)}>
        ✕
      </button>
      <h3>{is3d ? 'Design each face' : 'Start your design'}</h3>
      <ol>
        <li>
          <b>Draw lead lines</b> across the {is3d ? 'faces' : 'panel'}: <kbd>L</kbd> straight, <kbd>C</kbd> curve, <kbd>P</kbd> pen for Bézier paths, <kbd>S</kbd> shapes. Ends snap together and to the edge.
        </li>
        <li>
          Or <button className="link" onClick={() => set({ tool: 'image' })}>trace a picture</button>: drop one on the canvas, or an SVG drawing to turn straight into lead.
        </li>
        <li>
          Every closed area becomes a numbered piece. Then follow the steps along the top: glass, check, seams, sheets, print.
        </li>
      </ol>
      <p className="hint">
        {is3d ? 'Turn on Symmetry › Faces to repeat each line on every matching face. ' : ''}
        Made a mistake? Every change is on the timeline below; click any step to go back to it.
      </p>
      {!is3d && (
        <button className="link" onClick={() => set({ projectsOpen: true })}>
          Or open a sample to see how one is put together
        </button>
      )}
    </div>
  )
}
