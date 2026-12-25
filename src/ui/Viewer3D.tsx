import { useEffect, useRef } from 'react'
import { foldedFaces, seamTags } from '../geometry/assembly'
import { faceNormal, faceTo3D } from '../geometry/object3d'
import { pointInPolygon } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import type { Object3D, ObjectFace, Pt, V3 } from '../model/types'

export type ViewPiece = { outer: Pt[]; color: string | null }

const CLEAR = '#dfe8ea'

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

type Props = {
  object: Object3D
  pieces: ViewPiece[]
  size?: number
  /** 1 = folded up, 0 = laid flat */
  fold?: number
  /** letters on the edges that are apart in the flat layout */
  seamLabels?: boolean
  /** a face to outline (hovered in the net, or picked) */
  highlight?: number | null
  picked?: number | null
  onPick?: (face: number | null) => void
  onHover?: (face: number | null) => void
  /** bump to jump to a named view from outside */
  view?: { name: ViewName; n: number }
}

type View = {
  yaw: number
  pitch: number
  zoom: number
  panX: number
  panY: number
  ortho: boolean
  spinning: boolean
  /** where a smooth view change is heading */
  to: { yaw: number; pitch: number; zoom: number; panX: number; panY: number } | null
  drag: null | { x: number; y: number; yaw: number; pitch: number; panX: number; panY: number; pan: boolean; moved: boolean }
}

const GIZMO = [
  { axis: 'x', label: 'X', v: [1, 0, 0] as V3, color: '#d9534f', view: 'right' as ViewName },
  { axis: 'y', label: 'Y', v: [0, 1, 0] as V3, color: '#5aa83a', view: 'top' as ViewName },
  { axis: 'z', label: 'Z', v: [0, 0, 1] as V3, color: '#3d7fd6', view: 'front' as ViewName },
]

/**
 * The object in 3D, drawn on a 2D canvas: faces back to front, each piece in
 * its glass colour (translucent, lit from the upper left), lead in dark grey.
 * Works like a 3D viewport: drag to orbit, Shift-drag or right-drag to pan,
 * scroll to zoom, number keys for views, click a face to pick it.
 */
