import { useEffect, useMemo, useRef, useState } from 'react'
import { useModel } from '../../store/model'
import { OPERATORS } from './operators'

const KEYS: [string, [string, string][]][] = [
  ['View', [
    ['Drag (while editing: Alt-drag or middle-drag), or drag the axis ball', 'Turn the view'],
    ['Shift-drag or right-drag', 'Pan'],
    ['Scroll, pinch', 'Zoom'],
    ['Numpad 1 / 3 / 7 (Ctrl: opposite side)', 'Front / side / top'],
    ['Numpad 5', 'Perspective on or off'],
    ['Numpad . ', 'Frame the selection'],
    ['Home or F', 'Fit everything'],
    ['Shift + right-click', 'Put the 3D cursor on a face'],
    ['Alt+Z', 'X-ray: see and select through'],
    ['` (backquote)', 'Views pie (no number pad needed)'],
    ['Z', 'Shading pie'],
    ['T / N', 'Tool shelf / side panel'],
  ]],
  ['Menus', [
    ['Right-click (or W)', 'What you can do with the selection'],
    ['Shift+A', 'Add a shape at the 3D cursor'],
    ['Shift+S', 'Snap pie: cursor and selection'],
    ['F3', 'Search for a command (recent first)'],
    ['F9', 'Adjust last operation'],
    ['Shift+R', 'Repeat the last command'],
    ['H / Shift+H / Alt+H', 'Hide selected / hide the rest / show all'],
    ['Hold a pie key, point, let go', 'Pick from a pie quickly'],
  ]],
  ['Modes', [
    ['Tab', 'Object mode ⇄ Edit mode'],
    ['1 / 2 / 3 (Edit mode)', 'Select corners / edges / faces'],
    ['Q / D / X / P (Object mode)', 'Turn the view / draw lead / erase / paint glass'],
  ]],
  ['Select', [
    ['Click, Shift-click', 'Select, add or remove'],
    ['Drag in the view', 'Box select (Shift adds, Ctrl removes)'],
    ['Alt-click an edge', 'Edge loop (faces: a ring of faces)'],
    ['Ctrl-click', 'Select the shortest path to here'],
    ['Ctrl+Alt-click an edge', 'Edge ring'],
    ['A / Alt+A / Ctrl+I', 'All / none / invert'],
    ['L (pointer over it) / Ctrl+L', 'Select a connected part'],
    ['Ctrl + / Ctrl −', 'Grow / shrink the selection'],
    ['Shift+G', 'Faces like this one'],
  ]],
  ['Move', [
    ['G / R / S', 'Move / rotate / scale'],
    ['then X, Y or Z', 'Lock to that axis (again to unlock)'],
    ['then type a number', 'Exact inches, degrees or times'],
    ['Ctrl (hold) / Shift (hold)', 'Snap to 1/16" or 15° / move finely'],
    ['Click or Enter / right-click or Esc', 'Confirm / cancel'],
    ['Drag a coloured arrow', 'Move along that axis'],
    ['Move / Rotate / Scale tool', 'Drag what you press on'],
    ['O', 'Proportional editing (nearby corners follow)'],
    ['Wheel or PageUp/Down (while moving)', 'How far proportional reaches'],
  ]],
  ['Edit', [
    ['E', 'Extrude (then move or type a distance)'],
    ['I', 'Inset faces'],
    ['Ctrl+B / Ctrl+Shift+B', 'Bevel edges / corners'],
    ['Ctrl+R', 'Loop cut'],
    ['K', 'Knife'],
    ['J', 'Connect two corners across a face'],
    ['F / M', 'Fill a hole / merge corners'],
    ['X or Delete', 'Delete'],
    ['Shift+D', 'Duplicate and move'],
    ['Ctrl+E', 'Mark or clear seams'],
    ['Ctrl+T', 'Split into triangles'],
    ['Alt+N / Shift+N', 'Flip faces / point every face out'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo (while moving: cancel)'],
    ['F3', 'Search for a command'],
  ]],
]

export function HelpOverlay({ onClose }: { onClose: () => void }) {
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
        {KEYS.map(([title, rows]) => (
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
  const edit = useModel((s) => s.edit)
  useEffect(() => input.current?.focus(), [])
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    const ok = OPERATORS.filter((o) => (edit || !o.edit) && (!t || `${o.label} ${o.group} ${o.hint ?? ''}`.toLowerCase().includes(t)))
    // what you used last comes first
    const recent = readRecent()
    const rank = (id: string) => (recent.includes(id) ? recent.indexOf(id) : 99)
    return [...ok].sort((a, b) => rank(a.id) - rank(b.id)).slice(0, 12)
  }, [q, edit])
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
        {!list.length && <li className="muted">Nothing matches{edit ? '' : ' (more commands in Edit mode)'}.</li>}
      </ul>
    </div>
  )
}
