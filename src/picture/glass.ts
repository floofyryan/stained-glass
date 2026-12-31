import type { GlassSheet } from '../model/types'
import { deltaE, labOfHex, type Lab } from './color'

/** The glass whose colour is closest, out of what there is any of. `off` is how far out it looks: over 25 is a different colour. */
export function closestGlass(want: Lab, library: GlassSheet[]): { glass: GlassSheet; off: number } | null {
  let best: { glass: GlassSheet; off: number } | null = null
  for (const glass of library) {
    if (glass.quantity < 1) continue
    const off = deltaE(want, labOfHex(glass.color))
    // of two the same colour, the bigger sheet
    const near = best && Math.abs(off - best.off) < 0.5
    if (!best || (near ? glass.width * glass.height > best.glass.width * best.glass.height : off < best.off)) best = { glass, off }
  }
  return best
}
