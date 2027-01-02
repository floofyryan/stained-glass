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
}

export type SeamMethod = 'foil' | 'came'

export type SeamSettings = {
  method: SeamMethod
  foilGap: number
  cameHeart: number
  borderInset: number
}

export type LayoutSettings = {
  cuttingRoom: number
  edgeTrim: number
  minScrap: number
  allowRotation: boolean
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
  /** pictures to trace over, bottom first */
  traces?: TraceImage[]
  seams: SeamSettings
  layout: LayoutSettings
  /** limits for this project alone; absent when it goes by the workshop's. `own` tells them from the ones older versions put in every project */
  checks?: CheckSettings & { own?: true }
  /** problems you chose to leave as they are */
  declined?: string[]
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
  /** for scraps: the library entry this was cut from (same glass) */
  parentId?: string
  notes?: string
}
