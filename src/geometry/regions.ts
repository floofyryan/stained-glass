import polylabel from 'polylabel'
import type { LeadLine, PieceAssignment, Pt } from '../model/types'
import { flattenLine } from './bezier'
import { flattenLoops } from './loops'
import { area, bbox, pointInPolygon, pointInShape, signedArea, simplifyPoly, type Poly } from './polygon'
import { closestOnSegment, dist, segmentIntersection } from './vec'

export type EdgeKind = 'border' | 'interior'

export type Piece = {
  id: string
  number: number
  outer: Poly
  holes: Poly[]
  /** per edge of `outer` (edge i goes from outer[i] to outer[i+1]) */
  edgeKinds: EdgeKind[]
  holeEdgeKinds: EdgeKind[][]
  area: number
  label: Pt
}

export type Gap = { at: Pt; to: Pt; distance: number }

export type DetectResult = {
  pieces: Piece[]
  /** segments belonging to dangling (unclosed) lines */
  dangling: [Pt, Pt][]
  /** free line ends that nearly touch other geometry */
  gaps: Gap[]
  /** free line ends that are not near anything */
  looseEnds: Pt[]
  /** the closed lead network (dangling parts removed): vertices and edges */
  graph: { verts: Pt[]; edges: [number, number][] }
}

export type DetectOptions = {
  /** points closer than this are joined (in) */
  tolerance?: number
  /** free ends within this distance of other geometry are reported as gaps (in) */
  gapDistance?: number
  /** panel outline as a closed loop of lines (default: the width × height rectangle) */
  outline?: LeadLine[]
  /** curve flattening tolerance (in) */
  flatten?: number
}

type Seg = { a: Pt; b: Pt; ts: number[] }

const BORDER = '__border'

class UnionFind {
  parent: Int32Array
  constructor(n: number) {
    this.parent = new Int32Array(n)
    for (let i = 0; i < n; i++) this.parent[i] = i
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]]
      i = this.parent[i]
    }
    return i
  }
  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
}

/** Uniform grid over bounding boxes, for candidate-pair queries. */
class Grid<T> {
  cells = new Map<string, T[]>()
  size: number
  constructor(size: number) {
    this.size = size
  }
  private keys(minX: number, minY: number, maxX: number, maxY: number): string[] {
    const s = this.size
    const out: string[] = []
    for (let x = Math.floor(minX / s); x <= Math.floor(maxX / s); x++)
      for (let y = Math.floor(minY / s); y <= Math.floor(maxY / s); y++) out.push(x + ',' + y)
    return out
  }
  insert(item: T, minX: number, minY: number, maxX: number, maxY: number) {
    for (const k of this.keys(minX, minY, maxX, maxY)) {
      const c = this.cells.get(k)
      if (c) c.push(item)
      else this.cells.set(k, [item])
    }
  }
  query(minX: number, minY: number, maxX: number, maxY: number): Set<T> {
    const out = new Set<T>()
    for (const k of this.keys(minX, minY, maxX, maxY)) {
      const c = this.cells.get(k)
      if (c) for (const it of c) out.add(it)
    }
    return out
  }
}

export function panelBorder(width: number, height: number): LeadLine[] {
  const c = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
  return c.map((p, i) => ({ id: `${BORDER}${i}`, p0: p, p1: c[(i + 1) % 4] }))
}

