import type { Tool } from '../store/store'

/** What a finger does with each tool. */
const TOUCH_HINT: Record<Tool, string> = {
  select: 'Drag a piece, line or corner to move it · drag from the background to select',
  line: 'Drag to draw a line, or tap each end',
  curve: 'Drag from end to end, then drag to bend it',
  pen: 'Tap for a corner, or drag to pull out handles',
  shape: 'Drag out the shape',
  pan: 'Drag to move the view',
  image: 'Drag a picture to move it, or its corner to resize',
  fill: 'Tap a piece to fill it',
  measure: 'Drag between two points',
  paint: 'Drag to paint · tap for a dot',
}
export const touchHint = (t: Tool) => `${TOUCH_HINT[t]} · two fingers move and zoom`
