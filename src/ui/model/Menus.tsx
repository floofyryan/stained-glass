/**
 * Ways of finding things in the Model step: the menu bar, the right-click menu,
 * Shift+A to add a shape, pie menus (` for views, Z for shading), and the toolbar.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { addShape as putShape } from '../../store/addShape'
import { primitive, PRIMITIVES, type PrimitiveName } from '../../mesh/shapes'
import { bodyIds } from '../../features/refs'
import { currentMesh, setNav, useModel, type EditTool, type Filter, type PopupKind } from '../../store/model'
import { openStep } from '../../store/session'
import { useStore } from '../../store/store'
import { command, partName, setLength, resizeWhole } from './formOps'
import { keyText, NAV_HINTS } from './keymap'
import { LengthPopup, SizePopup } from './OpCard'
import { OPERATORS, opById, viewKey } from './operators'

export type MenuItem = { label: string; key?: string; run: () => void; checked?: boolean; disabled?: boolean; hint?: string } | { heading: string } | 'sep'

const md = () => useModel.getState()
const op = (id: string): MenuItem => {
  const o = opById(id)
  return { label: o.label, key: o.key, run: o.run, hint: o.hint }
}
const ops = (...ids: string[]) => ids.map(op)

/** Add a shape on the selected face, or beside the model (Shift+A). */
export const addShape = (name: PrimitiveName) => putShape(primitive(name), PRIMITIVES[name], 'add')
const openSurface = () => {
  md().set({ panelOpen: true })
  window.dispatchEvent(new Event('gs-open-surface'))
}

export function addItems(): MenuItem[] {
  return [
    { heading: md().sel.faces.length === 1 ? 'Add on the selected face' : 'Add a shape' },
    ...(Object.keys(PRIMITIVES) as PrimitiveName[]).map((k) => ({ label: PRIMITIVES[k], run: () => addShape(k) })),
    'sep',
    { label: 'Surface from a curve…', run: openSurface, hint: 'Turned, twisted or geodesic shapes, in the side panel' },
  ]
}

export function viewItems(): MenuItem[] {
  const s = md()
  return [
    { label: 'Front', key: keyText('front'), run: () => viewKey('Numpad1') },
    { label: 'Side', key: keyText('side'), run: () => viewKey('Numpad3') },
    { label: 'Top', key: keyText('top'), run: () => viewKey('Numpad7') },
    { label: 'Straight at the selection', key: keyText('frame'), run: () => viewKey('Period') },
    { label: 'Fit everything', key: keyText('fit'), run: () => viewKey('Home') },
    { label: 'All views…', key: keyText('views'), run: () => command('views') },
    'sep',
    { label: 'See and select through', key: keyText('xray'), checked: s.xray, run: () => s.set({ xray: !s.xray }) },
    { label: 'Perspective on or off', key: keyText('ortho'), run: () => viewKey('Numpad5') },
    { label: 'Mark places with no glass', checked: s.gaps, run: () => s.set({ gaps: !s.gaps }) },
    { label: 'Lengths on the selection', checked: s.measure, run: () => s.set({ measure: !s.measure }), hint: 'Click a length to change it' },
    ...ops('hide', 'reveal'),
    'sep',
    { heading: 'Looking around with a' },
    { label: 'Mouse', checked: s.nav === 'mouse', run: () => setNav('mouse'), hint: NAV_HINTS.mouse.map((x) => x.join(': ')).join(' · ') },
    { label: 'Trackpad', checked: s.nav === 'trackpad', run: () => setNav('trackpad'), hint: NAV_HINTS.trackpad.map((x) => x.join(': ')).join(' · ') },
    'sep',
    { label: 'Toolbar', key: keyText('shelf'), checked: s.shelfOpen, run: () => s.set({ shelfOpen: !s.shelfOpen }) },
    { label: 'Side panel', key: keyText('panel'), checked: s.panelOpen, run: () => s.set({ panelOpen: !s.panelOpen }) },
    'sep',
    { label: 'All keys', key: keyText('help'), run: () => s.set({ helpOpen: true }) },
    { label: 'Find a command', key: keyText('search'), run: () => s.set({ searchOpen: true }) },
    { label: 'Show me how', run: () => window.dispatchEvent(new Event('gs-model-intro')) },
  ]
}

const FILTERS: [Filter, string][] = [['auto', 'Anything'], ['vert', 'Only corners'], ['edge', 'Only edges'], ['face', 'Only faces'], ['body', 'Whole parts']]
export const filterName = (f: Filter) => FILTERS.find(([x]) => x === f)![1]

