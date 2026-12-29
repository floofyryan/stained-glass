/** What steps are called, and the settings of each that can be changed. */
import type { Pt, SketchCurve } from '../model/types'
import { formatFraction } from '../model/units'
import { FINISHES, HARDWARE, HINGED, hardwareName, hingedOn, isLid } from '../hardware/hardware'
import { isClosedCurve } from './curves'
import type { Feature, RunResult, SolidOp } from './types'

const inch = (x: number) => `${formatFraction(Math.abs(x), 16)}"`
const size = (x: number) => formatFraction(Math.abs(x), 16)
export const OP_NAMES: Record<SolidOp, string> = { auto: 'Automatic', join: 'Join', cut: 'Cut', intersect: 'Intersect', new: 'Separate part' }

export function curveName(c: SketchCurve): string {
  if (c.kind === 'rect') return `Rectangle ${size(c.w)} × ${size(c.h)}`
  if (c.kind === 'poly') return c.sides >= 12 ? `Circle ${size(c.r * 2)}, ${c.sides} sides` : `${c.sides}-sided shape ${size(c.r * 2)}`
  if (c.kind === 'arc') return `Arc ${size(Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y))} across`
  if (c.kind === 'slot') return `Slot ${size(Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y) + c.w)} × ${size(c.w)}`
  if (c.kind === 'curve') return c.closed ? 'Smooth shape' : 'Smooth curve'
  if (c.kind === 'offset') return `Offset ${inch(c.d)}`
  if (c.closed) return `Shape, ${c.pts.length} corners`
  return c.pts.length === 2 ? `Line ${size(Math.hypot(c.pts[1].x - c.pts[0].x, c.pts[1].y - c.pts[0].y))}` : 'Lines'
}

export function featureName(f: Feature, op?: RunResult['op']): string {
  switch (f.kind) {
    case 'shape': return op === 'cut' ? `Cut with ${f.name.toLowerCase()}` : `Add ${f.name.toLowerCase()}`
    case 'sketch': return f.sketch.guide ? 'Guide' : curveName(f.sketch.curve)
    case 'pull': {
      const how = f.extent.to === 'all' ? ' right through' : f.extent.to === 'face' ? ' level with a face' : ` ${inch(f.d)}`
      return `${op === 'cut' ? (f.faces?.length ? 'Push' : 'Cut') : op === 'intersect' ? 'Intersect' : 'Pull'}${how}`
    }
    case 'imprint': return f.as === 'opening' ? 'Opening' : 'Glass cut'
    case 'ridge': return `Ridge ${inch(f.d)}`
    case 'edge': return `${f.d < 0 ? 'Push' : 'Pull'} edge${f.edges.length > 1 ? 's' : ''} ${inch(f.d)}`
    case 'loft': return 'Loft'
    case 'revolve': return `Revolve, ${f.sides} sides`
    case 'combine': return { join: 'Join parts', cut: 'Cut part away', intersect: 'Keep the overlap' }[f.op]
    case 'slice': return f.keep === 'seam' ? 'Slice the glass' : f.keep === 'both' ? 'Slice in two' : 'Slice off'
    case 'move': return f.turn?.angle ? 'Turn part' : f.scale !== 1 ? 'Scale part' : 'Move part'
    case 'repeat': return f.how === 'mirror' ? 'Mirror' : f.how === 'round' ? `Repeat round × ${f.count}` : `Repeat × ${f.count}`
    case 'border': return `Border ${inch(f.w)}`
    case 'bevel': return `${(f.flats ?? 1) > 1 ? 'Round' : 'Bevel'} ${inch(f.w)}`
    case 'erase': return 'Delete drawing'
    case 'trim': return 'Trim'
    case 'hardware': return hardwareName({ ...f.item, id: '' })
    case 'unhardware': return 'Remove hardware'
    case 'remove': return 'Delete part'
    case 'rename': return `Name: ${f.name}`
    case 'open': return f.open ? 'Remove glass' : 'Put glass back'
  }
}

/** One setting of a step, for the card by the pointer and the timeline. */
export type Field =
  | { key: string; label: string; type: 'in' | 'deg' | 'num'; value: number; min?: number; max?: number; step?: number }
  | { key: string; label: string; type: 'choice'; value: string; options: [string, string][] }
  | { key: string; label: string; type: 'check'; value: boolean }

const AXIS: [string, string][] = [['0', 'left–right'], ['1', 'up–down'], ['2', 'front–back']]
const OPS = (...o: SolidOp[]): [string, string][] => o.map((x) => [x, OP_NAMES[x]])

