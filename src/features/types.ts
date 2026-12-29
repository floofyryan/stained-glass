/**
 * What a modelling step does, as settings that can be run again: draw this,
 * pull that by 2", cut here. The timeline keeps these, so an early step can be
 * changed and everything after it follows.
 */
import type { Hardware, Mesh, Pt, Sketch, V3 } from '../model/types'

/** A face as a later step remembers it: by name, and by where it was, in case the name is gone. */
export type FaceRef = { id: string; at: V3; n: V3 }
/** A closed area of a drawing: a point in it (on the drawing's own plane) and the lines round it. */
export type RegionRef = { sketch: string; at: Pt; curves: string[] }
export type SolidOp = 'auto' | 'join' | 'cut' | 'intersect' | 'new'
export type Extent = { to: 'distance' } | { to: 'all' } | { to: 'face'; face: FaceRef }
export type EdgeRef = { a: V3; b: V3; /** the two faces it lies between. Not set in steps from before this was kept */ by?: [string, string] }
/** Which way an edge is pulled: away from both its faces, up, or level. */
export type EdgeWay = 'out' | 'up' | 'level'

/** A place on a face's rim: the edge, by where its ends are across the face (0 to 1), and how far along it. */
export type Pin = { a: Pt; b: Pt; t: number }

export type FeatureBody =
  | { kind: 'shape'; name: string; mesh: Mesh; at: V3; op: SolidOp }
  /** a drawing; on a face its frame is worked out afresh from the face each time */
  | { kind: 'sketch'; sketch: Omit<Sketch, 'id'>; on: FaceRef | null; /** how far off the face or floor it is drawn */ lift?: number; /** which of its points sit on the face's rim, so they stay there when the face changes size */ pins?: (Pin | null)[] }
  | { kind: 'pull'; faces?: FaceRef[]; regions?: RegionRef[]; d: number; extent: Extent; op: SolidOp; seam: boolean; /** becomes one with any other part it reaches (steps from before this was added don’t) */ connect?: boolean }
  /** drawn lines become cuts in the glass, or an opening with no glass in it */
  | { kind: 'imprint'; regions: RegionRef[]; sketches: string[]; as: 'cut' | 'opening' }
  /** a line on a face lifted into a ridge */
  | { kind: 'ridge'; sketch: string; d: number }
  /** edges moved out or in, with the glass beside them */
  | { kind: 'edge'; edges: EdgeRef[]; d: number; way: EdgeWay; connect?: boolean }
  | { kind: 'loft'; a: RegionRef; b: RegionRef; op: SolidOp }
  | { kind: 'revolve'; region: RegionRef; axis: 'left' | 'right' | 'middle'; sides: number; op: SolidOp }
  | { kind: 'combine'; target: string; tools: string[]; op: 'join' | 'cut' | 'intersect'; keep: boolean }
  | { kind: 'slice'; o: V3; n: V3; keep: 'seam' | 'both' | 'above' | 'below'; open: boolean; body: string | null }
  | { kind: 'move'; body: string | null; d: V3; turn: { axis: 0 | 1 | 2; angle: number } | null; scale: number; /** becomes one with the parts it touches where it ends up */ connect?: boolean }
  | { kind: 'repeat'; of: string | null; how: 'row' | 'round' | 'mirror'; /** a direction of the model, or across / up the face it was drawn on */ axis: 0 | 1 | 2 | 'u' | 'v'; count: number; gap: number; /** only this part is copied, not what it sits on */ part?: string; /** copies carry on to the next part they reach. Not set in steps from before this could be chosen, which work as they did */ roll?: boolean }
  | { kind: 'border'; faces: FaceRef[]; w: number }
  | { kind: 'bevel'; edges: EdgeRef[]; w: number; /** more than one makes a rounded edge, in flat strips */ flats?: number }
  | { kind: 'open'; faces: FaceRef[]; open: boolean }
  | { kind: 'erase'; sketches: string[] }
  /** the part of a drawing under a point goes, as far as the next line each way */
  | { kind: 'trim'; sketch: string; at: Pt }
  | { kind: 'hardware'; item: Omit<Hardware, 'id'> }
  | { kind: 'unhardware'; ids: string[] }
  | { kind: 'remove'; body: string }
  | { kind: 'rename'; body: string; name: string }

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
  /** other parts that became one with this one, by name */
  joins?: string[]
  /** parts it now lies against but is still apart from, by name */
  touches?: string[]
  /** where the edges it moved are now */
  edges?: EdgeRef[]
  /** the settings brought up to date (a line that follows the rim gets its new length) */
  feature?: Feature
}
export type RunOut = RunResult | { error: string }
/** Finds an earlier step and the shape it was run on (for repeating it). */
export type RunContext = { source?: (key: string) => { mesh: Mesh; feature: Feature } | null }
