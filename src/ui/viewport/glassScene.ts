/**
 * The object drawn with WebGL (three.js): glass pieces as translucent faces,
 * lead as dark ribbons on the faces, with a real depth buffer so faces that
 * cross and inward corners come out right. The camera is camera3d's, so the
 * 2D overlay (letters, handles, picking) lines up exactly.
 */
import {
  BufferGeometry, Color, DoubleSide, BackSide, FrontSide, Float32BufferAttribute, Group, Matrix4, Mesh as TMesh, MeshBasicMaterial, PerspectiveCamera, Scene, ShapeUtils, Vector2, WebGLRenderer,
} from 'three'
import type { Camera } from '../../geometry/camera3d'
import type { Solids } from '../../hardware/shapes'
import { faceTo3D } from '../../geometry/object3d'
import type { Pt, V3 } from '../../model/types'
import { newell, vcross, vdot, vnorm, vsub } from '../../mesh/v3'

export type ScenePiece = { outer: Pt[]; holes?: Pt[][]; color: string | null }
/** One face: where it is (net and 3D corners), its pieces, and lead lines on it (net polylines). */
export type SceneFace = { net: Pt[]; xyz: V3[]; pieces: ScenePiece[]; lines: Pt[][]; bands?: Pt[][]; tint?: string | null }
export type SceneData = { faces: SceneFace[]; lead: number; edge: number; clear?: string; /** width of the `bands`, closed rings round pieces in wider tape */ band?: number; /** colour of the lead or solder */ metal?: string }

export const LEAD = '#2a2725'

/** glass with no colour chosen yet: tinted enough to tell from a gap */
export const CLEAR = '#a5d3de'
const LIGHT = vnorm([-0.4, 0.7, 0.6])

export type GlassScene = {
  setData: (d: SceneData) => void
  setMetal: (s: Solids | null) => void
  render: (cam: Camera, W: number, H: number) => void
  dispose: () => void
}

