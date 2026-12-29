/**
 * A face with a hole can't be one piece of glass, so it is divided into pieces
 * round the hole: corner to corner (four mitred pieces round a square window),
 * or straight across.
 */
import type { V3 } from '../model/types'
import { vadd, vcross, vdot, vnorm, vscale } from '../mesh/v3'

export type HoleStyle = 'corners' | 'straight'
type P2 = { x: number; y: number }
const EPS = 1e-7

const cross = (a: P2, b: P2, c: P2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/** Do two segments meet anywhere but at a shared end? */
function meets(a: P2, b: P2, c: P2, d: P2): boolean {
  const on = (p: P2, q: P2, r: P2) => Math.abs(cross(p, q, r)) / (Math.hypot(q.x - p.x, q.y - p.y) || 1) < EPS && (r.x - p.x) * (r.x - q.x) + (r.y - p.y) * (r.y - q.y) < -EPS * EPS
  if (on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b)) return true
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

const inPoly = (p: P2, poly: P2[]) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c
  }
  return c
}

/**
 * Divide a face (outer loop, hole loops: indices into verts, the face on the
 * left) into simple loops. New corners may be added to verts.
 */
export function splitHoles(verts: V3[], outer: number[], holes: number[][], n: V3, style: HoleStyle): number[][] {
  const u = vnorm(vcross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), w = vcross(n, u)
  const at = (v: number): P2 => ({ x: vdot(verts[v], u), y: vdot(verts[v], w) })
  const o0 = verts[outer[0]]
  const lift = (p: P2): V3 => vadd(vadd(vscale(u, p.x), vscale(w, p.y)), vscale(n, vdot(o0, n)))
  const rings = [outer, ...holes].map((l) => [...l])
  const pt = new Map<number, P2>()
  for (const v of rings.flat()) pt.set(v, at(v))
  const q = (v: number) => pt.get(v)!
  const segs = (): [number, number][] => rings.flatMap((l) => l.map((a, i) => [a, l[(i + 1) % l.length]] as [number, number]))
  const links: [number, number][] = []
  const outerPoly = outer.map(q)
  const free = (a: number, b: number) => {
    if (a === b) return false
    const A = q(a), B = q(b)
    if (Math.hypot(A.x - B.x, A.y - B.y) < 1e-6) return false
    for (const [c, d] of [...segs(), ...links]) {
      if ((c === a && d === b) || (c === b && d === a)) return false
      const shared = c === a || c === b || d === a || d === b
      if (shared) {
        // leaving along the same line would lie on top of it
        const s = c === a || c === b ? c : d, e = s === c ? d : c, f = s === a ? b : a
        if (Math.abs(cross(q(s), q(e), q(f))) < EPS && (q(e).x - q(s).x) * (q(f).x - q(s).x) + (q(e).y - q(s).y) * (q(f).y - q(s).y) > 0) return false
        continue
      }
      if (meets(A, B, q(c), q(d))) return false
    }
    // through the glass, not across a hole or outside
    const m = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }
    return inPoly(m, outerPoly) && !holes.some((h, i) => inPoly(m, rings[i + 1].map(q)) && h.length > 0)
  }
  const len = (a: number, b: number) => Math.hypot(q(a).x - q(b).x, q(a).y - q(b).y)
  // rings already tied to the outside
  const tied = new Set<number>([0])
  const link = (a: number, b: number) => links.push([a, b])

  const straight = (h: number) => {
    // a cut each way from the hole, square to its longest side where that reaches, else level
    const ring = rings[h]
    const c = ring.reduce((s, v) => ({ x: s.x + q(v).x / ring.length, y: s.y + q(v).y / ring.length }), { x: 0, y: 0 })
    for (const dir of [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 0.8, y: 0.6 }, { x: 0.6, y: -0.8 }]) {
      const made: { seg: [number, number]; p: P2 }[] = []
      let ok = true
      for (const sgn of [1, -1]) {
        const d = { x: dir.x * sgn, y: dir.y * sgn }
        // out from the middle: the last time it leaves the hole, then the next thing it meets
        const hits: { t: number; seg: [number, number]; own: boolean }[] = []
        const own = new Set(ring)
        for (const [a, b] of [...segs(), ...links]) {
          const A = q(a), B = q(b)
          const ex = B.x - A.x, ey = B.y - A.y
          const den = d.x * ey - d.y * ex
          if (Math.abs(den) < 1e-12) continue
          const s = ((A.x - c.x) * d.y - (A.y - c.y) * d.x) / den
          const t = ((A.x - c.x) * ey - (A.y - c.y) * ex) / den
          if (t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9) hits.push({ t, seg: [a, b], own: own.has(a) && own.has(b) })
        }
        const last = hits.filter((x) => x.own).sort((x, y) => y.t - x.t)[0]
        const beyond = last && hits.filter((x) => !x.own && x.t > last.t + 1e-6).sort((x, y) => x.t - y.t)[0]
        if (!last || !beyond) {
          ok = false
          break
        }
        for (const x of [last, beyond]) made.push({ seg: x.seg, p: { x: c.x + d.x * x.t, y: c.y + d.y * x.t } })
      }
      if (!ok) continue
      const ids = made.map((m) => place(m.p))
      link(ids[0], ids[1])
      link(ids[2], ids[3])
      return true
    }
    return false
  }
  /** A corner at a point on some ring or link (a new one, or the one already there). */
  const place = (p: P2): number => {
    for (const [v, r] of pt) if (Math.hypot(r.x - p.x, r.y - p.y) < 1e-6) return v
    verts.push(lift(p))
    const v = verts.length - 1
    pt.set(v, p)
    for (const l of rings) {
      const i = l.findIndex((a, k) => onSeg(q(a), q(l[(k + 1) % l.length]), p))
      if (i >= 0) return l.splice(i + 1, 0, v), v
    }
    const k = links.findIndex(([a, b]) => onSeg(q(a), q(b), p))
    if (k >= 0) {
      const [a, b] = links[k]
      links.splice(k, 1, [a, v], [v, b])
    }
    return v
  }

  // nearest hole first, so holes behind it can tie to it
  const todo = holes.map((_, i) => i + 1)
  while (todo.length) {
    const reach = (h: number) => Math.min(...rings[h].flatMap((a) => [...tied].flatMap((r) => rings[r].map((b) => len(a, b)))))
    todo.sort((x, y) => reach(x) - reach(y))
    const h = todo.shift()!
    let done = false
    if (style === 'corners') {
      const inner = rings[h]
      const others = [...tied].flatMap((r) => rings[r])
      // the ring with fewer corners decides where the cuts go
      const few = inner.length <= rings[0].length ? inner : rings[0].length <= 8 ? rings[0] : null
      const before = links.length
      if (few) {
        const to = few === inner ? others : inner
        const c = inner.reduce((s, v) => ({ x: s.x + q(v).x / inner.length, y: s.y + q(v).y / inner.length }), { x: 0, y: 0 })
        for (const a of few) {
          // the corner that lies most nearly the same way from the middle of the hole
          const way = (v: number) => {
            const d = { x: q(v).x - c.x, y: q(v).y - c.y }, e = { x: q(a).x - c.x, y: q(a).y - c.y }
            return (d.x * e.x + d.y * e.y) / ((Math.hypot(d.x, d.y) || 1) * (Math.hypot(e.x, e.y) || 1))
          }
          const b = [...to].filter((v) => free(a, v)).sort((x, y) => way(y) - way(x) - 0.02 * Math.sign(Math.round((len(a, y) - len(a, x)) * 1e6)) * 0 || len(a, x) - len(a, y) || x - y)[0]
          if (b !== undefined) link(a, b)
        }
      }
      const used = new Set(links.slice(before).map(([a, b]) => (inner.includes(a) ? a : b)))
      done = links.length - before >= 2 && used.size >= 2
      if (!done) links.length = before
    }
    if (!done) done = straight(h)
    if (!done) {
      // last resort: any two corners that can be reached
      const inner = rings[h]
      for (const a of inner) {
        const b = [...tied].flatMap((r) => rings[r]).filter((v) => free(a, v)).sort((x, y) => len(a, x) - len(a, y))[0]
        if (b !== undefined) link(a, b)
      }
    }
    tied.add(h)
  }
  return walk(rings, links, q)
}

