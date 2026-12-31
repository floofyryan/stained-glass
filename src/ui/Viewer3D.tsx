import { useEffect, useMemo, useRef } from 'react'
import { foldedFaces, seamTags } from '../geometry/assembly'
import { nearestOnLine } from '../geometry/bezier'
import { MIRROR, strokeGlow } from './viewport/mirrorLine'
import { camera, faceOnView, frameOf, splitByFace, type CamView } from '../geometry/camera3d'
import { faceNormal, faceTo3D } from '../geometry/object3d'
import { pointInPolygon } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import type { CopperLine, Fitting, LeadLine, Mesh, Object3D, ObjectFace, Pt, V3 } from '../model/types'
import { tapeFirst } from '../geometry/copper'
import { placedShapes, shapeColor } from '../geometry/fittings'
import { doorsOf } from '../hardware/hardware'
import { rotateAbout } from '../mesh/v3'
import { hardwareSolids } from '../hardware/shapes'
import { drawGaps } from './viewport/drawGaps'
import { CLEAR, LEAD, createGlassScene, type FaceShape, type GlassScene, type SceneData, type SceneFace } from './viewport/glassScene'
import { widerBand, type SeamPlan } from '../geometry/seams'
import type { PointerInfo, ScreenFace, ViewCtx, ViewTool } from './viewport/types'

export type ViewPiece = { id?: string; outer: Pt[]; holes?: Pt[][]; color: string | null; /** rings that thicken its side of its seams, in wider tape */ bands?: Pt[][] }


function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/** Named views, as in Blender's numpad: yaw (turn about the up axis) and pitch (tilt). */
export const VIEWS = {
  front: { yaw: 0, pitch: 0 },
  back: { yaw: Math.PI, pitch: 0 },
  right: { yaw: -Math.PI / 2, pitch: 0 },
  left: { yaw: Math.PI / 2, pitch: 0 },
  top: { yaw: 0, pitch: Math.PI / 2 },
  bottom: { yaw: 0, pitch: -Math.PI / 2 },
  home: { yaw: -0.6, pitch: 0.45 },
}
export type ViewName = keyof typeof VIEWS
/** keep: remember the view it leaves, for back to return to */
export type ViewJump = { name?: ViewName; face?: number; point?: V3; keep?: boolean; back?: boolean; n: number }

/** What to show: an object in its glass, or bare faces (a mesh being modelled). */
export type Display = {
  faces: ObjectFace[]
  /** pieces in net coordinates (glass), drawn on the faces they lie in */
  pieces?: ViewPiece[]
  /** lead lines in net coordinates */
  lines?: LeadLine[]
  /** a colour wash per face (e.g. picked, bent) */
  tints?: (string | null)[]
}

type Props = {
  /** an object (glass view) … */
  object?: Object3D
  pieces?: ViewPiece[]
  lines?: LeadLine[]
  /** copper on the glass, in net coordinates */
  copper?: CopperLine[]
  /** hinges, rings and other hardware, in net coordinates */
  fittings?: Fitting[]
  /** symmetry's mirror lines, in net coordinates */
  mirrors?: [Pt, Pt][]
  /** lines to point out, in net coordinates: a problem, and its fix */
  marks?: { line: { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }; color: string }[]
  /** the same, in space: edges, or (filled) whole faces */
  marks3?: { pts: V3[]; fill?: boolean; color: string }[]
  /** the solder, when it is shown */
  metal?: Metal
  /** … or faces to show directly (the Model step's edit mode) */
  display?: Display
  /** faces used to place the camera (so editing doesn't move the view) */
  frameFaces?: ObjectFace[]
  size?: number
  width?: number
  height?: number
  /** 1 = folded up, 0 = laid flat */
  fold?: number
  /** letters on the edges that are apart in the flat layout */
  seamLabels?: boolean
  highlight?: number | null
  picked?: number | null
  onPick?: (face: number | null) => void
  onHover?: (face: number | null) => void
  view?: ViewJump
  /** places with no glass, to mark */
  gaps?: V3[][]
  /** the model whose hinges, hangers and so on are shown (else the object's own), and the one picked */
  hardware?: Mesh | null
  pickedHardware?: string | null
  /** how far its lids and doors stand open (degrees, by name) */
  ajar?: Record<string, number>
  /** a tool that takes clicks and keys first (draw, paint, modelling) */
  tool?: ViewTool | null
  /** number keys 1, 3, 7 pick views (the numpad always does) */
  digitViews?: boolean
  /** two-finger scrolling orbits (trackpad) or zooms (mouse) */
  nav?: 'mouse' | 'trackpad'
  /** everything is being fitted in the view */
  onFit?: () => void
  /** start turning slowly until touched */
  spin?: boolean
  className?: string
  label?: string
}

type View = CamView & {
  spinning: boolean
  to: { yaw: number; pitch: number; zoom: number; panX: number; panY: number } | null
  drag: null | { x: number; y: number; yaw: number; pitch: number; panX: number; panY: number; pan: boolean; moved: boolean; byTool: boolean; gizmo?: boolean }
}

