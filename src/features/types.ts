/**
 * What a modelling step does, as settings that can be run again: draw this,
 * pull that by 2", cut here. The timeline keeps these, so an early step can be
 * changed and everything after it follows.
 */
import type { Mesh, Pt, Sketch, V3 } from '../model/types'

/** A face as a later step remembers it: by name, and by where it was, in case the name is gone. */
export type FaceRef = { id: string; at: V3; n: V3 }
/** A closed area of a drawing: a point in it (on the drawing's own plane) and the lines round it. */
export type RegionRef = { sketch: string; at: Pt; curves: string[] }
export type SolidOp = 'auto' | 'join' | 'cut' | 'intersect' | 'new'
export type Extent = { to: 'distance' } | { to: 'all' } | { to: 'face'; face: FaceRef }
export type EdgeRef = { a: V3; b: V3 }

export type FeatureBody =
  | { kind: 'shape'; name: string; mesh: Mesh; at: V3; op: SolidOp }
  /** a drawing; on a face its frame is worked out afresh from the face each time */
  | { kind: 'sketch'; sketch: Omit<Sketch, 'id' | 'frame'> & { frame: Sketch['frame'] }; on: FaceRef | null }
  | { kind: 'pull'; faces?: FaceRef[]; regions?: RegionRef[]; d: number; extent: Extent; op: SolidOp; seam: boolean }
  /** drawn lines become cuts in the glass, or an opening with no glass in it */
  | { kind: 'imprint'; regions: RegionRef[]; sketches: string[]; as: 'cut' | 'opening' }
  /** a line on a face lifted into a ridge */
  | { kind: 'ridge'; sketch: string; d: number }
  | { kind: 'loft'; a: RegionRef; b: RegionRef; op: SolidOp }
  | { kind: 'revolve'; region: RegionRef; axis: 'left' | 'right' | 'middle'; sides: number; op: SolidOp }
  | { kind: 'combine'; target: string; tools: string[]; op: 'join' | 'cut' | 'intersect'; keep: boolean }
  | { kind: 'slice'; o: V3; n: V3; keep: 'seam' | 'both' | 'above' | 'below'; open: boolean; body: string | null }
  | { kind: 'move'; body: string | null; d: V3; turn: { axis: 0 | 1 | 2; angle: number } | null; scale: number }
  | { kind: 'repeat'; of: string | null; how: 'row' | 'round' | 'mirror'; axis: 0 | 1 | 2; count: number; gap: number }
  | { kind: 'border'; faces: FaceRef[]; w: number }
  | { kind: 'bevel'; edges: EdgeRef[]; w: number }
  | { kind: 'open'; faces: FaceRef[]; open: boolean }

/** key: names the step's new faces (x3.s1), the same each time it is run */
export type Feature = FeatureBody & { key: string }
export type FeatureKind = Feature['kind']
export type FeatureOf<K extends FeatureKind> = Extract<FeatureBody, { kind: K }> & { key: string }

export type RunResult = {
  mesh: Mesh
  /** faces to select afterwards */
  sel: string[]
  /** what 'auto' turned out to be */
  op?: Exclude<SolidOp, 'auto'>
  /** the solid that was added or taken away, for repeating it */
  tools?: { mesh: Mesh; body: string }[]
  note?: string
}
export type RunOut = RunResult | { error: string }
/** Finds an earlier step and the shape it was run on (for repeating it). */
export type RunContext = { source?: (key: string) => { mesh: Mesh; feature: Feature } | null }