const onSeg = (a: P2, b: P2, p: P2) => {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1
  const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2
  return t > 0 && t < 1 && Math.hypot(a.x + t * (b.x - a.x) - p.x, a.y + t * (b.y - a.y) - p.y) < 1e-6
}

/** Every piece made by the outlines and the cuts, each as a loop with the piece on its left. */
function walk(rings: number[][], links: [number, number][], q: (v: number) => P2): number[][] {
  // rings run with the glass on their left, so only that side is walked; cuts are walked both ways
  const out = new Map<number, number[]>()
  const add = (a: number, b: number) => out.set(a, [...(out.get(a) ?? []), b])
  for (const l of rings) l.forEach((a, i) => add(a, l[(i + 1) % l.length]))
  for (const [a, b] of links) add(a, b), add(b, a)
  const used = new Set<string>()
  const loops: number[][] = []
  for (const [a, bs] of out)
    for (const b of bs) {
      if (used.has(`${a}>${b}`)) continue
      const loop: number[] = []
      let u = a, v = b
      for (let guard = 0; guard < 1e5 && !used.has(`${u}>${v}`); guard++) {
        used.add(`${u}>${v}`)
        loop.push(u)
        const A = q(v), B = q(u)
        let best = Infinity, next = -1
        for (const w of out.get(v) ?? []) {
          if (w === u && out.get(v)!.length > 1) continue
          const C = q(w)
          // turn as sharply left as possible: the smallest angle clockwise from the way back
          let ang = Math.atan2((C.x - A.x) * (B.y - A.y) - (C.y - A.y) * (B.x - A.x), (C.x - A.x) * (B.x - A.x) + (C.y - A.y) * (B.y - A.y))
          if (ang <= 1e-9) ang += Math.PI * 2
          if (ang < best) (best = ang), (next = w)
        }
        u = v
        v = next
      }
      if (loop.length >= 3) loops.push(loop)
    }
  return loops
}
