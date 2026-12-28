/** How small a piece may sensibly be, for the size of the panel it is in. */
import { defaultChecks } from '../model/defaults'
import type { CheckSettings } from '../model/types'
import type { Panel } from './outline'
import { area } from './polygon'

export type SizeLimits = Pick<CheckSettings, 'minArea' | 'minWidth'>

/** Panels up to this many inches square keep the usual limits. */
const USUAL_SIZE = 24

/**
 * Suggested smallest piece for a panel. Up to about 2 × 2 ft these are the usual
 * limits; above that the area grows in step with the panel's size (the side of a
 * square as big as it), and the width with the square root of that, so a piece
 * keeps its proportions. A 3D object goes by its largest face, not its flat layout.
 */
export function suggestedLimits(panel: Panel): SizeLimits {
  const usual = defaultChecks()
  const faces = panel.shape.object?.faces
  const sqIn = faces ? Math.max(0, ...faces.map((f) => area(f.net))) : panel.polys.reduce((t, p) => t + area(p), 0)
  const k = Math.max(1, Math.sqrt(sqIn) / USUAL_SIZE)
  return {
    minArea: Math.max(usual.minArea, Math.round(usual.minArea * k * 4) / 4),
    minWidth: Math.max(usual.minWidth, Math.round(usual.minWidth * Math.sqrt(k) * 16) / 16),
  }
}

export const sameLimits = (a: SizeLimits, b: SizeLimits) => Math.abs(a.minArea - b.minArea) < 1e-6 && Math.abs(a.minWidth - b.minWidth) < 1e-6

/** The size limits are the ones every project starts with (so nobody has chosen them for this one). */
export const usualLimits = (c: SizeLimits) => sameLimits(c, defaultChecks())
