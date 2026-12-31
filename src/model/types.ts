/** All lengths are in inches. y grows downward (screen convention). */
export type Pt = { x: number; y: number }

export type LeadLine = {
  id: string
  p0: Pt
  p1: Pt
  /** When both control points are present the line is a cubic Bézier curve. */
  c1?: Pt
  c2?: Pt
  /** the drawn shape it belongs to, so the shape can be changed as one */
  part?: ShapePart
}
/**
 * Line `k` of a shape's repeat number `turn`: a flower's petals are `n` turns of
 * the same lines; a leaf's two sides are the same lines mirrored. `join`: not
 * part of the outline, but the lead running from it to the edge.
 */
export type ShapePart = { of: string; k: number; turn: number; n: number; mirror?: boolean; join?: boolean }

export type CopperKind = 'wire' | 'tape'
/** Copper laid on top of the glass (the Accessories step). Decoration: it never divides a piece. */
export type CopperLine = LeadLine & {
  /** the strokes of one piece of text share this, so they are picked and moved as one */
  group?: string
  kind: CopperKind
  /** thickness of the wire, or width of the tape (in) */
  width: number
}

export type FittingKind = 'hinge' | 'clasp' | 'ring' | 'hook' | 'foot' | 'knob' | 'gem'
/** A piece of hardware fixed to the glass or its edge (the Accessories step). It never changes what is cut. */
export type Fitting = {
  id: string
  kind: FittingKind
  at: Pt
  /** the way it faces, degrees clockwise from up the page; on an edge it faces out */
  angle: number
  /** length or width as it is sold (in) */
  size: number
  /** glass gems */
  color?: string
}

export type TraceImage = {
  id: string
  /** file name, shown in the layer list */
  name: string
  dataUrl: string
  x: number
  y: number
  width: number
  /** natural aspect ratio height / width */
  aspect: number
  opacity: number
  visible: boolean
  locked: boolean
}

export type PieceAssignment = {
  id: string
  /** A point inside the piece; the piece containing it receives this assignment. */
  seed: Pt
  glassId?: string
  /** Desired grain direction in panel coordinates, degrees (0 = horizontal). */
  grainAngle?: number
  /** wrapped in the second tape (`SeamSettings.smallTape`) */
  smallTape?: true
  /** bought ready made, so nothing is cut for it */
  ready?: ReadyPiece
}

/** A bevel, jewel or nugget. */
export type ReadyPiece = { kind: 'bevel' | 'jewel' | 'nugget'; name: string; /** of the glass itself, sq in */ area: number; color: string }

/** A line painted on the face of the glass. One point is a dot. */
export type PaintStroke = { id: string; pts: Pt[]; width: number }

export type SeamMethod = 'foil' | 'came'

/** Copper tape sold with a shaped edge; plain tape is straight. */
export type TapeEdge = 'wave' | 'scallop' | 'zigzag' | 'deckle'

export type SeamSettings = {
  method: SeamMethod
  foilGap: number
  /** width of the copper tape; absent until the user has said */
  tape?: number
  /** a second tape, for the pieces marked `smallTape` */
  smallTape?: number
  /** shaped edges of the two tapes; absent = straight */
  edge?: TapeEdge
  smallEdge?: TapeEdge
  cameHeart: number
  borderInset: number
}

export type LayoutSettings = {
  cuttingRoom: number
  edgeTrim: number
  minScrap: number
  allowRotation: boolean
  /** shopping list: extra glass to have for breakage, percent (10 when absent) */
  spare?: number
}

export type CheckSettings = {
  minArea: number
  minWidth: number
  maxCurveDepth: number
  /** straight lead runs at least this long that cross the panel edge to edge are flagged (in) */
  hingeLength?: number
}