const GIZMO = [
  { axis: 'x', label: 'X', v: [1, 0, 0] as V3, color: '#d9534f', view: 'right' as ViewName },
  { axis: 'y', label: 'Y', v: [0, 1, 0] as V3, color: '#5aa83a', view: 'top' as ViewName },
  { axis: 'z', label: 'Z', v: [0, 0, 1] as V3, color: '#3d7fd6', view: 'front' as ViewName },
]

function shortWay(from: number, to: number) {
  while (to - from > Math.PI) to -= 2 * Math.PI
  while (from - to > Math.PI) to += 2 * Math.PI
  return to
}

/** Finished solder (or lead): its colour, and width in inches. */
type Metal = { color: string } & SeamPlan

/** Lead lines and pieces sorted onto the faces they lie on. */
function sceneFor(faces: ObjectFace[], netFaces: ObjectFace[], pieces: ViewPiece[], lines: LeadLine[], tints?: (string | null)[], metal?: Metal, copper: CopperLine[] = [], fittings: Fitting[] = []): SceneData {
  const o = { params: {} as Object3D['params'], faces: netFaces }
  const perFace: Pt[][][] = faces.map(() => [])
  for (const l of lines) for (const part of splitByFace(o, l)) perFace[part.face]?.push(part.pts)
  const onFace: { pts: Pt[]; width: number }[][] = faces.map(() => [])
  for (const c of tapeFirst(copper)) for (const part of splitByFace(o, c)) onFace[part.face]?.push({ pts: part.pts, width: c.width })
  const parts: FaceShape[][] = faces.map(() => [])
  for (const s of placedShapes(fittings, o)) parts[s.face]?.push({ pts: s.pts, closed: s.closed, wire: s.wire, color: shapeColor(s), kind: s.of.kind, main: s.fill === 'metal' || s.fill === 'gem' })
  const sf: SceneFace[] = faces.map((f, i) => {
    const net = netFaces[i].net
    const mine = pieces.filter((p) => {
      const q = p.outer.reduce((a, b) => ({ x: a.x + b.x / p.outer.length, y: a.y + b.y / p.outer.length }), { x: 0, y: 0 })
      return pointInPolygon(q, net) || p.outer.every((w) => pointInPolygon(w, net))
    })
    return { net, xyz: f.xyz, pieces: mine.length ? mine : [{ outer: net, color: null }], lines: perFace[i], bands: metal?.wider && mine.flatMap((p) => p.bands ?? []), copper: onFace[i], hardware: parts[i], tint: tints?.[i] ?? null }
  })
  let size = 1
  const pts = faces.flatMap((f) => f.xyz)
  if (pts.length) size = Math.max(...[0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))))
  // solder at its real width, but never too thin to see
  if (metal) return { faces: sf, lead: Math.max(metal.width, size * 0.004), edge: Math.max(metal.width, size * 0.004), band: metal.wider && metal.wider.width / 2, metal: metal.color }
  return { faces: sf, lead: Math.max(0.07, size * 0.006), edge: Math.max(0.11, size * 0.01) }
}

/**
 * The object in 3D: WebGL glass with a 2D layer on top for letters, the axis
 * gizmo and tool handles (a plain 2D drawing where WebGL is missing). Works
 * like Blender's viewport: middle-drag or drag on the gizmo to orbit,
 * Shift-drag or right-drag to pan, scroll to zoom, numpad keys for views.
 */
