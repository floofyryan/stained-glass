import { useEffect, useRef } from 'react'
import { faceNormal, faceTo3D } from '../geometry/object3d'
import { pointInPolygon } from '../geometry/polygon'
import type { Piece } from '../geometry/regions'
import type { Object3D, Pt, V3 } from '../model/types'

export type ViewPiece = { outer: Pt[]; color: string | null }

const CLEAR = '#dfe8ea'

function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

/**
 * The object folded up, drawn on a 2D canvas: faces back to front, each piece
 * in its glass colour (translucent, lit from the upper left), lead in dark grey.
 * Drag to turn it; it turns slowly by itself until touched.
 */
export function Viewer3D({ object, pieces, size = 280 }: { object: Object3D; pieces: ViewPiece[]; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ yaw: -0.6, pitch: 0.45, spinning: true, drag: null as null | { x: number; y: number; yaw: number; pitch: number } })
  const data = useRef({ object, pieces })
  data.current = { object, pieces }

  useEffect(() => {
    const cv = canvas.current!
    const ctx = cv.getContext('2d')!
    let raf = 0
    let last = performance.now()
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const draw = () => {
      const { object: o, pieces: ps } = data.current
      const dpr = window.devicePixelRatio || 1
      const W = size * dpr
      if (cv.width !== W) {
        cv.width = W
        cv.height = W
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, W, W)
      const pts = o.faces.flatMap((f) => f.xyz)
      const c: V3 = [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2) as V3
      const radius = Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]))) || 1
      const { yaw, pitch } = view.current
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
      const rot = (p: V3): V3 => {
        const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]
        const x1 = x * cy + z * sy
        const z1 = -x * sy + z * cy
        return [x1, y * cp - z1 * sp, y * sp + z1 * cp]
      }
      const scale = (W * 0.36) / radius
      const cam = radius * 4
      const proj = (p: V3) => {
        const r = rot(p)
        const k = cam / (cam - r[2])
        return { x: W / 2 + r[0] * scale * k, y: W / 2 - r[1] * scale * k, z: r[2] }
      }
      const light: V3 = [-0.4, 0.7, 0.6]
      const ll = Math.hypot(...light)
      const faces = o.faces.map((f, i) => {
        const n = rot(faceNormal(f.xyz).map((x, k) => x + c[k]) as V3)
        const n0 = rot(c)
        const normal: V3 = [n[0] - n0[0], n[1] - n0[1], n[2] - n0[2]]
        const depth = f.xyz.map(rot).reduce((a, p) => a + p[2], 0) / f.xyz.length
        return { f, i, normal, depth }
      })
      faces.sort((a, b) => a.depth - b.depth)
      const lw = Math.max(1, 1.6 * dpr)
      for (const { f, normal } of faces) {
        const to3 = faceTo3D(f)
        const facing = normal[2] > 0
        const lit = 0.55 + 0.45 * Math.max(0, (normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]) / ll)
        const mine = ps.filter((p) => {
          const q = p.outer.reduce((a, b) => ({ x: a.x + b.x / p.outer.length, y: a.y + b.y / p.outer.length }), { x: 0, y: 0 })
          return pointInPolygon(q, f.net) || p.outer.every((v) => pointInPolygon(v, f.net))
        })
        const shapes = mine.length ? mine : [{ outer: f.net, color: null }]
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
        const edge = f.net.map((q) => proj(to3(q)))
        ctx.beginPath()
        edge.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)))
        ctx.closePath()
        ctx.strokeStyle = facing ? '#2a2725' : 'rgba(42,39,37,0.5)'
        ctx.lineWidth = lw * 1.8
        ctx.stroke()
      }
    }
    const tick = (t: number) => {
      const v = view.current
      if (v.spinning && !reduce) v.yaw += (t - last) * 0.0004
      last = t
      draw()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [size])

  const down = (e: React.PointerEvent) => {
    const v = view.current
    v.spinning = false
    v.drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch }
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const v = view.current
    if (!v.drag) return
    v.yaw = v.drag.yaw + (e.clientX - v.drag.x) * 0.01
    v.pitch = Math.max(-1.4, Math.min(1.4, v.drag.pitch + (e.clientY - v.drag.y) * 0.01))
  }
  const up = () => {
    view.current.drag = null
  }
  return <canvas ref={canvas} className="viewer3d-canvas" style={{ width: size, height: size }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="3D view of the object. Drag to turn it." role="img" />
}

/** Pieces with their glass colours, for the viewer. */
export function viewPieces(pieces: Piece[], colorOf: (id: string) => string | null): ViewPiece[] {
  return pieces.map((p) => ({ outer: p.outer, color: colorOf(p.id) }))
}
