/** The line at the foot of the drawing: what the tool in hand does next. */
import { FITTINGS, fittingSize } from '../geometry/fittings'
import type { FittingKind } from '../model/types'
import type { AccessoryTool, Tool } from '../store/store'

export type HintFor = {
  tool: Tool | AccessoryTool
  /** a finger or stylus rather than a mouse and keyboard */
  touch: boolean
  /** drawing copper, not lead */
  copper: boolean
  /** something is half drawn: a line waiting for its end, or a curve for its bend */
  started: 'line' | 'bend' | null
  /** dragging out a box to select by */
  box: boolean
  /** several lines are selected, with a frame round them */
  framed: boolean
  /** a whole piece is picked */
  piece: boolean
  selected: boolean
  symmetry: boolean
  /** the shape is drawn from its middle */
  centred: boolean
  pictures: boolean
  erasing: boolean
  /** there is text ready to put down */
  words: boolean
  fitting: { kind: FittingKind; sizes: Partial<Record<FittingKind, number>> }
}

const FREE = 'Ctrl = no snapping'

/** What each tool does, for fingers. */
const touchHint = (h: HintFor): string => {
  switch (h.tool) {
    case 'select':
      return h.copper ? 'Drag copper or hardware to move it' : 'Drag a line, corner or piece to move it'
    case 'line':
      return 'Drag to draw a line, or tap each end'
    case 'curve':
      return 'Drag from end to end, then drag to bend it'
    case 'pen':
      return 'Tap for a corner, or drag for a curve'
    case 'shape':
      return 'Drag out the shape'
    case 'pan':
      return 'Drag to move the view'
    case 'image':
      return h.pictures ? 'Drag a picture to move it, or its corner to resize it' : 'Add a picture from the panel'
    case 'fill':
      return 'Tap a piece to fill it'
    case 'measure':
      return 'Drag between two points'
    case 'paint':
      return h.erasing ? 'Drag over a painted line to rub it out' : 'Drag to paint · tap for a dot'
    case 'text':
      return h.words ? 'Tap where the text should go' : 'Type your words in the panel first'
    case 'fitting':
      return `Tap ${where(h)} · drag one to move it`
  }
}

const where = ({ fitting: { kind, sizes } }: HintFor) => {
  const f = FITTINGS[kind]
  return `${f.edge ? 'an edge' : 'the glass'} to add a ${fittingSize(kind, sizes[kind] ?? f.start)} ${f.label.toLowerCase()}`
}

const mouseHint = (h: HintFor): string | null => {
  const too = h.symmetry ? ', matching lines too' : ''
  switch (h.tool) {
    case 'select':
      if (h.box) return 'Drag right to select what is wholly inside the box, or left to select everything it touches'
      if (h.piece && !h.selected) return `Drag to move this piece · Delete removes it · ${FREE}`
      if (!h.selected) return h.copper ? `Drag copper or hardware to move it · drag a box to select · ${FREE}` : 'Drag a piece, line or corner to move it · drag from the background to select'
      if (h.framed) return `Drag to move${too} · corners resize (Shift = stretch) · top handle turns${h.piece ? ' · Delete removes it · double-click for all joined' : ' (Shift = 15° steps)'}`
      return h.copper ? `Drag to move${too} · Alt-drag to pull it free · Delete removes it · ${FREE}` : `Drag to move${too} · Alt-drag to pull it free · U to disconnect · ${FREE}`
    case 'paint':
      return h.erasing ? 'Click or drag over a painted line to rub it out' : 'Drag to paint a line · click for a dot · Shift = straight'
    case 'measure':
      return h.started ? 'Click the second point · Shift = 15° steps' : 'Click two points to measure between them · Esc to clear'
    case 'fill':
      return 'Click a piece to fill it · choose the pattern and its size on the right'
    case 'shape':
      return h.centred ? 'Drag out from the centre · Shift = 15° steps' : 'Drag corner to corner · Shift = square or circle · Alt = from the centre'
    case 'image':
      return h.pictures ? 'Drag a picture to move it, or its corner to resize it' : 'Drop or paste a picture here to turn it into a design or trace over it, or an SVG drawing to turn into lines'
    case 'pen':
      return h.started ? 'Click or drag the next point · Alt-drag for a sharp bend · Enter to finish' : 'Click for a corner, or drag for a curve'
    case 'curve':
      return !h.started ? 'Click to start a curve' : h.started === 'bend' ? 'Move to bend it, then click' : 'Click where the curve ends · Esc to stop'
    case 'line':
      return h.started ? `Click where it ends · type a length, like 3 1/2 · Shift = 15° steps · ${FREE} · Esc to stop` : 'Click to start a line'
    case 'text':
      return h.words ? 'Click where the text should go' : 'Type your words in the panel first'
    case 'fitting':
      return `Click ${where(h)} · drag one to move it`
    case 'pan':
      return null
  }
}

export const toolHint = (h: HintFor) => (h.touch ? `${touchHint(h)}${h.tool === 'select' || h.tool === 'pan' ? ' · two fingers zoom' : ''}` : mouseHint(h))
