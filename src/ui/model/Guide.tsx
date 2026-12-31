/** Show me how: a small card that walks through a first shape, and ticks off each part as you do it. */
import { useEffect, useState } from 'react'
import type { Feature } from '../../features/types'
import { setNav, useModel, type NavPreset } from '../../store/model'
import { useStore } from '../../store/store'
import { NAV_HINTS } from './keymap'

const INTRO_KEY = 'gs-model-intro-seen'
type Part = { say: string; how: string; done: (f: Feature[]) => boolean }

const FROM_NOTHING: Part[] = [
  { say: 'Draw a rectangle on the floor', how: 'Choose Rectangle on the left and click two corners.', done: (f) => f.some((x) => x.kind === 'sketch') },
  { say: 'Pull it up into a box', how: 'Drag the orange arrow upward.', done: (f) => f.some((x) => x.kind === 'pull' && !!x.regions?.length) },
  { say: 'Draw a window on the front', how: 'Click a side of the box, press “Draw on it”, and click two corners.', done: (f) => f.filter((x) => x.kind === 'sketch').length > 1 },
  { say: 'Push the window in', how: 'Press Finish at the top, then drag the arrow into the box: in cuts, out adds.', done: (f) => f.filter((x) => x.kind === 'pull').length > 1 },
]
const FROM_SHAPE: Part[] = [
  { say: 'Make it taller', how: 'Click the top face, then drag the orange arrow upward.', done: (f) => f.some((x) => x.kind === 'pull' && !!x.faces?.length) },
  { say: 'Draw a rectangle on one side', how: 'Click a side, press “Draw on it”, and click two corners.', done: (f) => f.some((x) => x.kind === 'sketch') },
  { say: 'Push it in or pull it out', how: 'Press Finish at the top, then drag the arrow: in cuts, out adds.', done: (f) => f.some((x) => x.kind === 'pull' && !!x.regions?.length) },
]

export function Guide({ empty }: { empty: boolean }) {
  const nav = useModel((s) => s.nav)
  const steps = useStore((s) => s.steps)
  const cursor = useStore((s) => s.cursor)
  const [show, setShow] = useState(() => {
    try {
      return !localStorage.getItem(INTRO_KEY)
    } catch {
      return false
    }
  })
  // counted from when the card opened, so it can be used on any project
  const [from, setFrom] = useState(0)
  const [parts, setParts] = useState(empty ? FROM_NOTHING : FROM_SHAPE)
  useEffect(() => {
    const on = () => {
      setFrom(useStore.getState().cursor)
      setParts(empty ? FROM_NOTHING : FROM_SHAPE)
      setShow(true)
    }
    window.addEventListener('gs-model-intro', on)
    return () => window.removeEventListener('gs-model-intro', on)
  }, [empty])
  if (!show) return null
  const close = () => {
    setShow(false)
    try {
      localStorage.setItem(INTRO_KEY, '1')
    } catch {
      /* shown again next time */
    }
  }
  const made = steps.slice(from, cursor).flatMap((s) => (s.edit?.kind === 'feature' ? [s.edit.feature] : []))
  const at = parts.findIndex((p) => !p.done(made))
  return (
    <div className="quick-start" role="dialog" aria-label="Show me how">
      <h4>{at < 0 ? 'That’s all it takes' : 'Your first shape'}</h4>
      {at < 0 ? (
        <p>Every step is on the timeline below. Click one to change its size, and everything after it follows. When the shape is right, choose Design to draw the lead and pick glass.</p>
      ) : (
        <ol>
          {parts.map((p, i) => (
            <li key={p.say} className={i < at ? 'done' : i === at ? 'now' : ''}>
              <b>{p.say}</b>
              {i === at && <span>{p.how}</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="row small">
        <label>
          Look around with a{' '}
          <select value={nav} onChange={(e) => setNav(e.target.value as NavPreset)}>
            <option value="mouse">mouse</option>
            <option value="trackpad">trackpad</option>
          </select>
        </label>
      </div>
      <p className="hint">{NAV_HINTS[nav].map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>
      <button className={at < 0 ? 'primary' : 'link'} onClick={close}>
        {at < 0 ? 'Done' : 'Close'}
      </button>
    </div>
  )
}
