/**
 * Blender's ways of finding things, for the Model step: a menu bar (View,
 * Select, Add, Mesh), the right-click menu, Shift+A to add a shape, pie menus
 * (` for views, Shift+S to snap, Z for shading), and the tool shelf.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { primitive, PRIMITIVES, type PrimitiveName } from '../../mesh/shapes'
import { commitMesh, currentMesh, useModel, type EditTool, type PopupKind } from '../../store/model'
import { useStore } from '../../store/store'
import { addMeshAt, OPERATORS, opById, viewKey } from './operators'

export type MenuItem = { label: string; key?: string; run: () => void; checked?: boolean; disabled?: boolean; hint?: string } | { heading: string } | 'sep'

const md = () => useModel.getState()
const op = (id: string): MenuItem => {
  const o = opById(id)
  return { label: o.label, key: o.key, run: o.run, hint: o.hint }
}
const ops = (...ids: string[]) => ids.map(op)

/** Add a shape at the 3D cursor, joined to the model (Shift+A). */
export function addShape(name: PrimitiveName) {
  const m = currentMesh()
  if (!m) return
  const r = addMeshAt(m, primitive(name), md().cursor3d)
  if (commitMesh(r.mesh, `Add ${PRIMITIVES[name].toLowerCase()}`)) md().set({ sel: r.sel, lastOp: null, edit: true, selectMode: 'face' })
}
const openSurface = () => {
  md().set({ panelOpen: true })
  window.dispatchEvent(new Event('gs-open-surface'))
}

export function addItems(): MenuItem[] {
  return [
    { heading: 'Add at the 3D cursor' },
    ...(Object.keys(PRIMITIVES) as PrimitiveName[]).map((k) => ({ label: PRIMITIVES[k], run: () => addShape(k) })),
    'sep',
    { label: 'Surface from a curve…', run: openSurface, hint: 'Turned, twisted or geodesic shapes, in the side panel' },
  ]
}

export function viewItems(): MenuItem[] {
  const s = md()
  return [
    { label: 'Front', key: 'Numpad 1', run: () => viewKey('Numpad1') },
    { label: 'Back', key: 'Ctrl Numpad 1', run: () => viewKey('Numpad1', { ctrlKey: true }) },
    { label: 'Right', key: 'Numpad 3', run: () => viewKey('Numpad3') },
    { label: 'Left', key: 'Ctrl Numpad 3', run: () => viewKey('Numpad3', { ctrlKey: true }) },
    { label: 'Top', key: 'Numpad 7', run: () => viewKey('Numpad7') },
    { label: 'Bottom', key: 'Ctrl Numpad 7', run: () => viewKey('Numpad7', { ctrlKey: true }) },
    { label: 'Views pie', key: '`', run: () => s.set({ popup: { kind: 'pie-view', x: 300, y: 250 } }), hint: 'For laptops without a number pad' },
    'sep',
    { label: 'Frame selected', key: 'Numpad .', run: () => viewKey('NumpadDecimal') },
    { label: 'Frame all', key: 'Home', run: () => viewKey('Home') },
    { label: 'Perspective / orthographic', key: 'Numpad 5', run: () => viewKey('Numpad5') },
    'sep',
    { label: 'X-ray', key: 'Alt Z', checked: s.xray, run: () => s.set({ xray: !s.xray }) },
    { label: 'Tool shelf', key: 'T', checked: s.shelfOpen, run: () => s.set({ shelfOpen: !s.shelfOpen }) },
    { label: 'Side panel', key: 'N', checked: s.panelOpen, run: () => s.set({ panelOpen: !s.panelOpen }) },
    { label: 'Statistics', checked: s.statsOn, run: () => s.set({ statsOn: !s.statsOn }) },
    { label: 'Measurements', checked: s.measure, run: () => s.set({ measure: !s.measure }), hint: 'Edge lengths on the selection' },
    { label: 'Adjust last operation', key: 'F9', checked: s.redoOpen, run: () => s.set({ redoOpen: true, redoPing: Date.now() }) },
    'sep',
    { label: 'All keys', key: '?', run: () => s.set({ helpOpen: true }) },
    { label: 'Search commands', key: 'F3', run: () => s.set({ searchOpen: true }) },
    { label: 'Quick start', run: () => window.dispatchEvent(new Event('gs-model-intro')) },
  ]
}