/** Make the WebGL scene, or null where WebGL isn't available. */
export function createGlassScene(canvas: HTMLCanvasElement): GlassScene | null {
  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
  } catch {
    return null
  }
  if (!renderer.getContext()) return null
  renderer.setClearColor(0x000000, 0)
  const scene = new Scene()
  const group = new Group()
  scene.add(group)
  const camera = new PerspectiveCamera()
  camera.matrixAutoUpdate = false
  camera.matrixWorldAutoUpdate = false
  const front = new MeshBasicMaterial({ vertexColors: true, transparent: true, side: FrontSide, depthWrite: false })
  const back = new MeshBasicMaterial({ vertexColors: true, transparent: true, side: BackSide, depthWrite: false })
  const leadMat = new MeshBasicMaterial({ color: new Color(LEAD), side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 })
  const tintMat = new MeshBasicMaterial({ vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 })
  let geoms: BufferGeometry[] = []
  const metal = new Group()
  scene.add(metal)
  const metalMat = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })
  let metalGeom: BufferGeometry | null = null
  const setMetal = (s: Solids | null) => {
    metal.clear()
    metalGeom?.dispose()
    metalGeom = null
    if (!s) return
    metalGeom = new BufferGeometry()
    metalGeom.setAttribute('position', new Float32BufferAttribute(s.pos, 3))
    metalGeom.setAttribute('color', new Float32BufferAttribute(s.col, 4))
    const t = new TMesh(metalGeom, metalMat)
    t.frustumCulled = false
    metal.add(t)
  }

  const setData = (d: SceneData) => {
    leadMat.color.set(d.metal ?? LEAD)
    group.clear()
    geoms.forEach((g) => g.dispose())
    geoms = []
    const fp: number[] = [], fc: number[] = [], bc: number[] = []
    const lp: number[] = []
    const tp: number[] = [], tc: number[] = []
    for (const f of d.faces) {
      if (f.net.length < 3) continue
      // a face squashed flat (an extrude just started) has no area to draw
      if (Math.abs(f.net.reduce((a, p, i) => { const q = f.net[(i + 1) % f.net.length]; return a + p.x * q.y - q.x * p.y }, 0)) < 1e-9 || f.xyz.some((p) => !p.every(Number.isFinite))) continue
      const to3 = faceTo3D({ name: '', net: f.net, xyz: f.xyz })
      const n = newell(f.xyz)
      const lit = 0.55 + 0.45 * Math.max(0, vdot(n, LIGHT))
      // a triangle the right way round for the face's outside
      const pushTri = (pos: number[], a: V3, b: V3, c: V3) => {
        const tn = vcross(vsub(b, a), vsub(c, a))
        if (vdot(tn, n) < 0) [b, c] = [c, b]
        pos.push(...a, ...b, ...c)
      }
      for (const p of f.pieces) {
        if (p.outer.length < 3) continue
        const contour = p.outer.map((q) => new Vector2(q.x, q.y))
        const holes = (p.holes ?? []).map((h) => h.map((q) => new Vector2(q.x, q.y)))
        const all = [...p.outer, ...(p.holes ?? []).flat()]
        let tris: number[][]
        try {
          tris = ShapeUtils.triangulateShape(contour, holes)
        } catch {
          tris = []
        }
        const col = new Color(p.color ?? d.clear ?? CLEAR)
        const alpha = p.color ? 0.86 : 0.5
        for (const t of tris) {
          pushTri(fp, to3(all[t[0]]), to3(all[t[1]]), to3(all[t[2]]))
          for (let k = 0; k < 3; k++) {
            fc.push(col.r * lit, col.g * lit, col.b * lit, alpha)
            bc.push(col.r * lit * 0.7, col.g * lit * 0.7, col.b * lit * 0.7, p.color ? 0.55 : 0.4)
          }
        }
      }
      if (f.tint) {
        const col = new Color(f.tint)
        const tris = ShapeUtils.triangulateShape(f.net.map((q) => new Vector2(q.x, q.y)), [])
        for (const t of tris) {
          pushTri(tp, to3(f.net[t[0]]), to3(f.net[t[1]]), to3(f.net[t[2]]))
          for (let k = 0; k < 3; k++) tc.push(col.r, col.g, col.b, 0.35)
        }
      }
      // lead: ribbons in the face's plane, laid out flat then carried up
      const ribbon = (a: Pt, b: Pt, w: number) => {
        const dx = b.x - a.x, dy = b.y - a.y
        const l = Math.hypot(dx, dy)
        if (l < 1e-9) return
        const ux = dx / l, uy = dy / l
        const h = w / 2
        const px = -uy * h, py = ux * h
        const a2 = { x: a.x - ux * h, y: a.y - uy * h }, b2 = { x: b.x + ux * h, y: b.y + uy * h }
        const q = [
          { x: a2.x + px, y: a2.y + py },
          { x: b2.x + px, y: b2.y + py },
          { x: b2.x - px, y: b2.y - py },
          { x: a2.x - px, y: a2.y - py },
        ].map(to3)
        lp.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3])
      }
      for (const line of f.lines) for (let i = 0; i < line.length - 1; i++) ribbon(line[i], line[i + 1], d.lead)
      for (const ring of f.bands ?? []) ring.forEach((a, i) => ribbon(a, ring[(i + 1) % ring.length], d.band!))
      f.net.forEach((a, i) => ribbon(a, f.net[(i + 1) % f.net.length], d.edge))
    }
    const make = (pos: number[], col: number[] | null, mat: MeshBasicMaterial, order: number) => {
      if (!pos.length) return
      const g = new BufferGeometry()
      g.setAttribute('position', new Float32BufferAttribute(pos, 3))
      if (col) g.setAttribute('color', new Float32BufferAttribute(col, 4))
      geoms.push(g)
      const m = new TMesh(g, mat)
      m.renderOrder = order
      m.frustumCulled = false
      group.add(m)
    }
    make(lp, null, leadMat, 0)
    make(fp, bc, back, 1)
    make(fp, fc, front, 2)
    make(tp, tc, tintMat, 3)
  }

  const view = new Matrix4()
  const render = (cam: Camera, W: number, H: number) => {
    if (canvas.width !== W || canvas.height !== H) renderer.setSize(W, H, false)
    renderer.setViewport(0, 0, W, H)
    const { view: v, proj } = cam.matrices()
    view.set(...(v as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]))
    camera.matrixWorldInverse.copy(view)
    camera.matrixWorld.copy(view).invert()
    camera.projectionMatrix.set(...(proj as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]))
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    renderer.render(scene, camera)
  }

  const dispose = () => {
    geoms.forEach((g) => g.dispose())
    front.dispose()
    back.dispose()
    leadMat.dispose()
    tintMat.dispose()
    metalMat.dispose()
    metalGeom?.dispose()
    renderer.dispose()
  }
  return { setData, setMetal, render, dispose }
}
