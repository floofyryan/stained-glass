import type { Camera, CamFrame } from '../../geometry/camera3d'
import type { Frame, ObjectFace, Pt, V3 } from '../../model/types'

/** A face as it is on screen now. */
export type ScreenFace = { i: number; f: ObjectFace; normal: V3; facing: boolean; screen: Pt[] }

/** What a tool needs to know about the view (CSS pixels unless it says device). */
export type ViewCtx = {
  cam: Camera
  frame: CamFrame
  dpr: number
  /** canvas size in CSS px */
  w: number
  h: number
  faces: ScreenFace[]
  /** a 3D point on screen, in CSS px, with its depth */
  toScreen: (p: V3) => { x: number; y: number; z: number }
  /** the front-most face under a point, and where on it (net point and 3D point) */
  hit: (q: Pt) => { face: number; net: Pt; xyz: V3 } | null
  /** where a screen point lands on a given face's plane (net point), or null */
  onFace: (face: number, q: Pt) => Pt | null
  /** inches on a face per CSS pixel near a point */
  inchPerPx: (face: number, q: Pt) => number
  redraw: () => void
}

export type PointerInfo = { q: Pt; button: number; shift: boolean; ctrl: boolean; alt: boolean; e: React.PointerEvent }

/**
 * A tool in the 3D view. Return true from a handler to take the event (the
 * view then doesn't orbit, pan or pick).
 */
export type ViewTool = {
  down?: (p: PointerInfo, ctx: ViewCtx) => boolean
  move?: (p: PointerInfo, ctx: ViewCtx, dragging: boolean) => boolean
  up?: (p: PointerInfo, ctx: ViewCtx) => boolean
  /** a click the tool didn't take on the way down (e.g. Alt-click) */
  click?: (p: PointerInfo, ctx: ViewCtx) => boolean
  key?: (e: React.KeyboardEvent, ctx: ViewCtx) => boolean
  /** the scroll wheel; return true to keep the view from zooming */
  wheel?: (e: WheelEvent, ctx: ViewCtx) => boolean
  /** draw on the 2D layer over the 3D (device px: multiply by dpr) */
  draw?: (g: CanvasRenderingContext2D, ctx: ViewCtx) => void
  cursor?: () => string
  /** a point to frame with the . key */
  focus?: () => V3 | null
  /** a face to look straight at with the . key */
  focusFace?: () => number | null
  /** or a drawing's plane */
  focusPlane?: () => Frame | null
  /** leaving the view */
  leave?: () => void
}
