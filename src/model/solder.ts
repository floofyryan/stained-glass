/** The metal between the pieces, as it looks when the panel is finished. */
import { mix } from './glass'

/** Usual finishes: bare solder, or solder darkened or coloured with patina. */
export const SOLDER_FINISHES = [
  { name: 'Silver', color: '#b9bcc0' },
  { name: 'Pewter', color: '#7d8084' },
  { name: 'Black patina', color: '#2d2c2e' },
  { name: 'Copper patina', color: '#a8613a' },
  { name: 'Antique brass', color: '#97793f' },
  { name: 'Gold', color: '#cfa03a' },
] as const

export const DEFAULT_SOLDER: string = SOLDER_FINISHES[0].color

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

/** A rounded bead of solder: its shaded edge, its body and the light along its top. Lit from behind it is mostly in shadow. */
export function beadColors(color: string, lit = false): { edge: string; body: string; sheen: string } {
  const c = lit ? mix(color, '#000000', 0.5) : color
  return { edge: mix(c, '#000000', 0.45), body: c, sheen: mix(c, '#ffffff', lit ? 0.18 : 0.5) }
}
