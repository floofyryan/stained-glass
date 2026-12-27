/** What hardware looks like in the 3D view: small shaded solids, as triangles. */
import type { Hardware, Mesh, V3 } from '../model/types'
import { rotateAbout, vadd, vcross, vdot, vlerp, vnorm, vscale, vsub } from '../mesh/v3'
import { doorOf, doorsOf, FINISHES, isLid, latchOf, spotsOf, type Spot } from './hardware'

export type Solids = { pos: number[]; col: number[] }
const LIGHT = vnorm([-0.4, 0.7, 0.6])

function maker(out: Solids, hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const paint = (n: V3, shade: number) => {
    const d = vdot(n, LIGHT)
    const k = (0.5 + 0.5 * Math.max(0, d)) * shade, shine = 0.35 * Math.max(0, d) ** 12
    return c.map((x) => Math.min(1, x * k + shine) ** 2.2)
  }
  const tri = (a: V3, b: V3, d: V3, ns: V3[], shade: number) => {
    out.pos.push(...a, ...b, ...d)
    for (const n of ns) out.col.push(...paint(n, shade), 1)
  }
  const at = (o: V3, ...parts: [V3, number][]) => parts.reduce((p, [d, k]) => vadd(p, vscale(d, k)), o)
  /** a box round o, reaching this far along each direction */
  const box = (o: V3, x: V3, y: V3, z: V3, shade = 1) => {
    for (const [a, b, d] of [[x, y, z], [y, z, x], [z, x, y]]) for (const s of [1, -1]) {
      const m = vadd(o, vscale(d, s)), n = vnorm(vscale(d, s))
      const q = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => at(m, [a, i], [b, j]))
      tri(q[0], q[1], q[2], [n, n, n], shade)
      tri(q[0], q[2], q[3], [n, n, n], shade)
    }
  }
  /** a skin over rings of points; mid(i) is the middle of ring i */
  const skin = (rings: V3[][], mids: V3[], loop: boolean) => {
    const N = rings[0].length
    for (let i = 0; i < rings.length - (loop ? 0 : 1); i++) {
      const j = (i + 1) % rings.length
      for (let k = 0; k < N; k++) {
        const l = (k + 1) % N
        const [a, b, c2, d] = [rings[i][k], rings[i][l], rings[j][l], rings[j][k]]
        const n = (p: V3, m: V3) => vnorm(vsub(p, m))
        tri(a, b, c2, [n(a, mids[i]), n(b, mids[i]), n(c2, mids[j])], 1)
        tri(a, c2, d, [n(a, mids[i]), n(c2, mids[j]), n(d, mids[j])], 1)
      }
    }
  }
  const ring = (o: V3, x: V3, y: V3, r: number, N: number) => Array.from({ length: N }, (_, k) => at(o, [x, r * Math.cos((2 * Math.PI * k) / N)], [y, r * Math.sin((2 * Math.PI * k) / N)]))
  const tube = (p: V3, q: V3, r: number, r2 = r, shade = 1) => {
    const d = vnorm(vsub(q, p)), x = vnorm(vcross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), y = vcross(d, x)
    const A = ring(p, x, y, r, 14), B = ring(q, x, y, r2, 14)
    skin([A, B], [p, q], false)
    for (const [R, o, n] of [[A, p, vscale(d, -1)], [B, q, d]] as [V3[], V3, V3][]) R.forEach((a, i) => tri(o, a, R[(i + 1) % R.length], [n, n, n], shade))
  }
  /** wire bent into a loop, rx by ry */
  const loop = (o: V3, x: V3, y: V3, rx: number, ry: number, r: number, N = 20) => {
    const z = vcross(x, y)
    const mids = Array.from({ length: N }, (_, i) => at(o, [x, rx * Math.cos((2 * Math.PI * i) / N)], [y, ry * Math.sin((2 * Math.PI * i) / N)]))
    skin(mids.map((m, i) => ring(m, vnorm(at([0, 0, 0], [x, ry * Math.cos((2 * Math.PI * i) / N)], [y, rx * Math.sin((2 * Math.PI * i) / N)])), z, r, 8)), mids, true)
  }
  const ball = (o: V3, r: number) => {
    const M = 10, mids = Array.from({ length: M + 1 }, () => o)
    skin(Array.from({ length: M + 1 }, (_, i) => ring(at(o, [[0, 1, 0], r * Math.cos((Math.PI * i) / M)]), [1, 0, 0], [0, 0, 1], Math.max(1e-6, r * Math.sin((Math.PI * i) / M)), 16)), mids, false)
  }
  return { at, box, tube, loop, ball }
}

