import type { ReactNode } from 'react'
import { deleteChosen, useFace } from '../store/faces'
import { useStore, type Tool } from '../store/store'

/** What Shift and Alt do with each tool, for hands with no keyboard. */
const SHIFT: Partial<Record<Tool, string>> = { select: 'Add to selection', line: '15° steps', measure: '15° steps', shape: 'Even sides' }
const ALT: Partial<Record<Tool, string>> = { select: 'Pull free', pen: 'Sharp corner', shape: 'From the centre' }

/** Buttons over the canvas for what a mouse and keyboard would do with keys. */
export function TouchBar({ busy, onDone, turns, palm, onFingers }: { /** something is half drawn */ busy: boolean; onDone: () => void; /** there is a handle to turn the selection by */ turns: boolean; /** a stylus has been used, so fingers only move the view */ palm: boolean; onFingers: () => void }) {
  const tool = useStore((s) => s.tool)
  const held = useStore((s) => s.held)
  const selection = useStore((s) => s.selection)
  const face = useFace()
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
  if (turns)
    buttons.push(
      <button key="step" className={held.step ? 'active' : ''} aria-pressed={held.step} title="Turn in 15° steps with the round handle" onClick={() => set({ held: { ...held, step: !held.step } })}>
        15° turns
      </button>,
    )
  if (tool === 'select' && (selection.length || face))
    buttons.push(
      <button key="none" onClick={() => set({ selection: [] })}>
        Deselect
      </button>,
      <button key="delete" className="danger" onClick={deleteChosen}>
        {face ? 'Delete piece' : 'Delete'}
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