export function fieldsOf(f: Feature): Field[] {
  switch (f.kind) {
    case 'shape': return [
      { key: 'op', label: 'How', type: 'choice', value: f.op, options: OPS('auto', 'join', 'cut', 'new') },
      ...(['X', 'Height', 'Z'] as const).map((l, i): Field => ({ key: `at${i}`, label: l, type: 'in', value: f.at[i], min: -500 })),
    ]
    case 'sketch': {
      const c = f.sketch.curve
      const guide: Field = { key: 'guide', label: 'Only a guide', type: 'check', value: !!f.sketch.guide }
      const lift: Field = { key: 'lift', label: f.on ? 'Off the face' : 'Above the floor', type: 'in', value: f.lift ?? 0, min: -500 }
      const flats = (value: number, max = 32): Field => ({ key: 'sides', label: 'Flat sections', type: 'num', value, min: 1, max, step: 1 })
      const round = (x: { round?: number; sides?: number }): Field[] => [{ key: 'round', label: 'Round corners', type: 'in', value: x.round ?? 0, min: 0 }, ...(x.round ? [{ ...flats(x.sides ?? 3, 16), label: 'Sections each' }] : [])]
      const ends = (x: { a: Pt; b: Pt }): Field[] => (['a', 'b'] as const).flatMap((k): Field[] => [{ key: `${k}x`, label: k === 'a' ? 'Start across' : 'End across', type: 'in', value: x[k].x, min: -500 }, { key: `${k}y`, label: 'up', type: 'in', value: x[k].y, min: -500 }])
      if (c.kind === 'arc') return [{ key: 'bulge', label: 'Height of the arc', type: 'in', value: c.bulge, min: -500 }, flats(c.sides), ...ends(c), lift, guide]
      if (c.kind === 'slot') return [{ key: 'w', label: 'Width', type: 'in', value: c.w }, { ...flats(c.sides), label: 'Sections each end' }, ...ends(c), lift, guide]
      if (c.kind === 'offset') return [{ key: 'd', label: isClosedCurve(c) ? 'Distance (− is inside)' : 'Distance', type: 'in', value: c.d, min: -500 }, lift, guide]
      if (c.kind === 'rect') return [{ key: 'w', label: 'Width', type: 'in', value: c.w }, { key: 'h', label: 'Height', type: 'in', value: c.h }, ...round(c), { key: 'x', label: 'Across', type: 'in', value: c.x, min: -500 }, { key: 'y', label: 'Up', type: 'in', value: c.y, min: -500 }, lift, guide]
      if (c.kind === 'poly') return [{ key: 'dia', label: 'Across corners', type: 'in', value: c.r * 2 }, { key: 'sides', label: 'Sides', type: 'num', value: c.sides, min: 3, max: 64, step: 1 }, { key: 'turn', label: 'Turned', type: 'deg', value: c.turn, min: -360, max: 360 }, { key: 'x', label: 'Across', type: 'in', value: c.x, min: -500 }, { key: 'y', label: 'Up', type: 'in', value: c.y, min: -500 }, lift, guide]
      const own = c.kind === 'curve' ? [{ ...flats(c.sides, 16), label: 'Sections between points' }] : c.pts.length > 2 ? round(c) : []
      return c.pts.length > 8 ? [...own, lift, guide] : [...own, lift, guide, ...c.pts.flatMap((p, i): Field[] => [{ key: `px${i}`, label: `Point ${i + 1} across`, type: 'in', value: p.x, min: -500 }, { key: `py${i}`, label: 'up', type: 'in', value: p.y, min: -500 }])]
    }
    case 'hardware': {
      const h = f.item
      return [
        ...(h.kind === 'door' ? [
          { key: 'side', label: 'Hinged at the', type: 'choice', value: hingedOn(h), options: isLid(h) ? [['top', h.face.n[1] > 0 ? 'back' : 'front'], ['bottom', h.face.n[1] > 0 ? 'front' : 'back'], ['left', 'left'], ['right', 'right']] : [['left', 'left'], ['right', 'right'], ['top', 'top'], ['bottom', 'bottom']] } as Field,
          { key: 'latch', label: 'Kept shut by', type: 'choice', value: h.latch ?? 'none', options: [['clasp', 'a clasp'], ['lock', 'a lock'], ['knob', 'just a knob'], ['none', 'nothing']] } as Field,
        ] : []),
        { key: 'size', label: HARDWARE[h.kind].sizeName, type: 'in', value: h.size, min: 0.1 },
        ...(h.kind === 'chain' ? [{ key: 'length', label: 'Chain length', type: 'in', value: h.length, min: 0.5 } as Field] : []),
        ...(h.at === 'edge' ? [{ key: 'count', label: h.kind === 'door' ? 'Hinges' : 'How many', type: 'num', value: h.count, min: 1, max: 12, step: 1 } as Field] : []),
        ...(h.at === 'edge' && h.count === 1 && h.kind !== 'door' ? [{ key: 'along', label: 'Along edge %', type: 'num', value: Math.round(h.t * 100), min: 0, max: 100, step: 5 } as Field] : []),
        ...(h.at === 'corner' ? [{ key: 'all', label: h.kind === 'chain' ? 'From every corner to one ring' : 'Every corner at this height', type: 'check', value: !!h.all } as Field] : []),
        ...(h.at === 'face' ? [{ key: 'x', label: 'Across', type: 'in', value: h.p.x, min: -500 } as Field, { key: 'y', label: 'Up', type: 'in', value: h.p.y, min: -500 } as Field] : []),
        ...(h.kind === 'handle' ? [{ key: 'upright', label: 'Upright', type: 'check', value: !!h.upright } as Field] : []),
        { key: 'finish', label: 'Metal', type: 'choice', value: h.finish, options: Object.entries(FINISHES).map(([k, [n]]) => [k, n]) },
      ]
    }
    case 'pull': return [
      ...(f.extent.to === 'distance' ? [{ key: 'd', label: 'Distance', type: 'in', value: f.d, min: -500 } as Field] : []),
      { key: 'op', label: 'How', type: 'choice', value: f.op, options: OPS('auto', 'join', 'cut', 'intersect', 'new') },
      { key: 'extent', label: 'How far', type: 'choice', value: f.extent.to, options: [['distance', 'Distance'], ['all', 'Right through'], ...(f.extent.to === 'face' ? [['face', 'Level with a face'] as [string, string]] : [])] },
      ...(f.faces?.length ? [{ key: 'seam', label: 'Keep the seam', type: 'check', value: f.seam } as Field] : []),
      ...(f.op === 'auto' || f.op === 'join' ? [{ key: 'connect', label: 'Join parts it reaches', type: 'check', value: !!f.connect } as Field] : []),
    ]
    case 'ridge': return [{ key: 'd', label: 'Lift', type: 'in', value: f.d, min: -100 }]
    case 'edge': return [
      { key: 'd', label: 'Distance', type: 'in', value: f.d, min: -500 },
      { key: 'way', label: 'Which way', type: 'choice', value: f.way, options: [['out', 'Straight out'], ['up', 'Up / down'], ['level', 'Level']] },
      { key: 'connect', label: 'Join parts it reaches', type: 'check', value: !!f.connect },
    ]
    case 'loft': return [{ key: 'op', label: 'How', type: 'choice', value: f.op, options: OPS('auto', 'join', 'cut', 'new') }]
    case 'revolve': return [{ key: 'sides', label: 'Sides', type: 'num', value: f.sides, min: 3, max: 64, step: 1 }, { key: 'axis', label: 'Round its', type: 'choice', value: f.axis, options: [['left', 'left edge'], ['middle', 'middle'], ['right', 'right edge']] }, { key: 'op', label: 'How', type: 'choice', value: f.op, options: OPS('auto', 'join', 'cut', 'new') }]
    case 'combine': return [{ key: 'op', label: 'How', type: 'choice', value: f.op, options: [['join', 'Join'], ['cut', 'Cut away'], ['intersect', 'Keep the overlap']] }, { key: 'keep', label: 'Keep the other part too', type: 'check', value: f.keep }]
    case 'slice': return [{ key: 'keep', label: 'Result', type: 'choice', value: f.keep, options: [['seam', 'Cut lines in the glass'], ['both', 'Two parts'], ['above', 'Keep the near side'], ['below', 'Keep the far side']] }, ...(f.keep === 'seam' ? [] : [{ key: 'open', label: 'Leave the cut open', type: 'check', value: f.open } as Field])]
    case 'move': return [...(['X', 'Up', 'Z'] as const).map((l, i): Field => ({ key: `d${i}`, label: l, type: 'in', value: f.d[i], min: -500 })), ...(f.turn ? [{ key: 'angle', label: 'Turn', type: 'deg', value: f.turn.angle, min: -360, max: 360 } as Field] : []), ...(f.scale !== 1 ? [{ key: 'scale', label: 'Scale', type: 'num', value: f.scale, min: 0.01, max: 100, step: 0.05 } as Field] : []), ...(f.body !== null ? [{ key: 'connect', label: 'Join parts it touches', type: 'check', value: !!f.connect } as Field] : [])]
    case 'repeat': return [
      { key: 'how', label: 'How', type: 'choice', value: f.how, options: [['row', 'In a row'], ['round', 'Round the middle'], ['mirror', 'Mirror']] },
      { key: 'axis', label: f.how === 'round' ? 'Round' : 'Along', type: 'choice', value: String(f.axis), options: f.of === null ? AXIS : [...AXIS, ['u', 'across the face'], ['v', 'up the face']] },
      ...(f.how === 'mirror' ? [] : [{ key: 'count', label: 'Total', type: 'num', value: f.count, min: 2, max: 48, step: 1 } as Field]),
      ...(f.how === 'row' ? [{ key: 'gap', label: f.of === null ? 'Gap' : 'Spacing', type: 'in', value: f.gap, min: -500 } as Field] : []),
      { key: 'roll', label: 'Rolling: carry on to the next part', type: 'check', value: !!f.roll },
    ]
    case 'bevel': return [{ key: 'w', label: 'Width', type: 'in', value: f.w }, { key: 'flats', label: 'Flat sections', type: 'num', value: f.flats ?? 1, min: 1, max: 8, step: 1 }]
    case 'border': return [{ key: 'w', label: 'Width', type: 'in', value: f.w }]
    case 'open': return [{ key: 'open', label: 'No glass here', type: 'check', value: f.open }]
    default: return []
  }
}