/** over: where what's fixed on the far side of an edge goes (it stays put when a lid opens). */
function build(h: Hardware, s: Spot, out: Solids, over = out) {
  const { at, box, tube, loop, ball } = maker(out, FINISHES[h.finish][1])
  const O = maker(over, FINISHES[h.finish][1])
  const dark = maker(out, '#1b1a19')
  const w = h.size
  /** a plate lying on a face, from the edge inwards */
  const plate = (d: V3, n: V3, wide: number, from: number, to: number, thick = 0.035, on = box) => on(at(s.o, [d, (from + to) / 2], [n, 0.07 + thick]), vscale(s.u, wide / 2), vscale(d, (to - from) / 2), vscale(n, thick))
  switch (h.kind) {
    case 'door': break
    case 'hinge': {
      const r = Math.max(0.06, w * 0.055), deep = Math.max(0.3, w * 0.32)
      const c = at(s.o, [s.n, r + 0.04])
      // knuckles, with thin gaps between them
      for (let i = 0; i < 5; i++) O.tube(at(c, [s.u, w * (i / 5 - 0.5) + 0.012]), at(c, [s.u, w * ((i + 1) / 5 - 0.5) - 0.012]), r)
      O.tube(at(c, [s.u, -w / 2 - r * 0.6]), at(c, [s.u, w / 2 + r * 0.6]), r * 0.6)
      for (const [d, n] of [[s.a, s.na], ...(s.b ? [[s.b, s.nb]] : [])] as [V3, V3][]) {
        const M = d === s.a ? { box, tube } : O
        plate(d, n, w, 0, deep, undefined, M.box)
        for (const k of [-0.3, 0, 0.3]) M.tube(at(s.o, [d, deep * 0.65], [s.u, w * k], [n, 0.1]), at(s.o, [d, deep * 0.65], [s.u, w * k], [n, 0.17]), 0.045, 0.03)
      }
      break
    }
    case 'clasp':
    case 'lock': {
      const lock = h.kind === 'lock'
      const tall = lock ? w * 0.95 : w * 1.1
      if (s.b) plate(s.b, s.nb, w * 0.6, 0, w * 0.6, undefined, O.box)
      // the strap over the edge
      O.box(at(s.o, [s.n, 0.1]), vscale(s.u, w * 0.2), vscale(s.n, 0.05), vscale(vcross(s.u, s.n), 0.09))
      plate(s.a, s.na, w, w * 0.18, w * 0.18 + tall, lock ? 0.08 : 0.03)
      plate(s.a, s.na, w * 0.4, 0, w * 0.75, lock ? 0.11 : 0.06, O.box)
      const front = at(s.o, [s.a, w * 0.18 + tall * 0.6], [s.na, lock ? 0.24 : 0.17])
      if (lock) {
        dark.tube(at(front, [s.na, -0.06]), at(front, [s.na, 0.012]), w * 0.085)
        dark.box(at(front, [s.a, w * 0.13]), vscale(s.u, w * 0.035), vscale(s.a, w * 0.12), vscale(s.na, 0.012))
      } else {
        tube(at(front, [s.na, -0.08]), at(front, [s.na, 0.07]), w * 0.12)
        ball(at(front, [s.na, 0.1]), w * 0.17)
      }
      break
    }
    case 'hanger':
    case 'chain': {
      const r = w / 2, wire = Math.max(0.028, w * 0.07)
      const side = vnorm(vsub(s.u, vscale(s.up, vdot(s.u, s.up))))
      // a small eye soldered on, then the ring through it
      const eye = 0.11
      if (h.at === 'edge') tube(at(s.o, [s.u, -0.22], [s.up, 0.05]), at(s.o, [s.u, 0.22], [s.up, 0.05]), 0.06)
      else ball(at(s.o, [s.up, 0.03]), 0.1)
      loop(at(s.o, [s.up, 0.06 + eye]), side, s.up, eye, eye, 0.035, 14)
      const turn = vnorm(vcross(side, s.up))
      let top = at(s.o, [s.up, 0.06 + eye * 2 - 0.02])
      if (h.kind === 'hanger') loop(at(top, [s.up, r - wire]), turn, s.up, r, r, wire)
      else {
        const tall = w * 1.5, step = tall - wire * 3
        const n = Math.min(120, Math.max(1, Math.round((s.to ? s.to - 0.25 : h.length) / step)))
        for (let i = 0; i < n; i++) {
          loop(at(top, [s.up, tall / 2 - wire]), i % 2 ? side : turn, s.up, r, tall / 2, wire, n > 40 ? 10 : 14)
          top = at(top, [s.up, step])
        }
        // the ring they all hang from
        if (s.to) loop(at(s.o, [s.up, s.to], [[0, 1, 0], 0.22]), [1, 0, 0], [0, 1, 0], 0.32, 0.32, 0.05)
      }
      break
    }
    case 'knob':
      tube(at(s.o, [s.n, 0.02]), at(s.o, [s.n, 0.09]), w * 0.42)
      tube(at(s.o, [s.n, 0.05]), at(s.o, [s.n, w * 0.6]), w * 0.17)
      ball(at(s.o, [s.n, w * 0.9]), w / 2)
      break
    case 'handle': {
      const r = Math.max(0.07, w * 0.035), high = Math.max(0.5, w * 0.25)
      const ends = [-1, 1].map((k) => at(s.o, [s.u, k * (w / 2 - r)]))
      for (const e of ends) {
        tube(at(e, [s.n, 0.02]), at(e, [s.n, 0.08]), r * 2.2)
        tube(e, at(e, [s.n, high]), r)
        ball(at(e, [s.n, high]), r)
      }
      tube(at(ends[0], [s.n, high]), at(ends[1], [s.n, high]), r)
      break
    }
    case 'foot': {
      const down: V3 = s.n[1] < 0.35 ? [0, -1, 0] : s.n
      tube(at(s.o, [down, -0.03]), at(s.o, [down, 0.1]), w * 0.34)
      ball(at(s.o, [down, 0.06 + w / 2]), w / 2)
      break
    }
  }
}

