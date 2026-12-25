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

export type PanelShapeKind = 'rect' | 'rounded' | 'oval' | 'arch' | 'gothic' | 'polygon'
/** The panel's outline inside its width × height box. */
export type PanelShape = {
  kind: PanelShapeKind
  /** rounded corners: corner radius (in) */
  radius?: number
  /** arches: height of the arched part above the spring line (in) */
  rise?: number
  /** polygon: number of sides */
  sides?: number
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
  /** pictures to trace over, bottom first */
  traces?: TraceImage[]
  seams: SeamSettings
  layout: LayoutSettings
  checks: CheckSettings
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