export function detectPieces(width: number, height: number, lines: LeadLine[], opts: DetectOptions = {}): DetectResult {
  const tol = opts.tolerance ?? 0.01
  const gapDistance = opts.gapDistance ?? 0.25
  const flatTol = opts.flatten ?? 0.01

  // 1. segments
  const segs: Seg[] = []
  const outline = opts.outline && opts.outline.length ? opts.outline : null
  // the outline flattened exactly as its segments are, so border edges lie on it
  const outlinePolys = outline ? flattenLoops(outline, flatTol) : []
  for (const l of [...(outline ?? panelBorder(width, height)), ...lines]) {
    const pts = flattenLine(l, flatTol)
    for (let i = 0; i + 1 < pts.length; i++) {
      if (dist(pts[i], pts[i + 1]) < 1e-12) continue
      segs.push({ a: pts[i], b: pts[i + 1], ts: [0, 1] })
    }
  }

  // 2. split parameters from intersections and near-touching endpoints
  const grid = new Grid<number>(0.5)
  segs.forEach((s, i) =>
    grid.insert(i, Math.min(s.a.x, s.b.x) - tol, Math.min(s.a.y, s.b.y) - tol, Math.max(s.a.x, s.b.x) + tol, Math.max(s.a.y, s.b.y) + tol),
  )
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const cands = grid.query(
      Math.min(s.a.x, s.b.x) - tol,
      Math.min(s.a.y, s.b.y) - tol,
      Math.max(s.a.x, s.b.x) + tol,
      Math.max(s.a.y, s.b.y) + tol,
    )
    for (const j of cands) {
      if (j <= i) continue
      const o = segs[j]
      const hit = segmentIntersection(s.a, s.b, o.a, o.b)
      if (hit) {
        s.ts.push(hit.t)
        o.ts.push(hit.u)
      }
      // endpoints of one lying on (within tol of) the other
      for (const [p, target] of [
        [s.a, o],
        [s.b, o],
        [o.a, s],
        [o.b, s],
      ] as [Pt, Seg][]) {
        const c = closestOnSegment(p, target.a, target.b)
        if (c.d <= tol && c.t > 0 && c.t < 1) target.ts.push(c.t)
      }
    }
  }

  // 3. points and vertex merging
  const points: Pt[] = []
  const segPointIdx: number[][] = []
  for (const s of segs) {
    const ts = [...new Set(s.ts)].sort((a, b) => a - b)
    const idx: number[] = []
    for (const t of ts) {
      idx.push(points.length)
      points.push(t === 0 ? s.a : t === 1 ? s.b : { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t })
    }
    segPointIdx.push(idx)
  }
  const uf = new UnionFind(points.length)
  const pgrid = new Map<string, number[]>()
  const cell = (v: number) => Math.floor(v / tol)
  points.forEach((p, i) => {
    const cx = cell(p.x)
    const cy = cell(p.y)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const c = pgrid.get(cx + dx + ',' + (cy + dy))
        if (c) for (const j of c) if (dist(points[j], p) <= tol) uf.union(i, j)
      }
    const k = cx + ',' + cy
    const c = pgrid.get(k)
    if (c) c.push(i)
    else pgrid.set(k, [i])
  })
  const vertexOf = new Map<number, number>()
  const verts: Pt[] = []
  const vid = (pi: number) => {
    const r = uf.find(pi)
    let v = vertexOf.get(r)
    if (v === undefined) {
      v = verts.length
      verts.push(points[r])
      vertexOf.set(r, v)
    }
    return v
  }

  // 4. edges (deduplicated)
  const edgeSet = new Set<string>()
  const edges: [number, number][] = []
  for (const idx of segPointIdx)
    for (let k = 0; k + 1 < idx.length; k++) {
      const u = vid(idx[k])
      const v = vid(idx[k + 1])
      if (u === v) continue
      const key = u < v ? u + '_' + v : v + '_' + u
      if (edgeSet.has(key)) continue
      edgeSet.add(key)
      edges.push([u, v])
    }

  // 5. prune dangling
  const adj: Set<number>[] = verts.map(() => new Set())
  edges.forEach(([u, v], e) => {
    adj[u].add(e)
    adj[v].add(e)
  })
  const originalDegree = adj.map((a) => a.size)
  const alive = edges.map(() => true)
  const queue: number[] = []
  adj.forEach((a, v) => a.size === 1 && queue.push(v))
  const removedEdges: number[] = []
  while (queue.length) {
    const v = queue.pop()!
    if (adj[v].size !== 1) continue
    const e = [...adj[v]][0]
    alive[e] = false
    removedEdges.push(e)
    const [a, b] = edges[e]
    const w = a === v ? b : a
    adj[v].delete(e)
    adj[w].delete(e)
    if (adj[w].size === 1) queue.push(w)
  }
  const dangling: [Pt, Pt][] = removedEdges.map((e) => [verts[edges[e][0]], verts[edges[e][1]]])

  // gap analysis on free ends
  const gaps: Gap[] = []
  const looseEnds: Pt[] = []
  if (removedEdges.length) {
    const chainUf = new UnionFind(verts.length)
    for (const e of removedEdges) chainUf.union(edges[e][0], edges[e][1])
    const egrid = new Grid<number>(0.5)
    edges.forEach(([u, v], e) => {
      const a = verts[u]
      const b = verts[v]
      egrid.insert(e, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))
    })
    for (let v = 0; v < verts.length; v++) {
      if (originalDegree[v] !== 1) continue
      const p = verts[v]
      const chain = chainUf.find(v)
      let best: { to: Pt; d: number } | null = null
      for (const e of egrid.query(p.x - gapDistance, p.y - gapDistance, p.x + gapDistance, p.y + gapDistance)) {
        const [a, b] = edges[e]
        if (chainUf.find(a) === chain || chainUf.find(b) === chain) continue
        const c = closestOnSegment(p, verts[a], verts[b])
        if (c.d <= gapDistance && (!best || c.d < best.d)) best = { to: c.point, d: c.d }
      }
      if (best) gaps.push({ at: p, to: best.to, distance: best.d })
      else looseEnds.push(p)
    }
  }

  // 6. half-edge face tracing
  const liveEdges = edges.filter((_, e) => alive[e])
  const out: { to: number; angle: number; he: number }[][] = verts.map(() => [])
  const heFrom: number[] = []
  const heTo: number[] = []
  liveEdges.forEach(([u, v]) => {
    for (const [a, b] of [
      [u, v],
      [v, u],
    ]) {
      const he = heFrom.length
      heFrom.push(a)
      heTo.push(b)
      out[a].push({ to: b, angle: Math.atan2(verts[b].y - verts[a].y, verts[b].x - verts[a].x), he })
    }
  })
  const posInOut: number[] = new Array(heFrom.length)
  out.forEach((list) => {
    list.sort((p, q) => p.angle - q.angle)
    list.forEach((o, i) => (posInOut[o.he] = i))
  })
  const twin = (he: number) => he ^ 1
  const visited = new Uint8Array(heFrom.length)
  type Face = { verts: number[]; area: number; poly: Poly }
  const faces: Face[] = []
  for (let start = 0; start < heFrom.length; start++) {
    if (visited[start]) continue
    const fv: number[] = []
    let he = start
    let guard = 0
    while (!visited[he] && guard++ < 1e6) {
      visited[he] = 1
      fv.push(heFrom[he])
      const v = heTo[he]
      const list = out[v]
      const i = posInOut[twin(he)]
      he = list[(i - 1 + list.length) % list.length].he
    }
    const poly = fv.map((i) => verts[i])
    faces.push({ verts: fv, area: signedArea(poly), poly })
  }

  // 7. components → holes
  const compUf = new UnionFind(verts.length)
  for (const [u, v] of liveEdges) compUf.union(u, v)
  const eps = 1e-9
  const bounded = faces.filter((f) => f.area > eps)
  const outerFaces = faces.filter((f) => f.area <= eps && f.verts.length > 0)
  const borderComp = vertexOf.size ? compUf.find(vid(segPointIdx[0][0])) : -1

  const inPanel = (p: Pt) => (outline ? outlinePolys.some((q) => pointInPolygon(p, q)) : p.x > -tol && p.y > -tol && p.x < width + tol && p.y < height + tol)
  const holesOf = new Map<Face, Poly[]>()
  for (const of of outerFaces) {
    const comp = compUf.find(of.verts[0])
    if (comp === borderComp) continue
    const probe = verts[of.verts[0]]
    let best: Face | null = null
    for (const f of bounded) {
      if (compUf.find(f.verts[0]) === comp) continue
      if (!pointInPolygon(probe, f.poly)) continue
      if (!best || f.area < best.area) best = f
    }
    if (best) {
      const list = holesOf.get(best) ?? []
      list.push(of.poly)
      holesOf.set(best, list)
    }
  }

  // 8. build pieces
  const onSide = (p: Pt) => ({
    l: Math.abs(p.x) <= tol,
    r: Math.abs(p.x - width) <= tol,
    t: Math.abs(p.y) <= tol,
    b: Math.abs(p.y - height) <= tol,
  })
  const rim = new Grid<[Pt, Pt]>(0.5)
  for (const q of outlinePolys) q.forEach((a, i) => {
    const b = q[(i + 1) % q.length]
    rim.insert([a, b], Math.min(a.x, b.x) - tol, Math.min(a.y, b.y) - tol, Math.max(a.x, b.x) + tol, Math.max(a.y, b.y) + tol)
  })
  const onOutline = (p: Pt) => [...rim.query(p.x, p.y, p.x, p.y)].some(([a, b]) => closestOnSegment(p, a, b).d <= tol)
  const kindOf = (a: Pt, b: Pt): EdgeKind => {
    if (outline) return onOutline(a) && onOutline(b) && onOutline({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) ? 'border' : 'interior'
    const sa = onSide(a)
    const sb = onSide(b)
    return (sa.l && sb.l) || (sa.r && sb.r) || (sa.t && sb.t) || (sa.b && sb.b) ? 'border' : 'interior'
  }
  const kinds = (poly: Poly) => poly.map((p, i) => kindOf(p, poly[(i + 1) % poly.length]))

  const raw: Omit<Piece, 'id' | 'number'>[] = []
  for (const f of bounded) {
    const holes = (holesOf.get(f) ?? []).map((h) => simplifyPoly(h, 1e-9))
    const outer = simplifyPoly(f.poly, 1e-9)
    if (outer.length < 3) continue
    const a = area(outer) - holes.reduce((s, h) => s + area(h), 0)
    if (a < 1e-6) continue
    const label = labelPoint(outer, holes)
    if (!inPanel(label)) continue
    raw.push({ outer, holes, edgeKinds: kinds(outer), holeEdgeKinds: holes.map(kinds), area: a, label })
  }
  raw.sort((p, q) => Math.floor(p.label.y) - Math.floor(q.label.y) || p.label.x - q.label.x || p.label.y - q.label.y)
  const pieces = raw.map((r, i) => ({ ...r, id: `p${i + 1}`, number: i + 1 }))
  return { pieces, dangling, gaps, looseEnds, graph: { verts, edges: liveEdges } }
}

export function labelPoint(outer: Poly, holes: Poly[] = []): Pt {
  const bb = bbox(outer)
  const precision = Math.max(0.002, Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY) / 100)
  const rings = [outer, ...holes].map((r) => r.map((p) => [p.x, p.y] as [number, number]))
  const p = polylabel(rings, precision)
  const pt = { x: p[0], y: p[1] }
  if (pointInShape(pt, outer, holes)) return pt
  return outer[0]
}

/** Map each piece to the assignment whose seed lies inside it (latest wins). */
export function assignmentsByPiece(pieces: Piece[], assignments: PieceAssignment[]): Map<string, PieceAssignment> {
  const map = new Map<string, PieceAssignment>()
  for (const a of assignments)
    for (const p of pieces)
      if (pointInShape(a.seed, p.outer, p.holes)) {
        map.set(p.id, a)
        break
      }
  return map
}

/** Find the piece under a point. */
export function pieceAt(pieces: Piece[], p: Pt): Piece | undefined {
  return pieces.find((pc) => pointInShape(p, pc.outer, pc.holes))
}
