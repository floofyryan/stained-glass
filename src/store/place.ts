/** Placing ready-drawn shapes, letters and bought glass. */
import { boxOf, sizeBy } from '../geometry/arrange'
import { flattenLine } from '../geometry/bezier'
import { panelOf } from '../geometry/outline'
import { centroid, rayCast } from '../geometry/polygon'
import { seamGap } from '../geometry/seams'
import { applyAffine, transformLine } from '../geometry/shapes'
import { boughtClip, boughtName, type BoughtSpec } from '../model/bought'
import { edgesOf, lettering } from '../model/letters'
import type { Starter } from '../model/starters'
import type { LeadLine, Pt } from '../model/types'
import { pieceAt } from '../geometry/regions'
import { detect } from './analysis'
import { placeClip } from './arrange'
import { newLineId, useStore } from './store'

const middle = (): Pt => {
  const { width, height } = useStore.getState().project
  return { x: width / 2, y: height / 2 }
}

/** The middle, or if that is taken up by smaller pieces, the biggest piece there is. */
const spot = (w: number, h: number): Pt => {
  const p = useStore.getState().project
  const { pieces } = detect(p.width, p.height, p.lines, p.shape)
  const here = pieceAt(pieces, middle())
  if (!pieces.length || (here && here.area > w * h * 1.5 && !here.holes.length)) return middle()
  return pieces.reduce((a, b) => (b.area > a.area ? b : a)).label
}

/** At a little under half the panel's size; it can be resized once it is there. */
export function placeStarter(s: Starter) {
  const { width, height } = useStore.getState().project
  const b = boxOf(s.lines)
  const k = Math.min((width * 0.45) / (b.maxX - b.minX), (height * 0.45) / (b.maxY - b.minY))
  const m = sizeBy(k, k, { x: 0, y: 0 })
  placeClip(
    {
      lines: s.lines.map((l) => transformLine(l, m, l.id)),
      glass: [],
      paint: s.paint?.map((p) => ({ width: Math.max(1 / 32, Math.min(1 / 4, p.width * k)), pts: p.pts.map((q) => applyAffine(m, q)) })),
    },
    spot((b.maxX - b.minX) * k, (b.maxY - b.minY) * k),
    `Placed ${s.name.toLowerCase()}`,
  )
}

export function placeBought(spec: BoughtSpec) {
  placeClip(boughtClip(spec, seamGap(useStore.getState().project.seams)), spot(spec.width, spec.height), `Placed ${boughtName(spec)}`)
}

export type LetterChoice = { text: string; height: number; /** glass for the letters, and for what is behind them */ on?: string; off?: string; /** carry the lines above and below out to the next lead */ band: boolean }

/** Letters across the middle. They always read forwards, whatever the symmetry. */
export function placeLetters(c: LetterChoice) {
  const { project } = useStore.getState()
  const t = lettering(c.text, c.height)
  if (!t.width) return
  const at = middle()
  const shift = (p: Pt): Pt => ({ x: p.x - t.width / 2, y: p.y - t.height / 2 })
  const [on, off] = [t.on, t.off].map((ps) => ps.map((p) => p.map(shift)))
  const glass = [...on.map((p) => ({ seed: centroid(p), glassId: c.on })), ...off.map((p) => ({ seed: centroid(p), glassId: c.off }))].filter((g) => g.glassId)
  const extra: LeadLine[] = []
  if (c.band) {
    const panel = panelOf(project.width, project.height, project.shape)
    const lead = [...panel.lines, ...panel.folds, ...project.lines].map((l) => flattenLine(l, 0.002))
    for (const y of [-t.height / 2, t.height / 2])
      for (const side of [-1, 1]) {
        const from = { x: at.x + (side * t.width) / 2, y: at.y + y }
        const hit = rayCast(from, { x: side, y: 0 }, lead, 0.02)
        if (hit) extra.push({ id: newLineId(), p0: from, p1: hit.point })
      }
  }
  placeClip({ lines: edgesOf([...on, ...off], newLineId), glass }, at, `Placed “${c.text.trim().slice(0, 24)}”`, { alone: true, loose: !c.band, extra })
}