export function Viewer3D({ object, pieces, size = 280, fold = 1, seamLabels = false, highlight = null, picked = null, onPick, onHover, view: jump }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<View>({ ...VIEWS.home, zoom: 1, panX: 0, panY: 0, ortho: false, spinning: true, to: null, drag: null })
  const data = useRef({ object, pieces, fold, seamLabels, highlight, picked })
  data.current = { object, pieces, fold, seamLabels, highlight, picked }
  // what is on screen, for picking: faces front-most last, and the gizmo's knobs
  const hits = useRef<{ faces: { i: number; pts: Pt[] }[]; gizmo: { x: number; y: number; r: number; view: ViewName }[] }>({ faces: [], gizmo: [] })
  const hoverRef = useRef<number | null>(null)
  const cbs = useRef({ onPick, onHover })
  cbs.current = { onPick, onHover }

  const goTo = (name: ViewName, keepZoom = true) => {
    const v = view.current
    const t = VIEWS[name]
    v.spinning = false
    // the short way round
    let yaw = t.yaw
    while (yaw - v.yaw > Math.PI) yaw -= 2 * Math.PI
    while (v.yaw - yaw > Math.PI) yaw += 2 * Math.PI
    v.to = { yaw, pitch: t.pitch, zoom: keepZoom ? v.zoom : 1, panX: keepZoom ? v.panX : 0, panY: keepZoom ? v.panY : 0 }
  }
  useEffect(() => {
    if (jump) goTo(jump.name, jump.name !== 'home')
  }, [jump])

  useEffect(() => {
    const cv = canvas.current!
    const ctx = cv.getContext('2d')!
    let raf = 0
    let last = performance.now()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const draw = () => {
      const { object: o, pieces: ps, fold: t, seamLabels: labels, highlight: hl, picked: pk } = data.current
      const dpr = window.devicePixelRatio || 1
      const W = size * dpr
      if (cv.width !== W) {
        cv.width = W
        cv.height = W
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, W, W)
      const posed = foldedFaces(o, t)
      const faces3: ObjectFace[] = o.faces.map((f, i) => ({ ...f, xyz: posed[i] }))
      const pts = posed.flat()
      const c: V3 = [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2) as V3
      const radius = Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]))) || 1
      const v = view.current
      const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch)
      const turn = (x: number, y: number, z: number): V3 => {
        const x1 = x * cy + z * sy
        const z1 = -x * sy + z * cy
        return [x1, y * cp - z1 * sp, y * sp + z1 * cp]
      }
      const rot = (p: V3): V3 => turn(p[0] - c[0], p[1] - c[1], p[2] - c[2])
      const scale = ((W * 0.36) / radius) * v.zoom
      const cam = radius * 4
      const proj = (p: V3) => {
        const r = rot(p)
        const k = v.ortho ? 1 : cam / Math.max(cam * 0.05, cam - r[2])
        return { x: W / 2 + v.panX * dpr + r[0] * scale * k, y: W / 2 + v.panY * dpr - r[1] * scale * k, z: r[2] }
      }
      const light: V3 = [-0.4, 0.7, 0.6]
      const ll = Math.hypot(...light)
      const faces = faces3.map((f, i) => {
        const normal = turn(...faceNormal(f.xyz))
        const depth = f.xyz.map(rot).reduce((a, p) => a + p[2], 0) / f.xyz.length
        return { f, i, normal, depth }
      })
      faces.sort((a, b) => a.depth - b.depth)
      const lw = Math.max(1, 1.6 * dpr)
      const screenFaces: { i: number; pts: Pt[] }[] = []
      const hover = hoverRef.current
      for (const { f, i, normal } of faces) {
        const to3 = faceTo3D(f)
        // in perspective a face faces us if the eye is on its outer side
        const facing = normal[2] > 0
        const lit = 0.55 + 0.45 * Math.max(0, (normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]) / ll)
        const net = o.faces[i].net
        const mine = ps.filter((p) => {
          const q = p.outer.reduce((a, b) => ({ x: a.x + b.x / p.outer.length, y: a.y + b.y / p.outer.length }), { x: 0, y: 0 })
          return pointInPolygon(q, net) || p.outer.every((w) => pointInPolygon(w, net))
        })
        const shapes = mine.length ? mine : [{ outer: net, color: null }]
        for (const p of shapes) {
          const sp2 = p.outer.map((q) => proj(to3(q)))
          ctx.beginPath()
          sp2.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)))
          ctx.closePath()
          const [r, g, b] = rgb(p.color ?? CLEAR)
          const m = facing ? lit : lit * 0.7
          ctx.fillStyle = `rgba(${Math.round(r * m)},${Math.round(g * m)},${Math.round(b * m)},${p.color ? (facing ? 0.86 : 0.55) : 0.35})`
          ctx.fill()
          ctx.strokeStyle = facing ? 'rgba(40,38,36,0.95)' : 'rgba(40,38,36,0.45)'
          ctx.lineWidth = lw
          ctx.lineJoin = 'round'
          ctx.stroke()
        }
        // the face edge: solder seams
        const edge = net.map((q) => proj(to3(q)))
        screenFaces.push({ i, pts: edge })
        ctx.beginPath()
        edge.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)))
        ctx.closePath()
        ctx.strokeStyle = facing ? '#2a2725' : 'rgba(42,39,37,0.5)'
        ctx.lineWidth = lw * 1.8
        ctx.stroke()
        if (i === pk || i === hl || i === hover) {
          ctx.fillStyle = i === pk ? 'rgba(230,140,20,0.28)' : 'rgba(61,127,214,0.18)'
          ctx.fill()
          ctx.strokeStyle = i === pk ? '#e08a14' : '#3d7fd6'
          ctx.lineWidth = lw * 2.2
          ctx.stroke()
        }
      }
      if (labels) {
        const inset = radius * 0.06
        ctx.font = `600 ${Math.round(11 * dpr)}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const facingNow = new Map(faces.map((f) => [f.i, f.normal[2] > 0]))
        for (const tag of seamTags(o, inset)) {
          if (!facingNow.get(tag.face)) continue
          const q = proj(faceTo3D(faces3[tag.face])(tag.at))
          const w = ctx.measureText(tag.label).width + 6 * dpr
          ctx.fillStyle = 'rgba(255,255,255,0.9)'
          ctx.strokeStyle = '#b5520f'
          ctx.lineWidth = dpr
          ctx.beginPath()
          ctx.roundRect(q.x - w / 2, q.y - 7 * dpr, w, 14 * dpr, 4 * dpr)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = '#b5520f'
          ctx.fillText(tag.label, q.x, q.y + 0.5 * dpr)
        }
      }
      // the axis gizmo, top right: click a letter to look along it
      const gx = W - 30 * dpr, gy = 30 * dpr, gr = 20 * dpr
      const knobs: { x: number; y: number; r: number; view: ViewName }[] = []
      const ends = GIZMO.map((a) => ({ a, p: turn(...a.v) })).sort((x, y) => x.p[2] - y.p[2])
      ctx.beginPath()
      ctx.arc(gx, gy, gr + 9 * dpr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.55)'
      ctx.fill()
      for (const { a, p } of ends) {
        const x = gx + p[0] * gr, y = gy - p[1] * gr
        ctx.strokeStyle = a.color
        ctx.lineWidth = 2 * dpr
        ctx.beginPath()
        ctx.moveTo(gx, gy)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x, y, 7 * dpr, 0, Math.PI * 2)
        ctx.fillStyle = a.color
        ctx.globalAlpha = p[2] < -0.1 ? 0.55 : 1
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.fillStyle = '#fff'
        ctx.font = `700 ${Math.round(9 * dpr)}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(a.label, x, y + 0.5 * dpr)
        knobs.push({ x: x / dpr, y: y / dpr, r: 9, view: a.view })
      }
      hits.current = { faces: screenFaces.map((f) => ({ i: f.i, pts: f.pts.map((q) => ({ x: q.x / dpr, y: q.y / dpr })) })), gizmo: knobs }
    }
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
  }, [size])

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const faceUnder = (q: Pt) => {
    const fs = hits.current.faces
    for (let k = fs.length - 1; k >= 0; k--) if (pointInPolygon(q, fs[k].pts)) return fs[k].i
    return null
  }
  const down = (e: React.PointerEvent) => {
    const v = view.current
    v.spinning = false
    v.to = null
    canvas.current!.focus({ preventScroll: true })
    v.drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, panX: v.panX, panY: v.panY, pan: e.shiftKey || e.button === 2, moved: false }
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const v = view.current
    if (!v.drag) {
      const f = faceUnder(local(e))
      if (f !== hoverRef.current) {
        hoverRef.current = f
        cbs.current.onHover?.(f)
      }
      return
    }
    const dx = e.clientX - v.drag.x, dy = e.clientY - v.drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) v.drag.moved = true
    if (v.drag.pan) {
      v.panX = v.drag.panX + dx
      v.panY = v.drag.panY + dy
    } else {
      v.yaw = v.drag.yaw + dx * 0.01
      v.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v.drag.pitch + dy * 0.01))
    }
  }
  const up = (e: React.PointerEvent) => {
    const v = view.current
    const d = v.drag
    v.drag = null
    if (!d || d.moved || e.type === 'pointercancel') return
    const q = local(e)
    const knob = hits.current.gizmo.find((k) => Math.hypot(k.x - q.x, k.y - q.y) <= k.r)
    if (knob) {
      // clicking the axis you already look along looks from the other side
      const name = knob.view
      const t = VIEWS[name]
      const same = Math.abs(Math.cos(t.yaw - v.yaw)) > 0.999 && Math.abs(t.pitch - v.pitch) < 0.01 && Math.cos(t.yaw - v.yaw) > 0
      goTo(same ? ({ right: 'left', top: 'bottom', front: 'back' } as Record<string, ViewName>)[name] : name)
      return
    }
    cbs.current.onPick?.(faceUnder(q))
  }
  const leave = () => {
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
      const v = view.current
      v.spinning = false
      v.to = null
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
    const k = e.code
    const opp = e.ctrlKey || e.metaKey
    const step = Math.PI / 12
    let handled = true
    if (k === 'Numpad1' || k === 'Digit1') goTo(opp ? 'back' : 'front')
    else if (k === 'Numpad3' || k === 'Digit3') goTo(opp ? 'left' : 'right')
    else if (k === 'Numpad7' || k === 'Digit7') goTo(opp ? 'bottom' : 'top')
    else if (k === 'Numpad5' || k === 'Digit5') v.ortho = !v.ortho
    else if (k === 'Home' || k === 'NumpadDecimal' || k === 'Period' || k === 'KeyF') goTo('home', false)
    else if (k === 'Numpad4' || k === 'ArrowLeft') v.to = { yaw: v.yaw - step, pitch: v.pitch, zoom: v.zoom, panX: v.panX, panY: v.panY }
    else if (k === 'Numpad6' || k === 'ArrowRight') v.to = { yaw: v.yaw + step, pitch: v.pitch, zoom: v.zoom, panX: v.panX, panY: v.panY }
    else if (k === 'Numpad8' || k === 'ArrowUp') v.to = { yaw: v.yaw, pitch: Math.min(Math.PI / 2, v.pitch + step), zoom: v.zoom, panX: v.panX, panY: v.panY }
    else if (k === 'Numpad2' || k === 'ArrowDown') v.to = { yaw: v.yaw, pitch: Math.max(-Math.PI / 2, v.pitch - step), zoom: v.zoom, panX: v.panX, panY: v.panY }
    else if (k === 'NumpadAdd' || k === 'Equal') v.to = { yaw: v.yaw, pitch: v.pitch, zoom: Math.min(12, v.zoom * 1.25), panX: v.panX, panY: v.panY }
    else if (k === 'NumpadSubtract' || k === 'Minus') v.to = { yaw: v.yaw, pitch: v.pitch, zoom: Math.max(0.2, v.zoom / 1.25), panX: v.panX, panY: v.panY }
    else if (k === 'Escape' && data.current.picked !== null) cbs.current.onPick?.(null)
    else handled = false
    if (handled) {
      v.spinning = false
      e.preventDefault()
      // keep the app's own shortcuts (1–6 switch steps) out of it while the view has focus
      e.stopPropagation()
      e.nativeEvent.stopImmediatePropagation()
    }
  }
  return (
    <canvas
      ref={canvas}
      className="viewer3d-canvas"
      tabIndex={0}
      style={{ width: size, height: size }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={leave}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={key}
      aria-label="3D view of the object. Drag to orbit, Shift-drag to pan, scroll to zoom. Keys: 1 front, 3 side, 7 top, 5 perspective, F to fit, arrows to turn."
      role="img"
    />
  )
}

/** Pieces with their glass colours, for the viewer. */
export function viewPieces(pieces: Piece[], colorOf: (id: string) => string | null): ViewPiece[] {
  return pieces.map((p) => ({ outer: p.outer, color: colorOf(p.id) }))
}