export function selectItems(): MenuItem[] {
  const now = md().filter
  return [
    { heading: 'A click picks' },
    ...FILTERS.map(([f, label]): MenuItem => ({ label, checked: now === f, key: f === 'auto' ? undefined : keyText(`filter-${f}`), run: () => (f === 'auto' ? md().set({ filter: 'auto' }) : now !== f && command(`filter-${f}`)) })),
    'sep',
    ...ops('select-all', 'select-none', 'select-invert'),
    'sep',
    ...ops('select-more', 'select-less', 'select-linked', 'select-similar', 'select-loop', 'select-ring'),
    'sep',
    ...ops('select-open', 'select-seams', 'select-bent', 'select-big'),
  ]
}

/** Everything for making the shape, and the corner-by-corner tools under More. */
export function hardwareItems(): MenuItem[] {
  return [{ heading: 'Hang it' }, ...ops('hw-hanger', 'hw-chain'), { heading: 'Open and close it' }, ...ops('hw-door', 'hw-hinge', 'hw-clasp', 'hw-lock', 'hw-knob', 'hw-handle'), { heading: 'Stand it' }, ...ops('hw-foot')]
}
export function shapeItems(): MenuItem[] {
  const s = md()
  return [
    { heading: 'Draw' },
    ...ops('sketch', 'line', 'curve', 'arc', 'rect', 'circle', 'slot', 'guide', 'trim'),
    ...(s.regions.length || s.curves.length ? ops('sk-offset', 'sk-mirror', 'sk-mirror-up') : []),
    { heading: 'Form' },
    ...ops('pull', 'move', 'rotate', 'scale', 'loft', 'revolve'),
    { heading: 'Cut and join' },
    ...ops('slice', 'border', 'bevel', 'glass-cut', 'opening', 'no-glass', 'glass-back'),
    ...(currentMesh() && bodyIds(currentMesh()!).length > 1 ? ops('join', 'cut-away', 'overlap') : []),
    { heading: 'Repeat' },
    ...ops('mirror', 'array-radial', 'array-line'),
    'sep',
    ...ops('measure'),
  ]
}
export function moreItems(): MenuItem[] {
  const s = md()
  const group = (g: string) => OPERATORS.filter((o) => o.group === g && o.edit).map((o) => op(o.id))
  return [
    { label: 'Edit points', checked: s.points, run: () => setPoints(!s.points), hint: 'Tools for corners and edges in the toolbar' },
    { heading: 'Faces' },
    ...group('Faces'),
    { heading: 'Edges' },
    ...ops('knife'),
    ...group('Edges'),
    { heading: 'Corners' },
    ...group('Corners'),
    { heading: 'Glass' },
    ...ops('planarize', 'flatten', 'tri-bent', 'recalc'),
    { heading: '3D cursor' },
    ...ops('cursor-to-selected', 'sel-to-cursor', 'cursor-origin', 'sel-to-floor'),
  ]
}
export function setPoints(points: boolean) {
  md().set({ points, tool: 'select', shelfTool: 'select', edit: true, ...(points ? {} : { prop: false, xMirror: false }) })
}

