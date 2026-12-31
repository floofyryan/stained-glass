import { useEffect, useMemo, useRef, useState } from 'react'
import { useModel } from '../../store/model'
import { comboText, KEYMAP, NAV_HELP, type KeyGroup } from './keymap'
import { OPERATORS } from './operators'

const GROUPS: KeyGroup[] = ['Draw', 'Form', 'Cut and join', 'Select', 'View', 'Everything else', 'Edit points']
/** Things done with the pointer, which aren't keys. */
const POINTER: [string, string][] = [
  ['Click, Shift-click', 'Pick, add or remove'],
  ['Double-click', 'The whole part'],
  ['Alt-click an edge', 'The edges in line with it (faces: the ring)'],
  ['Ctrl-click', 'Everything on the way to it'],
  ['Double-click with Push/Pull', 'The same distance as last time'],
  ['Right-click', 'What you can do with it'],
]
const WHILE: [string, string][] = [
  ['0–9, then Enter', 'An exact size: 2, 1 1/2, 3/8 or 10mm'],
  ['Tab', 'Pulling: join, cut, intersect, separate. Drawing: the next size'],
  ['Ctrl', 'Pulling a face: keep the seam. Rectangle: from the middle'],
  ['Shift', 'Finer steps. Before drawing: stay on this face'],
  ['Arrow keys', 'Drawing: keep straight. Circle: more or fewer sides'],
  ['X, Y, Z', 'Moving: only that way'],
  ['Enter / Esc', 'Done / cancel'],
]

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  const nav = useModel((s) => s.nav)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== '?') return
      e.stopPropagation()
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [onClose])
  const rows: [string, [string, string][]][] = [
    ['Look around', NAV_HELP[nav]],
    ['Pick', POINTER],
    ['While drawing, pulling or moving', WHILE],
    ...GROUPS.map((g): [string, [string, string][]] => [g, KEYMAP.filter((x) => x.group === g).map((x) => [x.keys.slice(0, 2).map(comboText).join(' or '), x.label])]),
  ]
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="model-overlay" role="dialog" aria-label="Keys for the Model step">
      <div className="overlay-head">
        <b>Keys</b>
        <button className="link" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="key-cols">
        {rows.map(([title, rows]) => (
          <div key={title}>
            <h4>{title}</h4>
            <dl>
              {rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  )
}

const RECENT = 'gs-model-recent'
function readRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]')
  } catch {
    return []
  }
}
function writeRecent(id: string) {
  try {
    localStorage.setItem(RECENT, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 8)))
  } catch {
    /* not remembered */
  }
}

/** F3: find any command by name and run it. */
export function OpSearch({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    const ok = OPERATORS.filter((o) => (!t || `${o.label} ${o.group} ${o.hint ?? ''}`.toLowerCase().includes(t)))
    // what you used last comes first
    const recent = readRecent()
    const rank = (id: string) => (recent.includes(id) ? recent.indexOf(id) : 99)
    return [...ok].sort((a, b) => rank(a.id) - rank(b.id)).slice(0, 12)
  }, [q])
  const run = (k: number) => {
    const o = list[k]
    if (!o) return
    onClose()
    writeRecent(o.id)
    o.run()
  }
  return (
    <div className="model-overlay search" role="dialog" aria-label="Search commands">
      <input
        ref={input}
        value={q}
        placeholder="Search commands…"
        aria-label="Search commands"
        onChange={(e) => {
          setQ(e.target.value)
          setI(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowDown') setI(Math.min(list.length - 1, i + 1))
          else if (e.key === 'ArrowUp') setI(Math.max(0, i - 1))
          else if (e.key === 'Enter') run(i)
          else return
          e.preventDefault()
        }}
      />
      <ul role="listbox">
        {list.map((o, k) => (
          <li key={o.id} role="option" aria-selected={k === i} className={k === i ? 'active' : ''} onMouseEnter={() => setI(k)} onClick={() => run(k)}>
            <span>
              {o.label}
              {!q && readRecent().includes(o.id) && <span className="muted"> · recent</span>}
            </span>
            <span className="muted">
              {o.group}
              {o.key ? ` · ${o.key}` : ''}
            </span>
          </li>
        ))}
        {!list.length && <li className="muted">Nothing matches.</li>}
      </ul>
    </div>
  )
}
