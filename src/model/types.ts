/** All lengths are in inches. y grows downward (screen convention). */
export type Pt = { x: number; y: number }

export type LeadLine = {
  id: string
  p0: Pt
  p1: Pt
  /** When both control points are present the line is a cubic Bézier curve. */
  c1?: Pt
  c2?: Pt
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
export type ObjectFace = { name: string; net: Pt[]; xyz: V3[] }
export type ObjectKind = 'box' | 'lantern' | 'lampshade' | 'pyramid' | 'terrarium' | 'custom' | 'mesh'
/** A face of a modelled mesh: its corners (vertex indices), counter-clockwise seen from outside. The id stays with the face through edits, and its name carries its design. */
export type MeshFace = { id: string; loop: number[]; name?: string }
/** A polygon mesh in inches, y up. seams: edges ("a-b", smaller index first) never folded in the pattern. */
export type Mesh = { verts: V3[]; faces: MeshFace[]; seams?: string[] }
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
  /** ids of lines that can't be moved or deleted until unlocked */
  locked?: string[]
  /** painted details, which print but don't divide the glass */
  paint?: PaintStroke[]
  /** how far each piece has got on the bench */
  progress?: PieceProgress[]
  /** pictures to trace over, bottom first */
  traces?: TraceImage[]
  seams: SeamSettings
  layout: LayoutSettings
  checks: CheckSettings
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
