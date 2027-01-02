/**
 * My workshop: the tools you have and what you can make with them. It belongs to
 * you and not to a project, so most of it is used everywhere at once; seams and
 * sheet settings are where a new project starts from.
 */
import { COPPER_SIZES } from '../geometry/copper'
import { defaultChecks, defaultLayout, defaultSeams } from './defaults'
import type { CheckSettings, CopperKind, LayoutSettings, Project, SeamSettings } from './types'

/** The biggest something can be, in inches; either way round. */
export type SizeLimit = { width: number; height: number }

export type PrintSettings = { paper: string; overlap: number; glassNames: boolean; grain: boolean; tint: boolean }

export type Workshop = {
  /** jigs that hold two panels at one angle while you solder: the angles inside the joint, in degrees, smallest first */
  jigs: number[]
  /** a jig that can be set to any angle in a range */
  adjustable: { from: number; to: number } | null
  /** how far off a joint can be and still sit in a fixed jig, in degrees */
  play: number
  /** the biggest piece of glass you can cut and handle; null for no limit but your sheets */
  maxPiece: SizeLimit | null
  /** what counts as a problem, in every project that hasn't limits of its own */
  checks: CheckSettings
  /** a ring, band or wire saw, which cuts the inside curves and corners that scoring can't */
  saw: boolean
  /** the tightest joint you can get an iron into, in degrees */
  minJoint: number
  /** the biggest flat panel your bench takes */
  maxPanel: SizeLimit | null
  /** the copper sizes you have */
  copper: Record<CopperKind, number[]>
  print: PrintSettings
  /** what new projects start with */
  seams: SeamSettings
  layout: LayoutSettings
}

export const defaultWorkshop = (): Workshop => ({
  jigs: [],
  adjustable: null,
  play: 2,
  maxPiece: null,
  checks: defaultChecks(),
  saw: false,
  minJoint: 30,
  maxPanel: null,
  copper: { wire: COPPER_SIZES.wire.map((s) => s.width), tape: COPPER_SIZES.tape.map((s) => s.width) },
  print: { paper: 'letter', overlap: 0.5, glassNames: true, grain: true, tint: false },
  seams: defaultSeams(),
  layout: defaultLayout(),
})

/** The limits a project is checked against: its own, or else the workshop's. */
export const checksOf = (p: Pick<Project, 'checks'>, w: Pick<Workshop, 'checks'>): CheckSettings => p.checks ?? w.checks

/** The copper sizes to offer: the ones you have, or all of them if you haven't any of that kind. */
export const copperChoices = (w: Pick<Workshop, 'copper'>, kind: CopperKind) => {
  const have = COPPER_SIZES[kind].filter((s) => w.copper[kind].includes(s.width))
  return have.length ? have : COPPER_SIZES[kind]
}

/** Does a width × height fit a limit, either way round? */
export const within = (width: number, height: number, max: SizeLimit | null) =>
  !max || (Math.max(width, height) <= Math.max(max.width, max.height) + 1e-6 && Math.min(width, height) <= Math.min(max.width, max.height) + 1e-6)

// ---------------------------------------------------------------------------
// jigs

/** Angles jigs are commonly sold or made in, with the shape each is for. */
export const COMMON_JIGS: { angle: number; use: string }[] = [
  { angle: 30, use: 'Narrow wedge' },
  { angle: 45, use: 'Half a square' },
  { angle: 60, use: '3 sides' },
  { angle: 90, use: 'Box, 4 sides' },
  { angle: 108, use: '5 sides' },
  { angle: 120, use: '6 sides' },
  { angle: 135, use: '8 sides' },
  { angle: 144, use: '10 sides' },
  { angle: 150, use: '12 sides' },
]
export const JIG_MIN = 5
export const JIG_MAX = 175

type Jigs = Pick<Workshop, 'jigs' | 'adjustable' | 'play'>
export const hasJigs = (w: Jigs) => w.jigs.length > 0 || !!w.adjustable

export type JigFit =
  | { kind: 'flat' }
  /** `outside`: the corner turns inwards, so the jig goes on the outside of the object */
  | { kind: 'fixed'; jig: number; outside: boolean }
  | { kind: 'adjustable'; angle: number; outside: boolean }
  | { kind: 'none'; nearest: number | null }

/** The jig to hold a joint with, given the angle between its panels measured inside the object. */
export function jigFor(angle: number, w: Jigs): JigFit {
  const outside = angle > 180
  const a = Math.round((outside ? 360 - angle : angle) * 10) / 10
  if (a > 179.5) return { kind: 'flat' }
  const nearest = w.jigs.reduce<number | null>((best, j) => (best === null || Math.abs(j - a) < Math.abs(best - a) ? j : best), null)
  const off = nearest === null ? Infinity : Math.abs(nearest - a)
  // an exact jig first, then one you can set, then a near enough one
  if (nearest !== null && off < 0.051) return { kind: 'fixed', jig: nearest, outside }
  if (w.adjustable && a >= w.adjustable.from - 1e-6 && a <= w.adjustable.to + 1e-6) return { kind: 'adjustable', angle: a, outside }
  if (nearest !== null && off <= w.play + 1e-6) return { kind: 'fixed', jig: nearest, outside }
  return { kind: 'none', nearest }
}

/** “90° jig”, “adjustable at 93.4°”, “no jig”. */
export function jigText(f: JigFit): string {
  if (f.kind === 'flat') return 'lies flat'
  if (f.kind === 'none') return 'no jig'
  return `${f.kind === 'fixed' ? `${f.jig}° jig` : `adjustable at ${f.angle}°`}${f.outside ? ', outside' : ''}`
}