export function selectItems(): MenuItem[] {
  return [
    ...ops('select-all', 'select-none', 'select-invert'),
    'sep',
    ...ops('select-more', 'select-less', 'select-linked', 'select-similar', 'select-loop', 'select-ring'),
    'sep',
    ...ops('select-open', 'select-seams', 'select-bent', 'select-big'),
  ]
}

export function meshItems(edit: boolean): MenuItem[] {
  if (!edit)
    return [
      { heading: 'Transform' },
      ...ops('move', 'rotate', 'scale'),
      { heading: 'Snap' },
      ...ops('cursor-to-selected', 'cursor-origin', 'sel-to-floor'),
      { heading: 'Shape' },
      ...ops('mirror', 'array-radial', 'array-line', 'recalc'),
      { heading: 'Live (copies follow your edits)' },
      ...ops('live-mirror', 'live-radial', 'live-linear', 'keep-half', 'keep-slice', 'apply-live'),
      { heading: 'Glass' },
      ...ops('planarize', 'tri-bent'),
    ]
  const group = (g: string) => OPERATORS.filter((o) => o.group === g && o.edit).map((o) => op(o.id))
  return [
    { heading: 'Transform' },
    ...ops('move', 'rotate', 'scale'),
    { heading: 'Faces' },
    ...group('Faces'),
    { heading: 'Edges' },
    ...group('Edges'),
    { heading: 'Corners' },
    ...group('Corners'),
    { heading: 'Snap' },
    ...ops('cursor-to-selected', 'sel-to-cursor', 'cursor-origin'),
    { heading: 'Show' },
    ...ops('hide', 'hide-others', 'reveal'),
    { heading: 'Clean up' },
    ...ops('recalc', 'merge-dist', 'delete'),
    { heading: 'Glass' },
    ...ops('planarize', 'flatten', 'tri-bent'),
  ]
}

/** What the right-click menu offers: what makes sense for what's selected. */
export function contextItems(): MenuItem[] {
  const s = md()
  if (!s.edit)
    return [
      { heading: 'Object' },
      ...ops('move', 'rotate', 'scale'),
      'sep',
      { label: 'Edit the shape', key: 'Tab', run: () => s.set({ edit: true }) },
      ...ops('cursor-to-selected', 'sel-to-floor', 'mirror', 'array-radial', 'planarize'),
    ]
  if (s.selectMode === 'vert')
    return [{ heading: 'Corners' }, ...ops('move', 'rotate', 'scale'), 'sep', ...ops('merge', 'merge-cursor', 'connect', 'bevel-verts', 'fill', 'dissolve-verts', 'extrude'), 'sep', ...ops('select-linked', 'cursor-to-selected', 'delete')]
  if (s.selectMode === 'edge')
    return [{ heading: 'Edges' }, ...ops('move', 'rotate', 'scale'), 'sep', ...ops('extrude', 'bevel', 'loopcut', 'bridge', 'fill', 'seam', 'unseam', 'dissolve-edges'), 'sep', ...ops('select-loop', 'select-ring', 'delete')]
  return [{ heading: 'Faces' }, ...ops('move', 'rotate', 'scale'), 'sep', ...ops('extrude', 'inset', 'subdivide', 'triangulate', 'dissolve-faces', 'duplicate', 'flip', 'flatten'), 'sep', ...ops('select-linked', 'select-similar', 'delete')]
}

/** A list of commands; Up/Down and Enter work, Esc closes. */
function MenuList({ items, onDone, style, label }: { items: MenuItem[]; onDone: () => void; style?: React.CSSProperties; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [])
  const keys = (e: React.KeyboardEvent) => {
    const bs = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const i = bs.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') bs[(i + 1) % bs.length]?.focus()
    else if (e.key === 'ArrowUp') bs[(i - 1 + bs.length) % bs.length]?.focus()
    else if (e.key === 'Escape') onDone()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className="menu-list" role="menu" aria-label={label} ref={ref} style={style} onKeyDown={keys}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <hr key={i} />
        ) : 'heading' in it ? (
          <div key={i} className="menu-heading" role="presentation">
            {it.heading}
          </div>
        ) : (
          <button
            key={i}
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked}
            disabled={it.disabled}
            title={it.hint}
            onClick={() => {
              onDone()
              it.run()
            }}
          >
            <span className="menu-check" aria-hidden>
              {it.checked ? '✓' : ''}
            </span>
            <span className="menu-label">{it.label}</span>
            {it.key && <kbd>{it.key}</kbd>}
          </button>
        ),
      )}
    </div>
  )
}