export function Viewer3D(props: Props) {
  const { object, size = 280, fold = 1, seamLabels = false, highlight = null, picked = null, view: jump, tool = null, digitViews = true, spin = true } = props
  const W = props.width ?? size
  const H = props.height ?? props.width ?? size
  const glCanvas = useRef<HTMLCanvasElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<View>({ ...VIEWS.home, zoom: 1, panX: 0, panY: 0, ortho: false, spinning: spin, to: null, drag: null })
  const before = useRef<{ yaw: number; pitch: number; zoom: number; panX: number; panY: number } | null>(null)
  const gaps = useRef(props.gaps)
  gaps.current = props.gaps
  const glass = useRef<GlassScene | null>(null)
  const ctxRef = useRef<ViewCtx | null>(null)
  const hoverRef = useRef<number | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; zoom: number; mx: number; my: number; panX: number; panY: number } | null>(null)
  const cbs = useRef({ onPick: props.onPick, onHover: props.onHover, tool, nav: props.nav ?? 'mouse', onFit: props.onFit })
  cbs.current = { onPick: props.onPick, onHover: props.onHover, tool, nav: props.nav ?? 'mouse', onFit: props.onFit }

  // what's shown: posed object faces with their glass, or the given faces
  const { ajar, hardware } = props
  const shown = useMemo(() => {
    const doors = hardware && ajar && Object.values(ajar).some((a) => a > 0) ? doorsOf(hardware).filter((d) => ajar[d.h.id]) : []
    const swing = (fs: ObjectFace[], id: (i: number) => string | undefined) => (doors.length ? fs.map((f, i) => {
      const d = doors.find((x) => x.face === id(i))
      return d ? { ...f, xyz: f.xyz.map((p) => rotateAbout(p, d.turn.o, d.turn.u, (ajar![d.h.id] * Math.PI) / 180)) } : f
    }) : fs)
    if (props.display) {
      const d = { ...props.display, faces: swing(props.display.faces, (i) => hardware?.faces[i]?.id) }
      return { faces: d.faces, net: d.faces, scene: sceneFor(d.faces, d.faces, d.pieces ?? [], d.lines ?? [], d.tints, props.metal) }
    }
    if (!object) return { faces: [] as ObjectFace[], net: [] as ObjectFace[], scene: { faces: [], lead: 0.07, edge: 0.11 } as SceneData }
    const posed = foldedFaces(object, fold)
    const faces = swing(object.faces.map((f, i) => ({ ...f, xyz: posed[i] })), (i) => object.faces[i].id)
    const tints = object.faces.map((_, i) => (i === picked ? '#e08a14' : null))
    return { faces, net: object.faces, scene: sceneFor(faces, object.faces, props.pieces ?? [], props.lines ?? [], tints, props.metal, props.copper, props.fittings) }
  }, [props.display, object, fold, props.pieces, props.lines, props.copper, props.fittings, picked, ajar, hardware, props.metal])
  const frameSrc = props.frameFaces ?? object?.faces ?? shown.faces
  const { mirrors, marks, marks3 } = props
  const data = useRef({ shown, frameSrc, seamLabels, highlight, picked, object, mirrors, marks, marks3 })
  data.current = { shown, frameSrc, seamLabels, highlight, picked, object, mirrors, marks, marks3 }

  useEffect(() => {
    glass.current?.setData(shown.scene)
  }, [shown])

  const own = object?.params.kind === 'mesh' && fold === 1 ? object.params.mesh : null
  const metalOf = props.hardware === undefined ? own : props.hardware
  const metal = useMemo(() => (metalOf ? hardwareSolids(metalOf, props.pickedHardware, ajar) : null), [metalOf, props.pickedHardware, ajar])
  const metalRef = useRef(metal)
  metalRef.current = metal
  useEffect(() => glass.current?.setMetal(metal), [metal])

  const goTo = (name: ViewName, keepZoom = true) => {
    const v = view.current
    const t = VIEWS[name]
    v.spinning = false
    v.to = { yaw: shortWay(v.yaw, t.yaw), pitch: t.pitch, zoom: keepZoom ? v.zoom : 1, panX: keepZoom ? v.panX : 0, panY: keepZoom ? v.panY : 0 }
  }
  /** Look straight at a face (or at a point) and centre it. */
  const frameOn = (face: number | null, point?: V3, below = 0) => {
    const ctx = ctxRef.current
    const d = data.current
    if (!ctx) return
    const v = view.current
    v.spinning = false
    let target: V3
    let yaw = v.yaw, pitch = v.pitch, zoom = v.zoom
    if (face !== null && d.shown.faces[face]) {
      const f = d.shown.faces[face]
      const o = faceOnView(faceNormal(f.xyz))
      yaw = shortWay(v.yaw, o.yaw)
      pitch = o.pitch
      target = f.xyz.reduce((a, p) => [a[0] + p[0] / f.xyz.length, a[1] + p[1] / f.xyz.length, a[2] + p[2] / f.xyz.length] as V3, [0, 0, 0] as V3)
      const rf = Math.max(...f.xyz.map((p) => Math.hypot(p[0] - target[0], p[1] - target[1], p[2] - target[2]))) || 1
      zoom = Math.max(0.2, Math.min(12, (0.85 * ctx.frame.radius) / rf))
      // with a bar along the top: as large as fits under it
      for (let i = 0; below && i < 3; i++) {
        const c = camera({ ...v, yaw, pitch, zoom, panX: 0, panY: 0 }, ctx.frame)
        const s = f.xyz.map((p) => c.proj(p))
        const w = (Math.max(...s.map((p) => p.x)) - Math.min(...s.map((p) => p.x))) / ctx.dpr, h = (Math.max(...s.map((p) => p.y)) - Math.min(...s.map((p) => p.y))) / ctx.dpr
        zoom = Math.max(0.2, Math.min(12, zoom * Math.min((ctx.w - 160) / w, (ctx.h - below - 50) / h)))
      }
    } else if (point) target = point
    else return
    const cam = camera({ ...v, yaw, pitch, zoom, panX: 0, panY: 0 }, ctx.frame)
    const p = cam.proj(target)
    const Wd = ctx.w * ctx.dpr, Hd = ctx.h * ctx.dpr
    // the middle of what's seen, which on a sloping outline isn't the average of its corners
    const ys = face !== null && below ? d.shown.faces[face].xyz.map((q) => cam.proj(q).y) : [p.y]
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    v.to = { yaw, pitch, zoom, panX: (Wd / 2 - p.x) / ctx.dpr, panY: (Hd / 2 - y) / ctx.dpr + (below ? below / 2 - 10 : 0) }
  }
  useEffect(() => {
    if (!jump) return
    const v = view.current
    if (jump.keep) before.current ??= { yaw: v.yaw, pitch: v.pitch, zoom: v.zoom, panX: v.panX, panY: v.panY }
    if (jump.back) {
      if (before.current) v.to = { ...before.current, yaw: shortWay(v.yaw, before.current.yaw) }
      before.current = null
    } else if (jump.name) goTo(jump.name, jump.name !== 'home')
    else if (jump.face !== undefined || jump.point) frameOn(jump.face ?? null, jump.point, jump.keep ? 100 : 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump])

  useEffect(() => {
    const g = glCanvas.current ? createGlassScene(glCanvas.current) : null
    glass.current = g
    if (g) g.setData(data.current.shown.scene)
    g?.setMetal(metalRef.current)
    return () => {
      g?.dispose()
      glass.current = null
    }
  }, [])

  useEffect(() => {
    const cv = canvas.current!
    const g = cv.getContext('2d')!
    let raf = 0
    let last = performance.now()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const draw = () => {
      const d = data.current
      const dpr = window.devicePixelRatio || 1
      const Wd = Math.round(W * dpr), Hd = Math.round(H * dpr)
      if (cv.width !== Wd || cv.height !== Hd) {
        cv.width = Wd
        cv.height = Hd
      }
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, Wd, Hd)
      const v = view.current
      const frame = frameOf(d.frameSrc.map((f) => f.xyz), Wd, dpr, Hd)
      const cam = camera(v, frame)
      const faces = d.shown.faces
      const screenFaces: ScreenFace[] = faces.map((f, i) => {
        const n = faceNormal(f.xyz)
        const facing = v.ortho ? cam.turn(...n)[2] > 0 : (() => {
          // in perspective a face faces us if the eye is on its outer side
          const eye = cam.basis.toEye
          const c = frame.c
          const R = frame.radius * 4
          const eyePos: V3 = [c[0] + eye[0] * R, c[1] + eye[1] * R, c[2] + eye[2] * R]
          const p = f.xyz[0]
          return (eyePos[0] - p[0]) * n[0] + (eyePos[1] - p[1]) * n[1] + (eyePos[2] - p[2]) * n[2] > 0
        })()
        return { i, f, normal: n, facing, screen: f.xyz.map((p) => {
          const s = cam.proj(p)
          return { x: s.x / dpr, y: s.y / dpr }
        }) }
      })
      const ctx: ViewCtx = {
        cam,
        frame,
        dpr,
        w: W,
        h: H,
        faces: screenFaces,
        toScreen: (p) => {
          const s = cam.proj(p)
          return { x: s.x / dpr, y: s.y / dpr, z: s.z }
        },
        hit: (q) => {
          let best: { face: number; net: Pt; xyz: V3 } | null = null
          let bz = -Infinity
          for (const sf of screenFaces) {
            if (!pointInPolygon(q, sf.screen)) continue
            const net = cam.unproject(d.shown.net[sf.i] ? { ...sf.f, net: d.shown.net[sf.i].net } : sf.f, q.x * dpr, q.y * dpr)
            if (!net) continue
            const xyz = faceTo3D({ ...sf.f, net: d.shown.net[sf.i].net })(net)
            const z = cam.depth(xyz).z
            if (z > bz) {
              bz = z
              best = { face: sf.i, net, xyz }
            }
          }
          return best
        },
        onFace: (face, q) => {
          const f = faces[face]
          if (!f) return null
          return cam.unproject({ ...f, net: d.shown.net[face].net }, q.x * dpr, q.y * dpr)
        },
        inchPerPx: (face, q) => {
          const f = faces[face]
          if (!f) return 0.05
          const nf = { ...f, net: d.shown.net[face].net }
          const a = cam.unproject(nf, q.x * dpr, q.y * dpr), b = cam.unproject(nf, (q.x + 10) * dpr, q.y * dpr), c = cam.unproject(nf, q.x * dpr, (q.y + 10) * dpr)
          if (!a || !b || !c) return 0.05
          return (Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - a.x, c.y - a.y)) / 20
        },
        redraw: () => {},
      }
      ctxRef.current = ctx
      if (glass.current) glass.current.render(cam, Wd, Hd)
      else paint2D(g, cam, d.shown.scene, screenFaces, dpr)
      // picked / hovered faces
      const hover = hoverRef.current
      for (const sf of screenFaces) {
        if (sf.i !== d.highlight && sf.i !== hover) continue
        if (sf.i === d.picked) continue
        g.beginPath()
        sf.screen.forEach((q, k) => (k ? g.lineTo(q.x * dpr, q.y * dpr) : g.moveTo(q.x * dpr, q.y * dpr)))
        g.closePath()
        g.fillStyle = 'rgba(61,127,214,0.16)'
        g.fill()
        g.strokeStyle = '#3d7fd6'
        g.lineWidth = 2.5 * dpr
        g.stroke()
      }
      if (d.picked !== null && screenFaces[d.picked]) {
        const sf = screenFaces[d.picked]
        g.beginPath()
        sf.screen.forEach((q, k) => (k ? g.lineTo(q.x * dpr, q.y * dpr) : g.moveTo(q.x * dpr, q.y * dpr)))
        g.closePath()
        g.strokeStyle = '#e08a14'
        g.lineWidth = 3 * dpr
        g.stroke()
      }
      if (d.object) {
        /** A line of the flat drawing, where it lies on the object. */
        const onObject = (l: { p0: Pt; p1: Pt; c1?: Pt; c2?: Pt }, color: string) => {
          for (const part of splitByFace(d.object!, l)) {
            const sf = screenFaces[part.face]
            if (!sf) continue
            const to3 = faceTo3D({ ...faces[part.face], net: d.shown.net[part.face].net })
            // along an edge, either of the faces that meet there will do to see it by
            const [a, b] = [part.pts[0], part.pts[part.pts.length - 1]]
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
            const front = sf.facing || screenFaces.some((o) => o.facing && d.shown.net[o.i].net.some((q, k, net) => nearestOnLine({ id: '', p0: q, p1: net[(k + 1) % net.length] }, mid).d < 1e-3))
            strokeGlow(g, part.pts.map((q) => cam.proj(to3(q))), dpr, color, front)
          }
        }
        for (const [p0, p1] of d.mirrors ?? []) onObject({ p0, p1 }, MIRROR)
        for (const m of d.marks ?? []) onObject(m.line, m.color)
      }
      for (const m of d.marks3 ?? []) {
        const pts = m.pts.map((q) => cam.proj(q))
        if (m.fill) {
          g.beginPath()
          for (const q of pts) g.lineTo(q.x, q.y)
          g.closePath()
          g.fillStyle = `${m.color}40`
          g.fill()
          pts.push(pts[0])
        }
        strokeGlow(g, pts, dpr, m.color)
      }
      if (d.seamLabels && d.object) {
        const inset = frame.radius * 0.06
        g.font = `600 ${Math.round(11 * dpr)}px system-ui, sans-serif`
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        for (const tag of seamTags(d.object, inset)) {
          const sf = screenFaces[tag.face]
          if (!sf?.facing) continue
          const q = cam.proj(faceTo3D({ ...faces[tag.face], net: d.shown.net[tag.face].net })(tag.at))
          const w = g.measureText(tag.label).width + 6 * dpr
          g.fillStyle = 'rgba(255,255,255,0.9)'
          g.strokeStyle = '#b5520f'
          g.lineWidth = dpr
          g.beginPath()
          g.roundRect(q.x - w / 2, q.y - 7 * dpr, w, 14 * dpr, 4 * dpr)
          g.fill()
          g.stroke()
          g.fillStyle = '#b5520f'
          g.fillText(tag.label, q.x, q.y + 0.5 * dpr)
        }
      }
      if (gaps.current?.length) drawGaps(g, ctx, gaps.current)
      cbs.current.tool?.draw?.(g, ctx)
      drawGizmo(g, cam, Wd, dpr, gizmoHits)
    }
    const gizmoHits: { x: number; y: number; r: number; view: ViewName; ring?: boolean }[] = []
    gizmoRef.current = gizmoHits
    const tick = (now: number) => {
      const v = view.current
      const dt = now - last
      last = now
      if (v.spinning && !reduce) v.yaw += dt * 0.0004
      if (v.to) {
        const k = reduce ? 1 : Math.min(1, dt / 90)
        const to = v.to
        v.yaw += (to.yaw - v.yaw) * k
        v.pitch += (to.pitch - v.pitch) * k
        v.zoom += (to.zoom - v.zoom) * k
        v.panX += (to.panX - v.panX) * k
        v.panY += (to.panY - v.panY) * k
        if (Math.abs(to.yaw - v.yaw) + Math.abs(to.pitch - v.pitch) + Math.abs(to.zoom - v.zoom) + Math.abs(to.panX - v.panX) + Math.abs(to.panY - v.panY) < 1e-3) {
          Object.assign(v, to)
          v.to = null
        }
      }
      draw()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [W, H])
  const gizmoRef = useRef<{ x: number; y: number; r: number; view: ViewName; ring?: boolean }[]>([])

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const info = (e: React.PointerEvent): PointerInfo => ({ q: local(e), button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, e })
  const faceUnder = (q: Pt) => ctxRef.current?.hit(q)?.face ?? null

  const down = (e: React.PointerEvent) => {
    const v = view.current
    v.spinning = false
    v.to = null
    canvas.current!.focus({ preventScroll: true })
    ;(e.target as Element).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      // two fingers: pinch to zoom, move to pan
      const [a, b] = [...pointers.current.values()]
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: v.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, panX: v.panX, panY: v.panY }
      v.drag = null
      return
    }
    const p = info(e)
    const q = p.q
    const onGizmo = gizmoRef.current.some((k) => Math.hypot(k.x - q.x, k.y - q.y) <= (k.ring ? k.r : k.r + 2))
    const orbitBtn = e.button === 1 || (e.button === 0 && e.altKey && !cbs.current.tool)
    const panBtn = e.button === 2 || (e.button === 0 && e.shiftKey && !cbs.current.tool) || (e.button === 1 && e.shiftKey)
    let byTool = false
    // right-click goes to the tool first (to cancel an operation); a right-drag it doesn't take pans
    if (!onGizmo && !orbitBtn && (!panBtn || e.button === 2) && ctxRef.current && cbs.current.tool?.down?.(p, ctxRef.current)) byTool = true
    v.drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, panX: v.panX, panY: v.panY, pan: (panBtn && !(e.button === 1 && !e.shiftKey)) || (!byTool && e.button === 0 && e.shiftKey), moved: false, byTool, gizmo: onGizmo }
  }
  // what's under the pointer changes the cursor, without drawing the page again
  const showCursor = () => {
    const c = cbs.current.tool?.cursor?.()
    if (c && canvas.current) canvas.current.style.cursor = c
  }
  const move = (e: React.PointerEvent) => {
    const v = view.current
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const pc = pinch.current
      v.zoom = Math.max(0.2, Math.min(12, pc.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / (pc.d || 1))))
      v.panX = pc.panX + (a.x + b.x) / 2 - pc.mx
      v.panY = pc.panY + (a.y + b.y) / 2 - pc.my
      return
    }
    const ctx = ctxRef.current
    const p = info(e)
    if (!v.drag) {
      const took = ctx && cbs.current.tool?.move?.(p, ctx, false)
      showCursor()
      if (took) return
      const f = faceUnder(p.q)
      if (f !== hoverRef.current) {
        hoverRef.current = f
        cbs.current.onHover?.(f)
      }
      return
    }
    const dx = e.clientX - v.drag.x, dy = e.clientY - v.drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) v.drag.moved = true
    if (v.drag.byTool) {
      if (ctx) cbs.current.tool?.move?.(p, ctx, true)
      showCursor()
      return
    }
    if (v.drag.pan) {
      v.panX = v.drag.panX + dx
      v.panY = v.drag.panY + dy
    } else if (v.drag.moved || v.drag.gizmo) {
      v.yaw = v.drag.yaw + dx * 0.01
      v.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v.drag.pitch + dy * 0.01))
    }
  }
  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null
      view.current.drag = null
      return
    }
    const v = view.current
    const d = v.drag
    v.drag = null
    if (!d || e.type === 'pointercancel') return
    const p = info(e)
    if (d.byTool) {
      if (ctxRef.current) cbs.current.tool?.up?.(p, ctxRef.current)
      return
    }
    if (d.moved) return
    if (ctxRef.current && cbs.current.tool?.click?.(p, ctxRef.current)) return
    const q = p.q
    const knob = gizmoRef.current.find((k) => !k.ring && Math.hypot(k.x - q.x, k.y - q.y) <= k.r)
    if (knob) {
      // clicking the axis you already look along looks from the other side
      const name = knob.view
      const t = VIEWS[name]
      const same = Math.abs(t.pitch - v.pitch) < 0.01 && Math.cos(t.yaw - v.yaw) > 0.999
      goTo(same ? ({ right: 'left', top: 'bottom', front: 'back' } as Record<string, ViewName>)[name] : name)
      return
    }
    if (d.gizmo) return
    if (e.button === 0) cbs.current.onPick?.(faceUnder(q))
  }
  const leave = () => {
    cbs.current.tool?.leave?.()
    if (hoverRef.current !== null) {
      hoverRef.current = null
      cbs.current.onHover?.(null)
    }
  }
  useEffect(() => {
    // wheel must not scroll the page, so it can't be a passive React listener
    const cv = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (ctxRef.current && cbs.current.tool?.wheel?.(e, ctxRef.current)) return
      const v = view.current
      v.spinning = false
      v.to = null
      if (cbs.current.nav === 'trackpad' && !e.ctrlKey) {
        // two fingers turn the view; with Shift they slide it (pinching arrives as Ctrl + wheel)
        if (e.shiftKey) {
          v.panX -= e.deltaX || e.deltaY
          v.panY -= e.deltaX ? e.deltaY : 0
        } else {
          v.yaw -= e.deltaX * 0.006
          v.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v.pitch - e.deltaY * 0.006))
        }
        return
      }
      const r = cv.getBoundingClientRect()
      const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      const zoom = Math.max(0.2, Math.min(12, v.zoom * k))
      // zoom about the pointer
      const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2
      const f = zoom / v.zoom
      v.panX = mx - (mx - v.panX) * f
      v.panY = my - (my - v.panY) * f
      v.zoom = zoom
    }
    cv.addEventListener('wheel', wheel, { passive: false })
    return () => cv.removeEventListener('wheel', wheel)
  }, [])
  const key = (e: React.KeyboardEvent) => {
    const v = view.current
    const ctx = ctxRef.current
    let handled = true
    if (ctx && cbs.current.tool?.key?.(e, ctx)) {
      // the tool took it
    } else {
      const k = e.code
      const opp = e.ctrlKey || e.metaKey
      const step = Math.PI / 12
      const digit = digitViews && !e.altKey
      if (k === 'Numpad1' || (digit && k === 'Digit1')) goTo(opp ? 'back' : 'front')
      else if (k === 'Numpad3' || (digit && k === 'Digit3')) goTo(opp ? 'left' : 'right')
      else if (k === 'Numpad7' || (digit && k === 'Digit7')) goTo(opp ? 'bottom' : 'top')
      else if (k === 'Numpad5' || (digit && k === 'Digit5')) v.ortho = !v.ortho
      else if (k === 'Numpad9') goTo(v.pitch > 0 ? 'bottom' : 'top')
      else if (k === 'Home' || (k === 'KeyF' && !e.ctrlKey)) {
        cbs.current.onFit?.()
        goTo('home', false)
      }
      else if (k === 'NumpadDecimal' || k === 'Period') {
        const ff = cbs.current.tool?.focusFace?.() ?? null
        const pl = cbs.current.tool?.focusPlane?.() ?? null
        const fp = cbs.current.tool?.focus?.()
        if (ff !== null) frameOn(ff)
        else if (pl) {
          const o = faceOnView(pl.n)
          v.to = { yaw: shortWay(v.yaw, o.yaw), pitch: o.pitch, zoom: v.zoom, panX: 0, panY: 0 }
        } else if (fp) frameOn(null, fp)
        else if (data.current.picked !== null) frameOn(data.current.picked)
        else goTo('home', false)
      } else if (k === 'Numpad4' || (k === 'ArrowLeft' && !cbs.current.tool)) v.to = { yaw: v.yaw - step, pitch: v.pitch, zoom: v.zoom, panX: v.panX, panY: v.panY }
      else if (k === 'Numpad6' || (k === 'ArrowRight' && !cbs.current.tool)) v.to = { yaw: v.yaw + step, pitch: v.pitch, zoom: v.zoom, panX: v.panX, panY: v.panY }
      else if (k === 'Numpad8' || (k === 'ArrowUp' && !cbs.current.tool)) v.to = { yaw: v.yaw, pitch: Math.min(Math.PI / 2, v.pitch + step), zoom: v.zoom, panX: v.panX, panY: v.panY }
      else if (k === 'Numpad2' || (k === 'ArrowDown' && !cbs.current.tool)) v.to = { yaw: v.yaw, pitch: Math.max(-Math.PI / 2, v.pitch - step), zoom: v.zoom, panX: v.panX, panY: v.panY }
      else if (k === 'NumpadAdd' || (k === 'Equal' && !e.ctrlKey)) v.to = { yaw: v.yaw, pitch: v.pitch, zoom: Math.min(12, v.zoom * 1.25), panX: v.panX, panY: v.panY }
      else if (k === 'NumpadSubtract' || (k === 'Minus' && !e.ctrlKey)) v.to = { yaw: v.yaw, pitch: v.pitch, zoom: Math.max(0.2, v.zoom / 1.25), panX: v.panX, panY: v.panY }
      else if (k === 'Escape' && data.current.picked !== null) cbs.current.onPick?.(null)
      else handled = false
    }
    if (handled) {
      v.spinning = false
      e.preventDefault()
      // keep the app's own shortcuts (number keys switch steps) out of it while the view has focus
      e.stopPropagation()
      e.nativeEvent.stopImmediatePropagation()
    }
  }
  const cursor = tool?.cursor?.() ?? 'grab'
  // a tool may have changed it since
  useEffect(() => {
    if (canvas.current) canvas.current.style.cursor = tool?.cursor?.() ?? 'grab'
  }, [tool])
  return (
    <div className={`viewer3d ${props.className ?? ''}`} style={{ width: W, height: H }}>
      <canvas ref={glCanvas} className="viewer3d-gl" style={{ width: W, height: H }} aria-hidden />
      <canvas
        ref={canvas}
        className="viewer3d-canvas"
        tabIndex={0}
        style={{ width: W, height: H, cursor }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={leave}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={key}
        aria-label={props.label ?? '3D view of the object. Middle-drag or drag the axis ball to orbit, Shift-drag to pan, scroll to zoom. Keys: 1 front, 3 side, 7 top, 5 perspective, F to fit, period to frame the selection.'}
        role="img"
      />
    </div>
  )
}