/** What the right-click menu offers: what makes sense for what's selected. */
export function contextItems(): MenuItem[] {
  const s = md()
  const more: MenuItem[] = ['sep', { label: s.points ? 'Leave Edit points' : 'Edit points…', run: () => setPoints(!s.points) }]
  if (!s.edit) return [{ label: 'Change the shape', key: keyText('design'), run: () => s.set({ edit: true }) }]
  if (s.hw) return [{ heading: 'Hardware' }, { label: 'Remove it', key: keyText('delete'), run: () => command('delete') }]
  if (s.regions.length) return [{ heading: s.regions.length > 1 ? 'Drawn areas' : 'Drawn area' }, ...ops('pull', 'glass-cut', 'opening', 'to-lead', ...(s.regions.length === 2 ? ['loft'] : ['revolve'])), 'sep', ...ops('sk-offset', 'sk-mirror', 'sk-mirror-up'), { label: 'Change the drawing…', run: editDrawing }, { label: 'Delete the drawing', key: keyText('delete'), run: () => command('delete') }]
  if (s.curves.length) return [{ heading: 'Drawn line' }, { label: 'Lift into a ridge', key: keyText('pull'), run: () => command('pull') }, ...ops('glass-cut', 'to-lead'), 'sep', ...ops('sk-offset', 'sk-mirror', 'sk-mirror-up'), { label: 'Change the drawing…', run: editDrawing }, { label: 'Delete the drawing', key: keyText('delete'), run: () => command('delete') }]
  if (s.body !== null) return [{ heading: partName(s.body) }, ...ops('move', 'rotate', 'scale', 'sel-to-floor'), 'sep', ...(bodyIds(currentMesh()!).length > 1 ? ops('join', 'cut-away', 'overlap') : []), ...ops('mirror', 'array-radial', 'array-line', 'slice'), 'sep', { label: 'Delete this part', key: keyText('delete'), run: () => command('delete') }]
  if (!s.sel.verts.length) return [{ heading: 'Draw' }, ...ops('rect', 'circle', 'line', 'arc', 'curve', 'slot'), { label: 'Add a ready-made shape…', key: keyText('add'), run: () => command('add') }, 'sep', ...ops('slice', 'measure', 'select-all'), ...more]
  if (s.selectMode === 'vert') return [{ heading: 'Corners' }, ...ops('move', 'scale'), 'sep', ...ops('hw-hanger', 'hw-chain', 'hw-foot'), 'sep', ...ops('merge', 'connect', 'bevel-verts', 'fill', 'dissolve-verts'), 'sep', ...ops('select-linked', 'delete'), ...more]
  if (s.selectMode === 'edge') return [{ heading: 'Edges' }, ...ops('pull', 'bevel', 'move', 'rotate', 'scale'), 'sep', ...ops('hw-hinge', 'hw-clasp', 'hw-lock', 'hw-hanger', 'hw-chain'), 'sep', ...ops('loopcut', 'bridge', 'fill', 'seam', 'unseam', 'dissolve-edges'), 'sep', ...ops('select-loop', 'select-ring'), ...more]
  const open = currentMesh()?.faces.some((f) => f.open && s.sel.faces.includes(f.id))
  return [
    { heading: 'Faces' }, ...(open || s.sel.faces.length !== 1 ? [] : ops('sketch')), ...ops('pull', 'border', open ? 'glass-back' : 'no-glass', 'bevel'), 'sep', ...ops('move', 'rotate', 'scale'), 'sep', ...ops('mirror', 'array-radial', 'array-line'),
    'sep', ...ops('triangulate', 'dissolve-faces', 'flatten', 'select-similar'), ...(s.points ? ops('extrude', 'duplicate', 'subdivide', 'flip', 'delete') : []), ...more,
  ]
}
/** Open the card of the step that drew what's selected. */
function editDrawing() {
  const s = md()
  const key = s.curves[0] ?? s.regions[0]?.curves.find((c) => c !== 'edge')
  const step = useStore.getState().steps.find((x) => x.edit?.kind === 'feature' && x.edit.feature.key === key)
  if (step) openStep(step.id)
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
    ...(edit ? [{ label: 'Select', items: selectItems }, { label: 'Add', items: addItems }, { label: 'Shape', items: shapeItems }, { label: 'Hardware', items: hardwareItems }] : []),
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
        { label: 'Straight at it', run: () => viewKey('Period') },
        { label: 'Fit', run: () => viewKey('Home') },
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
  if (kind === 'length' && popup.edge)
    return (
      <div className="popup-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <LengthPopup edge={popup.edge} x={Math.max(4, Math.min(w - 230, popup.x - 100))} y={Math.max(4, Math.min(h - 130, popup.y + 12))} onDone={(len, end) => {
          close()
          if (len !== undefined && end) setLength(popup.edge!, len, end)
        }} />
      </div>
    )
  if (kind === 'size' && popup.axis !== undefined)
    return (
      <div className="popup-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <SizePopup axis={popup.axis} x={Math.max(4, Math.min(w - 230, popup.x - 100))} y={Math.max(4, Math.min(h - 80, popup.y + 12))} onDone={(v) => {
          close()
          if (v) resizeWhole(popup.axis!, v, 0)
        }} />
      </div>
    )
  const items = kind === 'add' ? addItems() : contextItems()
  // near the bottom the menu opens upwards, so all of it can be read
  const tall = Math.min(h - 16, items.length * 27 + 16)
  const left = Math.max(4, Math.min(w - 240, popup.x)), top = Math.max(4, Math.min(h - tall - 8, popup.y))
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
  line: (
    <I>
      <path d="M5 19L19 5" />
      <circle cx="4.5" cy="19.5" r="1.8" fill="currentColor" />
      <circle cx="19.5" cy="4.5" r="1.8" fill="currentColor" />
    </I>
  ),
  rect: (
    <I>
      <rect x="4" y="6" width="16" height="12" />
      <circle cx="4" cy="18" r="1.6" fill="currentColor" />
      <circle cx="20" cy="6" r="1.6" fill="currentColor" />
    </I>
  ),
  circle: (
    <I>
      <path d="M8.3 3.2h7.4l5.1 5.1v7.4l-5.1 5.1H8.3l-5.1-5.1V8.3z" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </I>
  ),
  pull: (
    <I>
      <path d="M4 16l8 4 8-4-8-4z" fill="currentColor" fillOpacity="0.25" />
      <path d="M12 13V3M8.5 6.5L12 3l3.5 3.5" />
    </I>
  ),
  slice: (
    <I>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M2 17L22 7" strokeDasharray="3 2" />
    </I>
  ),
  combine: (
    <I>
      <path d="M4 4h10v6h6v10H10v-6H4z" />
      <path d="M10 14v-4h4" strokeDasharray="2 2" />
    </I>
  ),
  measure: (
    <I>
      <path d="M3 16L16 3l5 5L8 21z" />
      <path d="M7 12l2 2M10 9l2 2M13 6l2 2" />
    </I>
  ),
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
  sketch: (
    <I>
      <path d="M3 8l9-4 9 4v9l-9 4-9-4z" />
      <path d="M8 15l6-6 2 2-6 6H8z" />
    </I>
  ),
  curve: (
    <I>
      <path d="M3 17c4-14 7-10 9-5s5 7 9-5" />
    </I>
  ),
  arc: (
    <I>
      <path d="M4 18a8 9 0 0 1 16 0" />
      <circle cx="4" cy="18" r="1.4" />
      <circle cx="20" cy="18" r="1.4" />
    </I>
  ),
  hardware: (
    <I>
      <circle cx="12" cy="8" r="5" />
      <path d="M12 13v3M6 20v-4h12v4" />
    </I>
  ),
  slot: (
    <I>
      <rect x="3" y="8" width="18" height="8" rx="4" />
    </I>
  ),
  trim: (
    <I>
      <path d="M12 3v18" />
      <path d="M3 12h6" />
      <path d="M15 12h6" strokeDasharray="2 2" />
    </I>
  ),
  knife: (
    <I>
      <path d="M3 21l10-10M13 11l6-8 2 2-8 6" />
    </I>
  ),
}
const TOOL_INFO: Record<EditTool, [string, string, string]> = {
  sketch: ['Draw on a face', 'sketch', 'Click a face. The view turns square to it, and what you draw stays on it.'],
  curve: ['Smooth curve', 'curve', 'Click points for it to pass through. Enter to finish; the first point closes it.'],
  arc: ['Arc', 'arc', 'Click its two ends, then how high it goes. ↑ ↓ change how many flat sections.'],
  hardware: ['Hardware', '', 'Hinges, clasps, locks, hangers, chain, knobs, handles and feet.'],
  slot: ['Slot', 'slot', 'Click the middle of each round end, then how wide.'],
  trim: ['Trim', 'trim', 'Click a part of a drawn line to take it away, as far as the next line.'],
  select: ['Select', 'Esc', 'Click a face, edge, corner or drawing. Double-click for the whole part.'],
  line: ['Line', 'line', 'Click points on a face. Across a face, it divides it; lift it for a ridge.'],
  rect: ['Rectangle', 'rect', 'Click two corners on a face or the floor, or type 6 Tab 4.'],
  circle: ['Circle or polygon', 'circle', 'Click the middle, then how wide. ↑ ↓ change the sides.'],
  pull: ['Push/Pull', 'pull', 'Drag a face or drawn area: out to add, in to cut. Drag an edge to move it. Reaching another part joins them.'],
  move: ['Move', 'move', 'Drag anything to move it, or an arrow to move along it.'],
  rotate: ['Turn', 'rotate', 'Drag to turn what’s selected.'],
  scale: ['Scale', 'scale', 'Drag to make what’s selected bigger or smaller.'],
  slice: ['Slice', 'slice', 'Click two points to cut straight through: the glass only, or into two parts.'],
  inset: ['Offset border', 'border', 'Drag a face to put a border inside it.'],
  combine: ['Join, cut or intersect', 'combine', 'Click one part, then the other.'],
  measure: ['Measure', 'measure', 'Click two corners, edges or faces.'],
  bevel: ['Bevel', 'bevel', 'Drag an edge to cut the corner off, or a face for every edge round it. Shift-click picks more edges; ↑ ↓ make it rounder.'],
  cursor: ['3D cursor', '', 'Click a face to put the 3D cursor there.'],
  extrude: ['Extrude freely', '', 'Drag a face to give it new sides, without joining or cutting.'],
  loopcut: ['Loop cut', 'loopcut', 'Point at an edge and click to cut the ring of faces across it.'],
  knife: ['Knife', 'knife', 'Click points on face edges to cut; Enter to finish.'],
}
const TOOLS: EditTool[][] = [['select'], ['sketch', 'line', 'rect', 'circle'], ['pull', 'move', 'rotate', 'scale'], ['bevel', 'slice', 'inset', 'combine'], ['measure']]
const POINT_TOOLS: EditTool[] = ['extrude', 'loopcut', 'knife', 'cursor']
const keyOf = (t: EditTool) => (t === 'select' ? 'Esc' : (keyText(TOOL_INFO[t][1]) ?? ''))