/** Every piece of hardware on a shape; the picked one is tinted. */
export function hardwareSolids(m: Mesh, picked: string | null = null, ajar: Record<string, number> = {}): Solids | null {
  if (!m.hardware?.length) return null
  const out: Solids = { pos: [], col: [] }
  const doors = doorsOf(m)
  for (const h of m.hardware) {
    const from = out.col.length
    const mine = doors.find((d) => d.h === h)
    // on a lid or door, it goes round with it
    const on = mine ?? doors.find((d) => d.face === h.face.id)
    const moving: Solids = { pos: [], col: [] }
    if (mine) {
      for (const s of mine.hinges) build({ ...h, kind: 'hinge' }, s, moving, out)
      const l = latchOf(h, mine)
      const s = mine.latch!
      // a lid's clasp hangs on the box; a door's is on the door
      if (l) isLid(h) && s.b && l.kind !== 'knob' ? build(l, { ...s, a: s.b, b: s.a, na: s.nb, nb: s.na }, out, moving) : build(l, s, moving, out)
    } else for (const s of spotsOf(m, h) ?? []) build(h, s, on ? moving : out)
    const a = ((on && ajar[on.h.id]) || 0) * (Math.PI / 180)
    if (on) for (let i = 0; i < moving.pos.length; i += 3) {
      const p: V3 = [moving.pos[i], moving.pos[i + 1], moving.pos[i + 2]]
      out.pos.push(...(a ? rotateAbout(p, on.turn.o, on.turn.u, a) : p))
    }
    for (const c of moving.col) out.col.push(c)
    if (h.id === picked) for (let i = from; i < out.col.length; i += 4) [out.col[i], out.col[i + 1], out.col[i + 2]] = vlerp([out.col[i], out.col[i + 1], out.col[i + 2]], [0.9, 0.35, 0.02], 0.5)
  }
  return out.pos.length ? out : null
}

/** The middle of each piece, for picking it in the view. */
export function hardwareMiddles(m: Mesh, h: Hardware): V3[] {
  if (h.kind === 'door') {
    const d = doorOf(m, h), l = d && latchOf(h, d)
    return d ? [...d.hinges.map((s) => vadd(s.o, vscale(s.n, 0.1))), ...(l ? [vadd(d.latch!.o, vscale(d.latch!.n, 0.2))] : [])] : []
  }
  return (spotsOf(m, h) ?? []).map((s) => {
    const k: Record<Exclude<Hardware['kind'], 'door'>, [V3, number]> = { hinge: [s.n, 0.1], clasp: [s.a, h.size * 0.6], lock: [s.a, h.size * 0.6], hanger: [s.up, 0.25 + h.size / 2], chain: [s.up, 0.5], knob: [s.n, h.size * 0.8], handle: [s.n, Math.max(0.5, h.size * 0.25)], foot: [s.n[1] < 0.35 ? [0, -1, 0] : s.n, h.size / 2] }
    return vadd(s.o, vscale(...k[h.kind as Exclude<Hardware['kind'], 'door'>]))
  })
}
