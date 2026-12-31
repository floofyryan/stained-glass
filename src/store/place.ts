/** Placing basic shapes and bought glass. */
import { boxOf, sizeBy } from '../geometry/arrange'
import { seamGap } from '../geometry/seams'
import { transformLine } from '../geometry/shapes'
import { boughtClip, boughtName, type BoughtSpec } from '../model/bought'
import type { Starter } from '../model/starters'
import type { Pt } from '../model/types'
import { pieceAt } from '../geometry/regions'
import { detect } from './analysis'
import { placeClip } from './arrange'
import { useStore } from './store'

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
    },
    spot((b.maxX - b.minX) * k, (b.maxY - b.minY) * k),
    `Placed ${s.name.toLowerCase()}`,
  )
}

export function placeBought(spec: BoughtSpec) {
  placeClip(boughtClip(spec, seamGap(useStore.getState().project.seams)), spot(spec.width, spec.height), `Placed ${boughtName(spec)}`)
}