/** The header's menu bar. Once one menu is open, pointing at another opens it. */
export function MenuBar() {
  const edit = useModel((s) => s.edit)
  const [open, setOpen] = useState<number | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open === null) return
    const close = (e: PointerEvent) => !bar.current?.contains(e.target as Node) && setOpen(null)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  const menus: { label: string; items: () => MenuItem[] }[] = [
    { label: 'View', items: viewItems },
    ...(edit ? [{ label: 'Select', items: selectItems }] : []),
    { label: 'Add', items: addItems },
    { label: edit ? 'Mesh' : 'Object', items: () => meshItems(edit) },
  ]
  return (
    <div className="menu-bar" role="menubar" aria-label="Model menus" ref={bar}>
      {menus.map((m, i) => (
        <div key={m.label} className="menu-top">
          <button role="menuitem" aria-haspopup="menu" aria-expanded={open === i} className={open === i ? 'active' : ''} onClick={() => setOpen(open === i ? null : i)} onPointerEnter={() => open !== null && setOpen(i)}>
            {m.label}
          </button>
          {open === i && <MenuList items={m.items()} label={m.label} onDone={() => setOpen(null)} />}
        </div>
      ))}
    </div>
  )
}

type PieItem = { label: string; key?: string; run: () => void; active?: boolean }

function pieItems(kind: PopupKind): { title: string; items: PieItem[]; hold: string } {
  const s = md()
  const st = useStore.getState()
  if (kind === 'pie-view')
    // Blender's order: left, right, bottom, top, then the corners
    return {
      title: 'View',
      hold: 'Backquote',
      items: [
        { label: 'Left', run: () => viewKey('Numpad3', { ctrlKey: true }) },
        { label: 'Right', run: () => viewKey('Numpad3') },
        { label: 'Bottom', run: () => viewKey('Numpad7', { ctrlKey: true }) },
        { label: 'Top', run: () => viewKey('Numpad7') },
        { label: 'Front', run: () => viewKey('Numpad1') },
        { label: 'Back', run: () => viewKey('Numpad1', { ctrlKey: true }) },
        { label: 'Frame selected', run: () => viewKey('NumpadDecimal') },
        { label: 'Frame all', run: () => viewKey('Home') },
      ],
    }
  if (kind === 'pie-snap')
    return {
      title: 'Snap',
      hold: 'KeyS',
      items: [
        { label: 'Cursor to selection', run: opById('cursor-to-selected').run },
        { label: 'Selection to cursor', run: opById('sel-to-cursor').run },
        { label: 'Stand on the floor', run: opById('sel-to-floor').run },
        { label: 'Cursor to the floor middle', run: opById('cursor-origin').run },
      ],
    }
  return {
    title: 'Shading',
    hold: 'KeyZ',
    items: [
      { label: 'Solid', active: !s.xray, run: () => s.set({ xray: false }) },
      { label: 'X-ray', active: s.xray, run: () => s.set({ xray: true }) },
      { label: 'Perspective / orthographic', run: () => viewKey('Numpad5') },
      { label: st.seamLetters ? 'Hide seam letters' : 'Show seam letters', run: () => st.set({ seamLetters: !st.seamLetters }) },
    ],
  }
}

// directions for up to eight items: left, right, down, up, then the corners
const PIE_ANGLES = [180, 0, 90, 270, 225, 315, 135, 45]