/** The same step with one setting changed. */
export function setField(f: Feature, key: string, v: number | string | boolean): Feature {
  const n = Number(v)
  if (f.kind === 'sketch') {
    if (key === 'lift') return { ...f, lift: n || undefined, pins: undefined }
    if (key === 'guide') return { ...f, sketch: { ...f.sketch, guide: v === true } }
    const c = f.sketch.curve
    let curve: SketchCurve = c
    const end = /^([ab])([xy])$/.exec(key)
    if (end && (c.kind === 'arc' || c.kind === 'slot')) curve = { ...c, [end[1]]: { ...c[end[1] as 'a' | 'b'], [end[2]]: n } }
    else if ((c.kind === 'path' || c.kind === 'curve') && /^p[xy]\d/.test(key)) {
      const m = /^p([xy])(\d+)$/.exec(key)
      if (m) curve = { ...c, pts: c.pts.map((p, i) => (i === Number(m[2]) ? { ...p, [m[1]]: n } : p)) }
    } else if (key === 'dia' && c.kind === 'poly') curve = { ...c, r: n / 2 }
    else curve = { ...c, [key]: key === 'sides' ? Math.round(n) : n } as SketchCurve
    return { ...f, sketch: { ...f.sketch, curve }, pins: undefined }
  }
  if (f.kind === 'hardware') {
    const h = f.item
    if (key === 'side') return { ...f, item: { ...h, p: HINGED[v as keyof typeof HINGED] } }
    if (key === 'latch') return { ...f, item: { ...h, latch: v === 'none' ? undefined : (v as 'clasp') } }
    if (key === 'along') return { ...f, item: { ...h, t: Math.max(0, Math.min(1, n / 100)) } }
    if (key === 'x' || key === 'y') return { ...f, item: { ...h, p: { ...h.p, [key]: n } } }
    return { ...f, item: { ...h, [key]: key === 'finish' || typeof v === 'boolean' ? v : key === 'count' ? Math.round(n) : n } }
  }
  const slot = /^(at|d)([012])$/.exec(key)
  if (slot && (f.kind === 'shape' || f.kind === 'move')) {
    const list = [...(f.kind === 'shape' ? f.at : f.d)] as [number, number, number]
    list[Number(slot[2])] = n
    return f.kind === 'shape' ? { ...f, at: list } : { ...f, d: list }
  }
  if (f.kind === 'move' && key === 'angle') return { ...f, turn: { axis: f.turn?.axis ?? 1, angle: n } }
  if (f.kind === 'pull' && key === 'extent') return { ...f, extent: v === 'face' ? f.extent : { to: v as 'distance' | 'all' } }
  if (f.kind === 'repeat' && key === 'axis') return { ...f, axis: v === 'u' || v === 'v' ? v : (n as 0 | 1 | 2) }
  if (key === 'sides' || key === 'count' || key === 'flats') return { ...f, [key]: Math.round(n) } as Feature
  return { ...f, [key]: v } as Feature
}
