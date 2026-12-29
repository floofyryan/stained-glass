import type { ReactNode } from 'react'
import { deleteMatching } from '../store/joints'
import { useStore, type Tool } from '../store/store'

/** What Shift and Alt do with each tool, for hands with no keyboard. */
const SHIFT: Partial<Record<Tool, string>> = { select: 'Add to selection', line: '15° steps', measure: '15° steps', shape: 'Even sides' }
const ALT: Partial<Record<Tool, string>> = { select: 'Pull free', pen: 'Sharp corner', shape: 'From the centre' }

/** Buttons over the canvas for what a mouse and keyboard would do with keys. */
export function TouchBar({ busy, onDone, palm, onFingers }: { /** something is half drawn */ busy: boolean; onDone: () => void; /** a stylus has been used, so fingers only move the view */ palm: boolean; onFingers: () => void }) {
  const tool = useStore((s) => s.tool)
  const held = useStore((s) => s.held)
  const selection = useStore((s) => s.selection)
  const { set } = useStore.getState()
  const buttons: ReactNode[] = []
  if (busy)
    buttons.push(
      <button key="done" className="primary" onClick={onDone}>
        Done
      </button>,
    )
  if (SHIFT[tool])
    buttons.push(
      <button key="shift" className={held.shift ? 'active' : ''} aria-pressed={held.shift} onClick={() => set({ held: { ...held, shift: !held.shift } })}>
        {SHIFT[tool]}
      </button>,
    )
  if (ALT[tool])
    buttons.push(
      <button key="alt" className={held.alt ? 'active' : ''} aria-pressed={held.alt} onClick={() => set({ held: { ...held, alt: !held.alt } })}>
        {ALT[tool]}
      </button>,
    )
  if (tool === 'select' && selection.length)
    buttons.push(
      <button key="none" onClick={() => set({ selection: [] })}>
        Deselect
      </button>,
      <button key="delete" className="danger" onClick={() => deleteMatching(selection)}>
        Delete
      </button>,
    )
  if (palm)
    buttons.push(
      <button key="fingers" title="The stylus draws and fingers move the view" onClick={onFingers}>
        Draw with fingers too
      </button>,
    )
  return buttons.length ? <div className="touch-bar">{buttons}</div> : null
}