export type V3 = [number, number, number]
/** One flat face of a 3D object: where it sits in the net, and in 3D (y up). Corners in the same order. */
export type ObjectFace = { name: string; net: Pt[]; xyz: V3[]; /** modelled objects: the mesh face it is */ id?: string }
export type ObjectKind = 'box' | 'lantern' | 'lampshade' | 'pyramid' | 'terrarium' | 'custom' | 'mesh'
/** A face of a modelled mesh: its corners (vertex indices), counter-clockwise seen from outside. The id stays with the face through edits and carries its design. open: no glass here (it still closes the solid). body: which solid it belongs to. */
export type MeshFace = { id: string; loop: number[]; name?: string; open?: boolean; body?: string }
/** A polygon mesh in inches, y up. seams: edges ("a-b", smaller index first) never folded in the pattern. Two faces lying flush in one plane are a deliberate glass cut: operations tidy away any they make by accident. */
export type Mesh = { verts: V3[]; faces: MeshFace[]; seams?: string[]; bodies?: Body[]; /** shapes drawn on faces or the floor */ sketches?: Sketch[]; /** hinges, hangers and other metal parts */ hardware?: Hardware[] }
/** door: a piece of glass that opens, with its hinges and what holds it shut */
export type HardwareKind = 'door' | 'hanger' | 'chain' | 'hinge' | 'clasp' | 'lock' | 'knob' | 'handle' | 'foot'
export type HardwareFinish = 'brass' | 'black' | 'silver' | 'copper'
/**
 * p: where on its face. For a face, inches from its middle; for an edge or a
 * corner, 0 to 1 across and up the face (an edge by its middle). t: how far
 * along the edge a single one is.
 */
export type Hardware = {
  id: string
  kind: HardwareKind
  at: 'edge' | 'corner' | 'face'
  face: { id: string; at: V3; n: V3 }
  p: Pt
  t: number
  size: number
  finish: HardwareFinish
  /** spaced evenly along the edge */
  count: number
  /** chain only (in) */
  length: number
  /** at every corner of the part at the same height */
  all?: boolean
  /** what holds a lid or door shut (nothing, if absent) */
  latch?: 'clasp' | 'lock' | 'knob'
  /** a handle that runs up the face */
  upright?: boolean
}
/** Rings or chains along the top of a flat panel. */
export type PanelHangers = { kind: 'ring' | 'chain'; count: number; inset: number; size: number }
/** A flat place in space: its middle, level direction, direction up it, and the way it faces. */
export type Frame = { o: V3; u: V3; v: V3; n: V3 }
/** Something drawn, in inches on its plane. */
export type SketchCurve =
  /** round: how far the corners are rounded off, in this many flat sections each */
  | { kind: 'rect'; x: number; y: number; w: number; h: number; round?: number; sides?: number }
  | { kind: 'poly'; x: number; y: number; r: number; sides: number; turn: number }
  | { kind: 'path'; pts: Pt[]; closed: boolean; round?: number; sides?: number }
  /** from a to b, standing off the straight line between them by bulge (+ to the left) */
  | { kind: 'arc'; a: Pt; b: Pt; bulge: number; sides: number }
  /** a long shape with round ends, whose middles are a and b */
  | { kind: 'slot'; a: Pt; b: Pt; w: number; sides: number }
  /** smooth through the points, in this many flat sections between each two */
  | { kind: 'curve'; pts: Pt[]; closed: boolean; sides: number }
  /** another shape's lines moved out (+) or in (-) */
  | { kind: 'offset'; of: SketchCurve; d: number }
export type Sketch = { id: string; name: string; frame: Frame; curve: SketchCurve; /** already pulled into a solid (hidden, but kept) */ used?: boolean; /** a guide: only for lining things up */ guide?: boolean }
/** One separate solid of a model. */
export type Body = { id: string; name: string; hidden?: boolean }
/** custom objects: a ring of the footprint, scaled about its centre, at a height above the base */
export type ObjectTier = { height: number; scale: number; /** degrees the ring is turned; rings turned against the one below split their sides into triangles */ twist?: number }
export type ObjectParams = {
  kind: ObjectKind
  /** box: width; others: width of each side at the bottom (in) */
  width: number
  /** box only */
  depth: number
  /** height of the sides (pyramid: to the tip) (in) */
  height: number
  sides: number
  /** lampshade: width of each side at the top (in) */
  topWidth: number
  /** terrarium: height of the roof above the sides (in) */
  roofHeight: number
  /** a lid or top face */
  top: boolean
  /** a bottom or base face */
  bottom: boolean
  /** custom: the shape seen from above (in, x right, y towards the front), any simple polygon */
  footprint?: Pt[]
  /** custom: rings above the base (which is the footprint at height 0), lowest first; roofHeight adds a point above the last */
  tiers?: ObjectTier[]
  /** mesh: the modelled shape (the Model step) */
  mesh?: Mesh
  /** mesh: live changes worked out from it each time (mirror, repeats), as Blender's modifiers */
  modifiers?: Modifier[]
}
/** A live change to a model: you edit the original and the copies follow. */
export type Modifier =
  | { id: string; kind: 'mirror'; on: boolean; axis: 0 | 2; clip: boolean }
  | { id: string; kind: 'radial'; on: boolean; count: number }
  | { id: string; kind: 'linear'; on: boolean; count: number; gap: number }
