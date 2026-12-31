/** Themes, and a second window for a second screen. */
import { useState } from 'react'
import { flush } from '../store/persist'
import { LOOKS, setLook, useLook } from '../store/look'
import { beSecond, canLink, SECOND_VIEWS, secondHash, useWindows, type SecondView } from '../store/windows'
import { Modal } from './Modal'
import { hosted } from './save'

/** This window stops being one to design in and follows the other. */
async function follow(view: SecondView) {
  await flush()
  beSecond(view)
}

export function DisplayDialog({ onClose }: { onClose: () => void }) {
  const choice = useLook((s) => s.choice)
  const followers = useWindows((s) => s.followers)
  const other = useWindows((s) => s.other)
  const [blocked, setBlocked] = useState(false)
  const openSecond = (v: SecondView) => {
    // (a name of its own for each, so asking twice brings the first one forward)
    const w = window.open(location.href.split('#')[0] + secondHash(v), `glass-studio-${v}`, 'popup,width=1100,height=820')
    setBlocked(!w)
    w?.focus()
  }
  return (
    <Modal title="Display" onClose={onClose}>
      <h3>Theme</h3>
      <div className="looks" role="radiogroup" aria-label="Theme">
        {LOOKS.map((l) => (
          <button key={l.id} role="radio" aria-checked={choice === l.id} className={choice === l.id ? 'active' : ''} onClick={() => setLook(l.id)}>
            <span className="look-pic" style={{ background: l.colors[0] }} aria-hidden>
              <i style={{ background: '#fff' }} />
              <i style={{ background: l.colors[1] }}>
                <b style={{ background: l.colors[2] }} />
                <b style={{ background: l.colors[3] }} />
              </i>
            </span>
            {l.name}
          </button>
        ))}
      </div>
      <label className="row">
        <input type="checkbox" checked={choice === 'auto'} onChange={(e) => setLook(e.target.checked ? 'auto' : 'paper')} />
        <span>Match my computer: Paper by day, Night when it’s set to dark</span>
      </label>
      <p className="hint">Themes change the app only. Your design, its glass and what you print stay the same.</p>

      <h3>Second window</h3>
      {!canLink() ? (
        <p>This browser can’t link two windows. A current Chrome, Edge, Firefox or Safari can.</p>
      ) : other ? (
        <>
          <p>“{other}” is open in another window. This one can follow it and show:</p>
          <ViewButtons onPick={(v) => void follow(v).then(onClose)} />
        </>
      ) : (
        <>
          <p>Design here while a window on your other screen shows the pieces laid out. It keeps up as you draw.</p>
          {hosted || blocked ? (
            <ol className="second-steps">
              <li>Open this page again in a new browser window, using the same link.</li>
              <li>That window will notice this one and ask what to show. Choose Glass sheets or Paper.</li>
              <li>Drag it to your other screen.</li>
            </ol>
          ) : (
            <ViewButtons onPick={openSecond} />
          )}
          {followers > 0 && <p className="ok-note">{followers === 1 ? 'A second window is' : `${followers} windows are`} following this one.</p>}
        </>
      )}
    </Modal>
  )
}

function ViewButtons({ onPick }: { onPick: (v: SecondView) => void }) {
  return (
    <div className="view-buttons">
      {SECOND_VIEWS.map((v) => (
        <button key={v.mode} onClick={() => onPick(v.mode)}>
          <strong>{v.label}</strong>
          <span>{v.hint}</span>
        </button>
      ))}
    </div>
  )
}

/** Opened a second time: offer to be the second screen, before the two save over each other. */
export function OtherWindow() {
  const other = useWindows((s) => s.other)
  // the window that was here first has nothing to ask
  const late = useWindows((s) => s.late)
  const [no, setNo] = useState(false)
  if (!other || no || !late) return null
  return (
    <div className="other-window" role="dialog" aria-label="Glass Studio is open in another window">
      <button className="close" onClick={() => setNo(true)} aria-label="Close">
        ✕
      </button>
      <strong>“{other}” is already open in another window</strong>
      <p>Use this window as a second screen that follows it?</p>
      <div className="other-actions">
        <button className="primary" onClick={() => void follow('layout')}>
          Show glass sheets
        </button>
        <button onClick={() => void follow('print')}>Show paper</button>
        <button className="link" onClick={() => setNo(true)}>
          No, work separately
        </button>
      </div>
    </div>
  )
}
