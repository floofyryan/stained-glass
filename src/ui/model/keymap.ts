/**
 * Every key of the Model step, once. The keys themselves, the hints along the
 * bottom, the menus and the help sheet are all made from this list, so they
 * can't disagree.
 */
import type { NavPreset } from '../../store/model'

export type Combo = { code: string; ctrl?: boolean; shift?: boolean; alt?: boolean }
export type KeyDef = { id: string; label: string; group: KeyGroup; keys: Combo[]; /** only in the corner-by-corner tools' help */ points?: boolean }
export type KeyGroup = 'Draw' | 'Form' | 'Cut and join' | 'Select' | 'View' | 'Edit points' | 'Everything else'

const k = (code: string, mods = ''): Combo => ({ code, ...(mods.includes('c') ? { ctrl: true } : {}), ...(mods.includes('s') ? { shift: true } : {}), ...(mods.includes('a') ? { alt: true } : {}) })
const d = (id: string, label: string, group: KeyGroup, ...keys: Combo[]): KeyDef => ({ id, label, group, keys, ...(group === 'Edit points' ? { points: true } : {}) })

export const KEYMAP: KeyDef[] = [
  d('sketch', 'Draw on a face, square on', 'Draw', k('KeyD')),
  d('line', 'Line', 'Draw', k('KeyL')),
  d('curve', 'Smooth curve', 'Draw', k('KeyL', 's')),
  d('arc', 'Arc', 'Draw', k('KeyC', 's')),
  d('rect', 'Rectangle (R with nothing selected)', 'Draw', k('KeyR', 's')),
  d('circle', 'Circle or polygon', 'Draw', k('KeyC')),
  d('slot', 'Slot', 'Draw', k('KeyO', 's')),
  d('trim', 'Trim a drawn line', 'Draw', k('KeyT', 's')),
  d('pull', 'Push/Pull', 'Form', k('KeyQ'), k('KeyE')),
  d('move', 'Move', 'Form', k('KeyG')),
  d('rotate', 'Turn', 'Form', k('KeyR')),
  d('scale', 'Scale', 'Form', k('KeyS')),
  d('slice', 'Slice', 'Cut and join', k('KeyK')),
  d('border', 'Offset border', 'Cut and join', k('KeyI')),
  d('combine', 'Join, cut or intersect parts', 'Cut and join', k('KeyB')),
  d('bevel', 'Bevel edges', 'Cut and join', k('KeyB', 'c')),
  d('measure', 'Measure', 'Everything else', k('KeyM')),
  d('delete', 'Delete (faces: no glass there)', 'Cut and join', k('KeyX'), k('Delete')),
  d('filter-vert', 'Pick only corners (again: anything)', 'Select', k('Digit1')),
  d('filter-edge', 'Pick only edges', 'Select', k('Digit2')),
  d('filter-face', 'Pick only faces', 'Select', k('Digit3')),
  d('filter-body', 'Pick whole parts', 'Select', k('Digit4')),
  d('select-all', 'Select all', 'Select', k('KeyA')),
  d('select-none', 'Select none', 'Select', k('KeyA', 'a')),
  d('select-invert', 'Swap selected and not', 'Select', k('KeyI', 'c')),
  d('select-linked', 'Everything joined to it', 'Select', k('KeyL', 'c')),
  d('select-more', 'Grow the selection', 'Select', k('Equal', 'c'), k('NumpadAdd', 'c')),
  d('select-less', 'Shrink the selection', 'Select', k('Minus', 'c'), k('NumpadSubtract', 'c')),
  d('select-similar', 'Faces like this one', 'Select', k('KeyG', 's')),
  d('frame', 'Look straight at the selection', 'View', k('Period'), k('NumpadDecimal')),
  d('fit', 'Fit everything', 'View', k('Home')),
  d('views', 'Choose a view', 'View', k('Backquote')),
  d('front', 'Front (Ctrl: back)', 'View', k('Numpad1')),
  d('side', 'Side (Ctrl: other side)', 'View', k('Numpad3')),
  d('top', 'Top (Ctrl: bottom)', 'View', k('Numpad7')),
  d('ortho', 'Perspective on or off', 'View', k('Numpad5')),
  d('xray', 'See and select through', 'View', k('KeyZ', 'a')),
  d('shade', 'Shading', 'View', k('KeyZ')),
  d('hide', 'Hide selected', 'View', k('KeyH')),
  d('hide-others', 'Hide everything else', 'View', k('KeyH', 's')),
  d('reveal', 'Show hidden', 'View', k('KeyH', 'a')),
  d('panel', 'Side panel', 'View', k('KeyN')),
  d('shelf', 'Toolbar', 'View', k('KeyT')),
  d('design', 'Shape or Design', 'Everything else', k('Tab')),
  d('add', 'Add a ready-made shape', 'Everything else', k('KeyA', 's')),
  d('context', 'What can I do with this? (or right-click)', 'Everything else', k('KeyW')),
  d('search', 'Find a command', 'Everything else', k('F3')),
  d('repeat', 'Do the last thing again', 'Everything else', k('F4')),
  d('help', 'This list', 'Everything else', k('Slash', 's')),
  d('undo', 'Undo', 'Everything else', k('KeyZ', 'c')),
  d('redo', 'Redo', 'Everything else', k('KeyZ', 'cs')),
  d('bevel-verts', 'Bevel corners', 'Edit points', k('KeyB', 'cs')),
  d('loopcut', 'Loop cut', 'Edit points', k('KeyR', 'c')),
  d('knife', 'Knife', 'Edit points', k('KeyK', 's')),
  d('connect', 'Connect two corners', 'Edit points', k('KeyJ')),
  d('fill', 'Fill a hole', 'Edit points', k('KeyF')),
  d('merge', 'Merge corners', 'Edit points', k('KeyM', 'a')),
  d('duplicate', 'Duplicate', 'Edit points', k('KeyD', 's')),
  d('dissolve-edges', 'Dissolve edges', 'Edit points', k('KeyX', 'c')),
  d('seam', 'Mark or clear a pattern seam', 'Edit points', k('KeyE', 'c')),
  d('triangulate', 'Split into triangles', 'Edit points', k('KeyT', 'c')),
  d('flip', 'Flip faces', 'Edit points', k('KeyN', 'a')),
  d('recalc', 'Point every face out', 'Edit points', k('KeyN', 's')),
  d('prop', 'Proportional editing', 'Edit points', k('KeyO')),
  d('snap', 'Snap menu', 'Edit points', k('KeyS', 's')),
]
const byId = new Map(KEYMAP.map((x) => [x.id, x]))