export const toolName = (t: EditTool) => TOOL_INFO[t][0]
export const toolHelp = (t: EditTool) => TOOL_INFO[t][2]

const SKETCH_TOOLS: EditTool[] = ['line', 'curve', 'arc', 'rect', 'circle', 'slot', 'trim', 'select']
/** Along the top while drawing on a face: everything to draw with, and the way out. */
export function SketchBar({ name }: { name: string }) {
  const tool = useModel((s) => s.tool)
  return (
    <div className="sketch-bar" role="toolbar" aria-label="Drawing on a face">
      <span className="sketch-on">Drawing on {name}</span>
      {SKETCH_TOOLS.map((t) => (
        <button key={t} className={tool === t ? 'active' : ''} aria-pressed={tool === t} title={`${TOOL_INFO[t][2]}${keyOf(t) ? ` (${keyOf(t)})` : ''}`} onClick={() => (t === 'select' ? md().set({ tool: 'select', shelfTool: 'select', hints: [], status: '' }) : command(t))}>
          {ICONS[t]}
          <span>{t === 'select' ? 'Pick' : t === 'circle' ? 'Circle' : t === 'curve' ? 'Curve' : TOOL_INFO[t][0]}</span>
        </button>
      ))}
      <button className="primary" title={`Go back to the shape (${keyText('sketch')})`} onClick={() => command('sketch-done')}>
        Finish
      </button>
    </div>
  )
}