/** A Blender pie: point toward an item and click, or hold the key, point and let go. */
function Pie({ kind, x, y, onDone }: { kind: PopupKind; x: number; y: number; onDone: () => void }) {
  const { title, items, hold } = useMemo(() => pieItems(kind), [kind])
  const [hot, setHot] = useState<number | null>(null)
  const opened = useRef(performance.now())
  const host = useRef<HTMLDivElement>(null)
  const hotRef = useRef<number | null>(null)
  hotRef.current = hot
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = host.current?.parentElement?.getBoundingClientRect()
      if (!r) return
      const dx = e.clientX - r.left - x, dy = e.clientY - r.top - y
      if (Math.hypot(dx, dy) < 30) return setHot(null)
      const a = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360
      let best = 0
      let bd = 999
      items.forEach((_, i) => {
        const d = Math.abs(((a - PIE_ANGLES[i] + 540) % 360) - 180)
        if (d < bd) (bd = d), (best = i)
      })
      setHot(best)
    }
    const up = (e: KeyboardEvent) => {
      // held and let go over an item: run it
      if (e.code === hold && performance.now() - opened.current > 300 && hotRef.current !== null) {
        onDone()
        items[hotRef.current].run()
      }
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        onDone()
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('keyup', up)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('keyup', up)
      window.removeEventListener('keydown', key, true)
    }
  }, [items, hold, x, y, onDone])
  const R = 105
  return (
    <div className="pie" ref={host} style={{ left: x, top: y }} role="menu" aria-label={`${title} pie menu`}>
      <div className="pie-centre" aria-hidden>
        {title}
      </div>
      {items.map((it, i) => {
        const a = (PIE_ANGLES[i] * Math.PI) / 180
        return (
          <button
            key={it.label}
            role="menuitem"
            className={`pie-item ${hot === i ? 'hot' : ''} ${it.active ? 'on' : ''}`}
            style={{ left: Math.cos(a) * R, top: Math.sin(a) * R * 0.8 }}
            onClick={() => {
              onDone()
              it.run()
            }}
          >
            {it.label}
          </button>
        )
      })}
    </div>
  )
}

/** Whatever menu is open over the view (right-click, Shift+A, a pie). */
export function ViewPopup({ w, h }: { w: number; h: number }) {
  const popup = useModel((s) => s.popup)
  const close = () => {
    md().set({ popup: null })
    document.querySelector<HTMLCanvasElement>('.model-viewport .viewer3d-canvas')?.focus()
  }
  if (!popup) return null
  const { kind } = popup
  if (kind.startsWith('pie')) {
    const x = Math.max(140, Math.min(w - 140, popup.x)), y = Math.max(110, Math.min(h - 110, popup.y))
    return (
      <div className="popup-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <Pie kind={kind} x={x} y={y} onDone={close} />
      </div>
    )
  }
  const items = kind === 'add' ? addItems() : contextItems()
  const left = Math.max(4, Math.min(w - 240, popup.x)), top = Math.max(4, Math.min(h - 40, popup.y))
  return (
    <div className="popup-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()} onContextMenu={(e) => e.preventDefault()}>
      <MenuList items={items} label={kind === 'add' ? 'Add' : 'Selection'} onDone={close} style={{ position: 'absolute', left, top, maxHeight: h - top - 8 }} />
    </div>
  )
}

// ---- the tool shelf ------------------------------------------------------