const NAMES: Record<string, string> = { Backquote: '`', Period: '.', Slash: '/', Equal: '+', Minus: '−', NumpadDecimal: 'Numpad .', NumpadAdd: 'Numpad +', NumpadSubtract: 'Numpad −' }
export function comboText(c: Combo): string {
  if (c.code === 'Slash' && c.shift) return '?'
  const base = NAMES[c.code] ?? c.code.replace(/^Key|^Digit/, '').replace(/^Numpad(\d)/, 'Numpad $1')
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', base].filter(Boolean).join(' ')
}
/** The key for a command as shown in menus, or undefined. */
export const keyText = (id: string): string | undefined => {
  const x = byId.get(id)
  return x && comboText(x.keys[0])
}

type Ev = { code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }
const hits = (e: Ev, c: Combo) => e.code === c.code && (e.ctrlKey || e.metaKey) === !!c.ctrl && e.shiftKey === !!c.shift && e.altKey === !!c.alt
/** The command a key press means. */
export const commandFor = (e: Ev): string | null => KEYMAP.find((x) => x.keys.some((c) => hits(e, c)))?.id ?? null

/** How to look around, for each way of navigating. */
export const NAV_HINTS: Record<NavPreset, [string, string][]> = {
  mouse: [['Middle drag', 'orbit'], ['Right drag', 'pan'], ['Wheel', 'zoom']],
  trackpad: [['Two fingers', 'orbit'], ['Shift two fingers', 'pan'], ['Pinch', 'zoom']],
}
export const NAV_HELP: Record<NavPreset, [string, string][]> = {
  mouse: [['Middle-drag, Alt-drag or the axis ball', 'Orbit'], ['Right-drag or Shift + middle-drag', 'Pan'], ['Wheel', 'Zoom'], ['Drag from empty space', 'Select with a box']],
  trackpad: [['Two fingers, drag from empty space, or the axis ball', 'Orbit'], ['Shift + two fingers', 'Pan'], ['Pinch', 'Zoom'], ['Ctrl + drag from empty space', 'Select with a box']],
}