export type Object3D = { params: ObjectParams; faces: ObjectFace[] }
/** A piece of a custom outline: straight, or cubic with c1/c2. */
export type PathSeg = { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }

export type PanelShapeKind = 'rect' | 'rounded' | 'oval' | 'arch' | 'gothic' | 'polygon' | 'custom'
/** The panel's outline inside its width × height box. */
export type PanelShape = {
  kind: PanelShapeKind
  /** rounded corners: corner radius (in) */
  radius?: number
  /** arches: height of the arched part above the spring line (in) */
  rise?: number
  /** polygon: number of sides */
  sides?: number
  /** custom: the outline as a closed loop, in panel inches */
  path?: PathSeg[]
  /** custom: fixed fold / seam lines (3D objects) */
  folds?: PathSeg[]
  /** custom: the 3D object this panel is the net of */
  object?: Object3D
}

/** What is done to each piece at the bench, in order. Wrapped: copper tape or lead round it. */
export const BENCH_STEPS = ['stencil', 'cut', 'ground', 'wrapped', 'soldered'] as const
export type BenchStep = (typeof BENCH_STEPS)[number]
/** The last step a piece has finished. */
export type PieceProgress = { seed: Pt; done: BenchStep; /** size of the finished piece when marked, to notice a redesign (sq in) */ area: number }

/** A reinforcing bar fixed across the lead, drawn as a straight line. */
export type Bar = { id: string; a: Pt; b: Pt }
/** Where the panel divides into sections built on their own: it follows whole lead lines, so it moves with them. */
export type SectionBreak = { id: string; lines: string[]; /** the lines were drawn for this break, and go with it */ own?: boolean }
/** The name of the section the seed lies in. */
export type SectionName = { id: string; seed: Pt; name: string }
/** Sizes above which the Seams step suggests sections or bars; the user's own choice. */
export type StructureLimits = { maxSide: number; maxWeight: number }

export type Project = {
  id: string
  name: string
  width: number
  height: number
  /** outline of the panel; a plain rectangle when absent */
  shape?: PanelShape
  lines: LeadLine[]
  assignments: PieceAssignment[]
  /** copper wire and tape on top of the glass */
  copper?: CopperLine[]
  /** hinges, rings and other hardware */
  fittings?: Fitting[]
  /** ids of lines that can't be moved or deleted until unlocked */
  locked?: string[]
  /** painted details, which print but don't divide the glass */
  paint?: PaintStroke[]
  /** how far each piece has got on the bench */
  progress?: PieceProgress[]
  /** pictures to trace over, bottom first */
  traces?: TraceImage[]
  hangers?: PanelHangers
  seams: SeamSettings
  layout: LayoutSettings
  checks: CheckSettings
  /** problems you chose to leave as they are */
  declined?: string[]
  /** colour of the finished solder or lead, #rrggbb (silver when absent); for looking at, not for printing */
  solder?: string
  /** building a large flat panel: reinforcing bars, and the breaks between its sections */
  bars?: Bar[]
  breaks?: SectionBreak[]
  sectionNames?: SectionName[]
  structure?: StructureLimits
  createdAt: number
  updatedAt: number
}

export const GLASS_TYPES = [
  'cathedral',
  'opalescent',
  'streaky',
  'wispy',
  'textured',
  'iridescent',
  'mirror',
  'other',
] as const
export type GlassType = (typeof GLASS_TYPES)[number]

export type Grain = 'none' | 'horizontal' | 'vertical'

export type GlassSheet = {
  id: string
  name: string
  color: string
  type: GlassType
  width: number
  height: number
  quantity: number
  grain: Grain
  photo?: string
  isScrap?: boolean
  /** for scraps and other sheet sizes: the library entry this is the same glass as */
  parentId?: string
  notes?: string
  /** what one sheet of this size costs, as entered by the user (no currency) */
  price?: number
}
