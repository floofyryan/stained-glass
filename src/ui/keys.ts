/** Where a key press belongs: to a box being typed in, or to the app's shortcuts. */

const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'])

/** Text boxes, where typing (and the browser's own undo) must be left alone. Ticks and sliders don't count. */
export function isTextBox(t: EventTarget | null): boolean {
  if (t instanceof HTMLInputElement) return !NOT_TEXT.has(t.type)
  return t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)
}

/** Anything that uses letter keys itself: text boxes and drop-down lists. */
export const takesLetters = (t: EventTarget | null): boolean => isTextBox(t) || t instanceof HTMLSelectElement

/** A button or tick reached with the Tab key: Space and Enter press it. (One only clicked with the mouse doesn't count.) */
export const pressedBySpace = (t: EventTarget | null): boolean => t instanceof HTMLElement && t.matches('button, a, summary, input, select') && t.matches(':focus-visible')

/** Worked with fingers: no Shift or Alt to hold. */
export const touch = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