/** The axis gizmo, top right: click a letter to look along it, drag the ball to orbit. */
function drawGizmo(g: CanvasRenderingContext2D, cam: ReturnType<typeof camera>, W: number, dpr: number, hits: { x: number; y: number; r: number; view: ViewName; ring?: boolean }[]) {
  hits.length = 0
  const gx = W - 34 * dpr, gy = 34 * dpr, gr = 21 * dpr
  const ends = GIZMO.map((a) => ({ a, p: cam.turn(...a.v) })).sort((x, y) => x.p[2] - y.p[2])
  g.beginPath()
  g.arc(gx, gy, gr + 10 * dpr, 0, Math.PI * 2)
  g.fillStyle = 'rgba(255,255,255,0.6)'
  g.fill()
  hits.push({ x: gx / dpr, y: gy / dpr, r: gr / dpr + 10, view: 'home', ring: true })
  for (const { a, p } of ends) {
    const x = gx + p[0] * gr, y = gy - p[1] * gr
    g.strokeStyle = a.color
    g.lineWidth = 2 * dpr
    g.beginPath()
    g.moveTo(gx, gy)
    g.lineTo(x, y)
    g.stroke()
    g.beginPath()
    g.arc(x, y, 7 * dpr, 0, Math.PI * 2)
    g.fillStyle = a.color
    g.globalAlpha = p[2] < -0.1 ? 0.55 : 1
    g.fill()
    g.globalAlpha = 1
    g.fillStyle = '#fff'
    g.font = `700 ${Math.round(9 * dpr)}px system-ui, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(a.label, x, y + 0.5 * dpr)
    hits.unshift({ x: x / dpr, y: y / dpr, r: 9, view: a.view })
  }
}

/** Without WebGL: faces painted back to front on the 2D canvas. */
function paint2D(g: CanvasRenderingContext2D, cam: ReturnType<typeof camera>, scene: SceneData, faces: ScreenFace[], dpr: number) {
  const light: V3 = [-0.4, 0.7, 0.6]
  const ll = Math.hypot(...light)
  const order = faces.map((sf) => ({ sf, depth: sf.f.xyz.reduce((a, p) => a + cam.depth(p).z, 0) / sf.f.xyz.length })).sort((a, b) => a.depth - b.depth)
  const lw = Math.max(1, 1.6 * dpr)
  const metal = scene.metal ?? LEAD
  for (const { sf } of order) {
    const face = scene.faces[sf.i]
    if (!face) continue
    const to3 = faceTo3D({ name: '', net: face.net, xyz: face.xyz })
    const n = sf.normal
    const lit = 0.55 + 0.45 * Math.max(0, (n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / ll)
    const path = (pts: Pt[]) => {
      g.beginPath()
      pts.forEach((q, k) => {
        const s = cam.proj(to3(q))
        if (k) g.lineTo(s.x, s.y)
        else g.moveTo(s.x, s.y)
      })
      g.closePath()
    }
    for (const p of face.pieces) {
      path(p.outer)
      const [r, gg, b] = rgb(p.color ?? CLEAR)
      const m = sf.facing ? lit : lit * 0.7
      g.fillStyle = `rgba(${Math.round(r * m)},${Math.round(gg * m)},${Math.round(b * m)},${p.color ? (sf.facing ? 0.86 : 0.55) : 0.35})`
      g.fill()
      g.strokeStyle = sf.facing ? metal + 'f2' : metal + '73'
      g.lineWidth = lw
      g.stroke()
    }
    g.strokeStyle = sf.facing ? metal + 'f2' : metal + '73'
    g.lineWidth = lw
    for (const line of face.lines) {
      g.beginPath()
      line.forEach((q, k) => {
        const s = cam.proj(to3(q))
        if (k) g.lineTo(s.x, s.y)
        else g.moveTo(s.x, s.y)
      })
      g.stroke()
    }
    g.strokeStyle = sf.facing ? '#b8642f' : 'rgba(184,100,47,0.5)'
    for (const c of face.copper ?? []) {
      g.beginPath()
      c.pts.forEach((q, k) => {
        const s = cam.proj(to3(q))
        if (k) g.lineTo(s.x, s.y)
        else g.moveTo(s.x, s.y)
      })
      g.stroke()
    }
    for (const s of face.hardware ?? []) {
      if (s.wire) {
        g.beginPath()
        s.pts.concat(s.closed ? [s.pts[0]] : []).forEach((q, k) => {
          const c = cam.proj(to3(q))
          if (k) g.lineTo(c.x, c.y)
          else g.moveTo(c.x, c.y)
        })
        g.strokeStyle = s.color
        g.lineWidth = lw * 1.6
        g.stroke()
      } else {
        path(s.pts)
        g.fillStyle = s.color
        g.fill()
      }
    }
    path(face.net)
    if (face.tint) {
      g.fillStyle = face.tint + '55'
      g.fill()
    }
    g.strokeStyle = sf.facing ? metal : metal + '80'
    g.lineWidth = lw * 1.8
    g.stroke()
  }
}

/** Pieces with their glass colours, for the viewer. */
export function viewPieces(pieces: Piece[], colorOf: (id: string) => string | null, wider?: SeamPlan['wider']): ViewPiece[] {
  return pieces.map((p) => ({ id: p.id, outer: p.outer, holes: p.holes, color: colorOf(p.id), ...(wider?.ids.has(p.id) && { bands: widerBand(p, wider.width) }) }))
}
