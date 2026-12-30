/**
 * Copper wire and tape laid on top of the glass: decoration, so it never divides
 * a piece. The lines are the same as lead lines, each with its material and size.
 */
import type { CopperKind, CopperLine, LeadLine, Pt } from '../model/types'
import { lineLength, nearestOnLine, flattenLine } from './bezier'
import { insidePanel, type Panel } from './outline'
import { clipLinesToPanel } from './shapes'

/** Sizes sold for this work, thickest first for wire (by gauge), narrowest first for tape. */
export const COPPER_SIZES: Record<CopperKind, { label: string; width: number }[]> = {
  wire: [
    { label: '12 gauge', width: 0.081 },
    { label: '14 gauge', width: 0.064 },
    { label: '16 gauge', width: 0.051 },
    { label: '18 gauge', width: 0.04 },
    { label: '20 gauge', width: 0.032 },
    { label: '22 gauge', width: 0.025 },
  ],
  tape: [
    { label: '1/8"', width: 1 / 8 },
    { label: '5/32"', width: 5 / 32 },
    { label: '3/16"', width: 3 / 16 },
    { label: '7/32"', width: 7 / 32 },
    { label: '1/4"', width: 1 / 4 },
    { label: '3/8"', width: 3 / 8 },
    { label: '1/2"', width: 1 / 2 },
  ],
}

/** “18 gauge” or “3/16"”; the plain measurement for a size that isn't in the list. */
export const copperSize = (kind: CopperKind, width: number) =>
  COPPER_SIZES[kind].find((s) => Math.abs(s.width - width) < 1e-4)?.label ?? `${Math.round(width * 1000) / 1000}"`

/** Do something made for lead lines to copper; every line keeps its own material and size. */
export const eachCopper = (copper: CopperLine[], fn: (lines: LeadLine[]) => LeadLine[]): CopperLine[] =>
  copper.flatMap((c) => fn([c]).map((l) => ({ ...l, kind: c.kind, width: c.width, ...(c.group ? { group: c.group } : {}) })))

/** Move copper with the design: every point goes through the same mapping. */
export const mapCopper = (copper: CopperLine[], f: (p: Pt) => Pt): CopperLine[] =>
  copper.map((c) => ({ ...c, p0: f(c.p0), p1: f(c.p1), ...(c.c1 && c.c2 ? { c1: f(c.c1), c2: f(c.c2) } : {}) }))

/** The parts of lines that lie on the glass. Unlike lead, copper may run along the edge itself. */
export function onGlass(lines: LeadLine[], panel: Panel, id: () => string): LeadLine[] {
  const off = (p: Pt) => !insidePanel(panel, p) && !panel.lines.some((l) => nearestOnLine(l, p).d < 1e-4)
  return lines.flatMap((l) => {
    const pts = flattenLine(l, 0.01)
    // a straight line can leave a hollow edge and come back, so look along it too
    const between = pts.slice(1).flatMap((b, i) => [0.25, 0.5, 0.75].map((t) => ({ x: pts[i].x + (b.x - pts[i].x) * t, y: pts[i].y + (b.y - pts[i].y) * t })))
    return [...pts, ...between].some(off) ? clipLinesToPanel([l], panel, 'inside', id) : [l]
  })
}

/** How much of each size the design uses, wire first. */
export function copperTotals(copper: CopperLine[], panel: Panel): { kind: CopperKind; width: number; length: number }[] {
  const out = new Map<string, { kind: CopperKind; width: number; length: number }>()
  for (const c of copper) {
    const key = `${c.kind}:${c.width.toFixed(4)}`
    const t = out.get(key) ?? { kind: c.kind, width: c.width, length: 0 }
    for (const l of onGlass([c], panel, () => '')) t.length += lineLength(l)
    out.set(key, t)
  }
  return [...out.values()].filter((t) => t.length > 1e-6).sort((a, b) => (a.kind === b.kind ? b.width - a.width : a.kind === 'wire' ? -1 : 1))
}

/** Tape first, so wire always lies over it. */
export const tapeFirst = (copper: CopperLine[]) => [...copper.filter((c) => c.kind === 'tape'), ...copper.filter((c) => c.kind === 'wire')]