export function ToolShelf() {
  const tool = useModel((s) => s.tool)
  const points = useModel((s) => s.points)
  const [more, setMore] = useState(false)
  const [hw, setHw] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!more && !hw) return
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && (setMore(false), setHw(false))
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [more, hw])
  const button = (t: EditTool, gap: boolean) => (
    <button
      key={t}
      className={tool === t ? 'active' : ''}
      aria-pressed={tool === t}
      aria-label={`${TOOL_INFO[t][0]}${keyOf(t) ? ` (${keyOf(t)})` : ''}`}
      data-tip-title={TOOL_INFO[t][0]}
      data-tip-key={keyOf(t) || undefined}
      data-tip={TOOL_INFO[t][2]}
      data-gap={gap ? '' : undefined}
      onClick={() => {
        // with something selected these start at once on it from the keys; from the toolbar they wait for a drag
        if (t === 'sketch') return command('sketch')
        md().set({ tool: t, shelfTool: t, session: null, preview: null, hints: [], status: '' })
        document.querySelector<HTMLCanvasElement>('.model-viewport .viewer3d-canvas')?.focus()
      }}
    >
      {ICONS[t]}
    </button>
  )
  return (
    <div className="tool-shelf" role="toolbar" aria-label="Tools" aria-orientation="vertical" ref={box}>
      {TOOLS.flatMap((g, i) => g.map((t, k) => button(t, i > 0 && k === 0)))}
      {points && POINT_TOOLS.map((t, k) => button(t, k === 0))}
      <button className={tool === 'hardware' ? 'active' : ''} aria-haspopup="menu" aria-expanded={hw} aria-label="Hardware" data-tip-title={hw ? undefined : 'Hardware'} data-tip={hw ? undefined : TOOL_INFO.hardware[2]} onClick={() => (setMore(false), setHw(!hw))}>
        {ICONS.hardware}
      </button>
      {hw && <MenuList items={hardwareItems()} label="Hardware" onDone={() => setHw(false)} style={{ position: 'absolute', left: '100%', top: 'auto', bottom: 0, marginLeft: 6, width: 200, height: 'max-content' }} />}
      <button data-gap="" className={`more ${points ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={more} aria-label="More tools" data-tip-title="More" data-tip="Tools for single corners and edges" onClick={() => (setHw(false), setMore(!more))}>
        ⋯
      </button>
      {more && <MenuList items={moreItems()} label="More tools" onDone={() => setMore(false)} style={{ position: 'absolute', left: '100%', top: 'auto', bottom: 0, marginLeft: 6, width: 230, height: 'max-content', maxHeight: 460, overflowY: 'auto' }} />}
    </div>
  )
}