const I = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)
const ICONS: Record<EditTool, ReactNode> = {
  select: (
    <I>
      <rect x="3" y="3" width="13" height="13" strokeDasharray="2.5 2" />
      <path d="M12 12l8 3-3.5 1.5L15 20z" fill="currentColor" />
    </I>
  ),
  cursor: (
    <I>
      <circle cx="12" cy="12" r="6" strokeDasharray="3 2" />
      <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
    </I>
  ),
  move: (
    <I>
      <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
    </I>
  ),
  rotate: (
    <I>
      <path d="M19 12a7 7 0 1 1-2.1-5" />
      <path d="M17 3v4h-4" />
    </I>
  ),
  scale: (
    <I>
      <rect x="3" y="11" width="10" height="10" />
      <path d="M13 11l8-8M15 3h6v6" />
    </I>
  ),
  extrude: (
    <I>
      <path d="M4 15l8 4 8-4-8-4z" />
      <path d="M12 11V3M9 6l3-3 3 3" />
    </I>
  ),
  inset: (
    <I>
      <rect x="3" y="3" width="18" height="18" />
      <rect x="8" y="8" width="8" height="8" />
    </I>
  ),
  bevel: (
    <I>
      <path d="M3 21V3h12l6 6v12z" />
      <path d="M15 3v6h6" />
    </I>
  ),
  loopcut: (
    <I>
      <rect x="3" y="5" width="18" height="14" />
      <path d="M12 5v14" strokeDasharray="2.5 2" />
    </I>
  ),
  knife: (
    <I>
      <path d="M3 21l10-10M13 11l6-8 2 2-8 6" />
    </I>
  ),
}
const TOOL_INFO: Record<EditTool, [string, string, string]> = {
  select: ['Select', 'Esc', 'Click to select, drag a box around things'],
  cursor: ['3D cursor', 'Shift right-click', 'Click a face to put the 3D cursor there (new shapes go there)'],
  move: ['Move', 'G', 'Drag anything to move it; drag an arrow to move along it'],
  rotate: ['Rotate', 'R', 'Drag to turn the selection'],
  scale: ['Scale', 'S', 'Drag to make the selection bigger or smaller'],
  extrude: ['Extrude', 'E', 'Drag a face to pull it out with new sides'],
  inset: ['Inset', 'I', 'Drag a face to put a smaller face inside it'],
  bevel: ['Bevel', 'Ctrl B', 'Drag an edge to turn it into a narrow face'],
  loopcut: ['Loop cut', 'Ctrl R', 'Point at an edge and click to cut the ring of faces across it'],
  knife: ['Knife', 'K', 'Click points on face edges to cut; Enter to finish'],
}
const OBJECT_TOOLS: EditTool[] = ['select', 'cursor', 'move', 'rotate', 'scale']
const EDIT_TOOLS: EditTool[] = ['select', 'cursor', 'move', 'rotate', 'scale', 'extrude', 'inset', 'bevel', 'loopcut', 'knife']

export const toolName = (t: EditTool) => TOOL_INFO[t][0]

export function ToolShelf() {
  const edit = useModel((s) => s.edit)
  const tool = useModel((s) => s.tool)
  const list = edit ? EDIT_TOOLS : OBJECT_TOOLS
  return (
    <div className="tool-shelf" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {list.map((t, i) => (
        <button
          key={t}
          className={tool === t ? 'active' : ''}
          aria-pressed={tool === t}
          aria-label={`${TOOL_INFO[t][0]} (${TOOL_INFO[t][1]})`}
          data-tip-title={TOOL_INFO[t][0]}
          data-tip-key={TOOL_INFO[t][1]}
          data-tip={TOOL_INFO[t][2]}
          data-gap={i === 2 || i === 5 ? '' : undefined}
          onClick={() => {
            md().set({ tool: t, shelfTool: t })
            document.querySelector<HTMLCanvasElement>('.model-viewport .viewer3d-canvas')?.focus()
          }}
        >
          {ICONS[t]}
        </button>
      ))}
    </div>
  )
}

const INTRO_KEY = 'gs-model-intro-seen'

/** A first-time card with the few things you need. */
export function QuickStart() {
  const [show, setShow] = useState(() => {
    try {
      return !localStorage.getItem(INTRO_KEY)
    } catch {
      return false
    }
  })
  useEffect(() => {
    const on = () => setShow(true)
    window.addEventListener('gs-model-intro', on)
    return () => window.removeEventListener('gs-model-intro', on)
  }, [])
  if (!show) return null
  const done = () => {
    setShow(false)
    try {
      localStorage.setItem(INTRO_KEY, '1')
    } catch {
      /* shown again next time */
    }
  }
  return (
    <div className="quick-start" role="dialog" aria-label="Quick start">
      <h4>Quick start</h4>
      <ul>
        <li>
          <b>Look around:</b> drag with the middle button, or Alt + drag, or drag the axis ball. Scroll to zoom, Shift + drag to pan. <kbd>`</kbd> picks a view.
        </li>
        <li>
          <b>Change the shape:</b> double-click a face (or press <kbd>Tab</kbd> and click one), then drag it with the <b>Move</b> tool on the left (or press <kbd>G</kbd>).
        </li>
        <li>
          <b>What can I do?</b> Right-click for a menu of what fits what you’ve selected. <kbd>Shift A</kbd> adds a shape. <kbd>F3</kbd> finds any command.
        </li>
        <li>
          <b>Oops:</b> <kbd>Ctrl Z</kbd>. Every change is on the timeline below.
        </li>
      </ul>
      <button className="primary" onClick={done}>
        Got it
      </button>
    </div>
  )
}
