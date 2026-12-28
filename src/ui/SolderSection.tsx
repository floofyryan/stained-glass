import { DEFAULT_SOLDER, SOLDER_FINISHES } from '../model/solder'
import { useStore } from '../store/store'
import { TapeWidth } from './TapeWidth'

/** See the design finished, with its solder (or lead came), in the colour you choose. */
export function SolderSection() {
  const on = useStore((s) => s.showSolder)
  const color = useStore((s) => s.project.solder ?? DEFAULT_SOLDER)
  const came = useStore((s) => s.project.seams.method === 'came')
  const { set, update } = useStore.getState()
  const what = came ? 'lead' : 'solder'
  const choose = (solder: string) => {
    if (solder !== color) update((p) => ({ ...p, solder }), { label: `${came ? 'Lead' : 'Solder'} colour`, kind: 'settings' })
  }
  const known = SOLDER_FINISHES.find((f) => f.color === color)
  return (
    <section>
      <label className="switch">
        <input type="checkbox" checked={on} onChange={(e) => set({ showSolder: e.target.checked })} />
        <span className="track" />
        Show the {what}
      </label>
      {on ? (
        <>
          <TapeWidth />
          <div className="swatch-row" role="group" aria-label={`${came ? 'Lead' : 'Solder'} colour`}>
            {SOLDER_FINISHES.map((f) => (
              <button key={f.name} className={`swatch ${f.color === color ? 'active' : ''}`} style={{ background: f.color }} title={f.name} aria-label={f.name} aria-pressed={f.color === color} onClick={() => choose(f.color)} />
            ))}
          </div>
          <div className="row">
            <span>{known?.name ?? 'Your own colour'}</span>
            {/* the colour is kept when the picker closes, so trying shades is one step to undo */}
            <input key={color} type="color" defaultValue={color} aria-label="Another colour" title="Another colour" onBlur={(e) => choose(e.target.value)} ref={(el) => {
              if (!el) return
              const done = () => choose(el.value)
              el.addEventListener('change', done)
              return () => el.removeEventListener('change', done)
            }} />
          </div>
          <p className="hint">How it looks finished, so numbers and grain arrows are hidden. The colour isn’t printed.</p>
        </>
      ) : (
        <p className="hint">See the design finished, in silver, black, copper or any colour.</p>
      )}
    </section>
  )
}
