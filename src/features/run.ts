/** Running a step: a shape and settings in, the new shape out. Nothing here touches the screen or the store. */
import type { Frame, Mesh, MeshFace, Pt, Sketch, SketchCurve, V3 } from '../model/types'
import { edgeEnds, edgeKey, edges, faceLabel, faceParts, faceVerts, flatness, meshBounds, weld } from '../mesh/mesh'
import { faceClashes } from '../mesh/clash'
import { newell, rotateAbout, vadd, vcross, vdist, vdot, vmean, vnorm, vscale, vsub } from '../mesh/v3'
import { offsetPolygon } from '../geometry/offset'
import { pointInPolygon } from '../geometry/polygon'
import { combine, isClosed, NOT_READY, type BoolOp, type SolidError } from '../solid/boolean'
import { doorsOf, keepHardware, spotsOf } from '../hardware/hardware'
import { solid } from '../solid/engine'
import { sortOut } from '../solid/mend'
import { splitHoles } from '../solid/splitHoles'
import { stitch } from '../solid/stitch'
import { curveProblem, trimAt } from './curves'
import { pullEdges } from './edges'
import { faceFrame, to2, to3 } from './frame'
import { areasOf, findRegion, inRegion, isClosedCurve, regionsOn, segmentsIn, wind, type Region } from './regions'
import { bodyId, bodyIds, bodyName, findEdge, findFace, goneFace, isHiddenBody, mapMesh, nameBody, putBody, shiftMesh, takeBody } from './refs'
import { closeRims, halfSpace, loftSolid, outward, prism, regionLoops, regionPrism, revolveSolid } from './solids'
import type { Feature, FeatureOf, Pin, RunContext, RunOut, RunResult, SolidOp } from './types'

const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
const isErr = (x: unknown): x is SolidError => !!x && typeof x === 'object' && 'error' in x

/** Steps that need the solid engine to be loaded. */
export const needsSolid = (f: Feature) => !['erase', 'trim', 'hardware', 'unhardware', 'remove', 'rename', 'sketch', 'imprint', 'ridge', 'move', 'border', 'open'].includes(f.kind) && !(f.kind === 'shape' && f.op === 'new') || (f.kind === 'move' && !!f.connect)

/** Steps that work on solids, which should leave solids. */
const SOLID_STEPS: Feature['kind'][] = ['shape', 'pull', 'loft', 'revolve', 'combine', 'slice', 'repeat', 'border', 'bevel']

export function runFeature(m: Mesh, f: Feature, ctx: RunContext = {}): RunOut {
  const r = runStep(m, f, ctx)
  if (isErr(r) || r.mesh === m || !SOLID_STEPS.includes(f.kind)) return r
  // better to say no than to leave a part that can't be worked on any more
  const every = (x: Mesh, ok: (b: Mesh) => unknown) => bodyIds(x).every((id) => ok(takeBody(x, id)))
  const worse = (ok: (b: Mesh) => unknown) => every(m, ok) && !every(r.mesh, ok)
  // (a shape added may come with openings of its own; those are closed as it goes in)
  return worse(whole) || (f.kind !== 'shape' && worse(isClosed)) ? { error: 'That only just touches or misses a corner there, which leaves glass that doesn’t join up. Make it a little bigger, smaller or further along.' } : r
}

function runStep(m: Mesh, f: Feature, ctx: RunContext): RunOut {
  if (needsSolid(f) && !solid()) return NOT_READY
  try {
    switch (f.kind) {
      case 'shape': return runShape(m, f)
      case 'sketch': return runSketch(m, f)
      case 'pull': return runPull(m, f)
      case 'imprint': return runImprint(m, f)
      case 'ridge': return runRidge(m, f)
      case 'edge': return runEdge(m, f)
      case 'loft': {
        const a = findRegion(m, f.a), b = findRegion(m, f.b)
        if (isErr(a)) return a
        if (isErr(b)) return b
        const t = loftSolid(a, b, f.key)
        return isErr(t) ? t : addTool(without(m, [...a.curves, ...b.curves], [a, b]), t, f.op, null, f.key)
      }
      case 'revolve': {
        const r = findRegion(m, f.region)
        if (isErr(r)) return r
        const t = revolveSolid(r, f.axis, f.sides, f.key)
        return isErr(t) ? t : addTool(without(m, r.curves, [r]), t, f.op, null, f.key)
      }
      case 'combine': return runCombine(m, f)
      case 'slice': return runSlice(m, f)
      case 'move': return runMove(m, f)
      case 'repeat': return runRepeat(m, f, ctx)
      case 'border': return runBorder(m, f)
      case 'bevel': return runBevel(m, f)
      case 'open': return runOpen(m, f)
      case 'trim': return runTrim(m, f)
      case 'hardware': {
        const h = { ...f.item, id: f.key }
        if (h.kind === 'door' && spotsOf(m, h) && doorsOf(m).some((d) => d.face === findFace(m, h.face)?.id)) return { error: 'This piece already opens.' }
        return spotsOf(m, h) ? { mesh: { ...m, hardware: [...(m.hardware ?? []), h] }, sel: [] } : { error: 'The face this was fixed to is gone. Delete this step and put it somewhere else.' }
      }
      case 'unhardware': return { mesh: { ...m, hardware: (m.hardware ?? []).filter((h) => !f.ids.includes(h.id)) }, sel: [] }
      case 'erase': return { mesh: { ...m, sketches: (m.sketches ?? []).map((s) => (f.sketches.includes(s.id) ? { ...s, used: true } : s)) }, sel: [] }
      case 'remove': return bodyIds(m).includes(f.body) ? { mesh: putBody(m, f.body, null), sel: [] } : { error: 'That part is already gone.' }
      case 'rename': return bodyIds(m).includes(f.body) ? { mesh: { ...m, bodies: [...(m.bodies ?? []).filter((b) => b.id !== f.body), { id: f.body, name: f.name }] }, sel: [] } : { error: 'That part is gone.' }
    }
  } catch (e) {
    return { error: `That didn’t work here (${(e as Error).message}).` }
  }
}

// ---- helpers ----------------------------------------------------------------

/** A part with its openings closed, if nothing is wrong with it. */
const whole = (b: Mesh, key?: string): Mesh | null => {
  const E = edges(b)
  // a pane on its own would close into a solid with nothing in it
  if (b.faces.length > 1 && b.faces.some((f) => f.loop.every((v, i) => E.get(edgeKey(v, f.loop[(i + 1) % f.loop.length]))!.faces.length === 1))) return null
  const c = closeRims(b, key)
  return c && isClosed(c) ? c : null
}
const ready = (m: Mesh, id: string): Mesh | SolidError => {
  const b = whole(takeBody(m, id), `rim${id}`)
  if (b) return b
  // something is wrong somewhere in it: work with what does have an inside
  const s = sortOut(takeBody(m, id))
  const c = s && closeRims(s.solid, `rim${id}`)
  return c && isClosed(c) ? c : { error: 'This part has edges shared by three or more faces, or loose faces, so it has no clear inside. Fix those in the glass check first.' }
}

/** One solid of the model joined with, cut by or intersected with a tool. */
function solidOp(m: Mesh, body: string, tool: Mesh, op: BoolOp, o: { rename?: Map<string, MeshFace>; seam?: boolean } = {}): { mesh: Mesh } | SolidError {
  const a = ready(m, body)
  if (isErr(a)) return a
  const r = combine(a, tool, op, { rename: o.rename, keepSeams: o.seam })
  if (isErr(r)) return r
  return { mesh: withLoose(putBody(m, body, r.mesh), m, body) }
}
/** Glass that isn't part of a solid's outside (an inner wall, a loose piece) stays where it was. */
function withLoose(out: Mesh, before: Mesh, body: string, into = body): Mesh {
  const b = takeBody(before, body)
  if (whole(b)) return out
  const s = sortOut(b)
  if (!s?.extra.length) return out
  const k = out.verts.length, taken = new Set(out.faces.map((f) => f.id))
  const add = s.extra.filter((f) => !taken.has(f.id)).map((f): MeshFace => {
    const { body: _b, ...g } = f
    return { ...g, loop: f.loop.map((v) => v + k), ...(into ? { body: into } : {}) }
  })
  return tidy({ ...out, verts: [...out.verts, ...s.verts], faces: [...out.faces, ...add] })
}

/** Do two solids overlap or share part of a face? (Then this is the two of them joined.) */
function joined(m: Mesh, body: string, tool: Mesh): Mesh | null {
  const a = ready(m, body)
  if (isErr(a)) return null
  const p = meshBounds(a), q = meshBounds(tool)
  if ([0, 1, 2].some((k) => p.min[k] > q.max[k] + 1e-6 || q.min[k] > p.max[k] + 1e-6)) return null
  const r = combine(a, tool, 'join')
  if (isErr(r)) return null
  // meeting only along a line isn't joined: there is nothing to hold them together
  return faceParts(r.mesh, true).length < faceParts(a, true).length + faceParts(tool, true).length ? r.mesh : null
}

/** Two parts made into one, under the first one's name. */
function merge(m: Mesh, body: string, id: string, seam = false): { mesh: Mesh } | SolidError {
  const other = ready(m, id)
  if (isErr(other)) return other
  const r = solidOp(putBody(m, id, null), body, other, 'join', { seam })
  return isErr(r) ? r : { mesh: withLoose(r.mesh, m, id, body) }
}

/** What was just added to a part reaches others: they become one with it. Parts that only lay beside it already are left as they were. */
function connect(m: Mesh, body: string, added: Mesh, before: Mesh, seam = false): { mesh: Mesh; joins: string[] } | SolidError {
  const joins: string[] = []
  const had = ready(before, body)
  for (const id of live(m)) {
    if (id === body || !joined(m, id, added)) continue
    const other = ready(m, id)
    if (isErr(other)) continue
    if (!isErr(had) && joined(before, id, had) && isErr(combine(other, added, 'intersect'))) continue
    const r = merge(m, body, id, seam)
    if (isErr(r)) return r
    joins.push(bodyName(before, id))
    m = r.mesh
  }
  return { mesh: m, joins }
}

const live = (m: Mesh) => bodyIds(m).filter((id) => !isHiddenBody(m, id))
const have = (m: Mesh, ids: string[]) => ids.filter((id) => m.faces.some((f) => f.id === id))
const madeBy = (m: Mesh, key: string, what = '') => m.faces.filter((f) => f.id.startsWith(`${key}.${what}`)).map((f) => f.id)

/** Put a finished solid in: joined to what it touches, cut out of what it meets, or on its own. */
function addTool(m: Mesh, tool: Mesh, op: SolidOp, body: string | string[] | null, key: string, name?: string): RunOut {
  // several parts it may go with, the first of them for choice; none that it touches leaves it on its own
  const bodies = Array.isArray(body) ? body : body !== null ? [body] : live(m)
  if (Array.isArray(body)) body = null
  const alone = (): RunResult => {
    const id = bodyIds(m).length ? key : ''
    const mesh = nameBody(putBody(m, id, tool), id, name)
    return { mesh, sel: madeBy(mesh, key, 'cap'), op: 'new', tools: [{ mesh: tool, body: id }] }
  }
  if (op === 'new' || !m.faces.length) return op === 'cut' || op === 'intersect' ? { error: 'There is nothing here to cut yet.' } : alone()
  if (op === 'auto' || op === 'join') {
    const hit = bodies.filter((id) => joined(m, id, tool))
    if (!hit.length) return op === 'join' && body !== null ? solidResult(solidOp(m, body, tool, 'join'), 'join', tool, body, key) : alone()
    let out = m
    const first = hit[0]
    // one shape that bridges several parts makes them one part
    for (const id of hit.slice(1)) {
      const r = solidOp(out, id, tool, 'join')
      if (isErr(r)) return r
      const s = merge(r.mesh, first, id)
      if (isErr(s)) return s
      out = s.mesh
    }
    return solidResult(solidOp(out, first, tool, 'join'), 'join', tool, first, key)
  }
  let out = m
  let any = false
  let last: SolidError | null = null
  for (const id of bodies) {
    const p = meshBounds(takeBody(out, id)), q = meshBounds(tool)
    if ([0, 1, 2].some((k) => p.min[k] >= q.max[k] - 1e-6 || q.min[k] >= p.max[k] - 1e-6)) continue
    const r = solidOp(out, id, tool, op)
    if (isErr(r)) {
      last = r
      continue
    }
    any = true
    out = r.mesh
  }
  if (!any) return last ?? { error: `Nothing to ${op === 'cut' ? 'cut' : 'intersect'} there: it doesn’t reach the shape.` }
  return { mesh: out, sel: madeBy(out, key, 'cap'), op, tools: [{ mesh: tool, body: body ?? bodies[0] }] }
}
const solidResult = (r: { mesh: Mesh } | SolidError, op: 'join' | 'cut' | 'intersect', tool: Mesh, body: string, key: string): RunOut => (isErr(r) ? r : { mesh: r.mesh, sel: madeBy(r.mesh, key, 'cap'), op, tools: [{ mesh: tool, body }] })

/** Drawings that have been made into something are put away, unless they still outline an area of their own. */
function without(m: Mesh, ids: string[], done: Region[] = []): Mesh {
  if (!m.sketches) return m
  const mine = new Set(ids)
  const keep = new Set<string>()
  for (const s of m.sketches) {
    if (!mine.has(s.id) || s.used || !isClosedCurve(s.curve)) continue
    for (const r of regionsOn(m, s.frame)) if (r.curves.length === 1 && r.curves[0] === s.id && !done.some((d) => inRegion(d, to2(d.frame, to3(r.frame, r.at))))) keep.add(s.id)
  }
  return { ...m, sketches: m.sketches.map((s) => (mine.has(s.id) && !keep.has(s.id) ? { ...s, used: true } : s)) }
}

// ---- drawing and shapes -----------------------------------------------------

function runShape(m: Mesh, f: FeatureOf<'shape'>): RunOut {
  const b = meshBounds(f.mesh)
  let tool = shiftMesh({ verts: f.mesh.verts, faces: f.mesh.faces.map((x, i) => ({ ...x, id: `${f.key}.r${i}`, body: undefined })) }, vsub(f.at, [b.centre[0], b.min[1], b.centre[2]]))
  if (solid()) tool = closeRims(tool, f.key) ?? tool
  const r = addTool(m, tool, f.op === 'auto' && !solid() ? 'new' : f.op, null, f.key)
  if (isErr(r)) return r
  // a separate shape is called what it is
  const id = r.tools?.[0].body
  const mesh = r.op === 'new' && id ? { ...r.mesh, bodies: r.mesh.bodies?.map((x) => (x.id === id && /^Part/.test(x.name) ? { ...x, name: f.name } : x)) } : r.mesh
  return { ...r, mesh, sel: madeBy(mesh, f.key) }
}

function runSketch(m: Mesh, f: FeatureOf<'sketch'>): RunOut {
  const bad = curveProblem(f.sketch.curve)
  if (bad) return { error: bad }
  let frame = f.sketch.frame
  if (f.on) {
    const face = findFace(m, f.on)
    if (!face) return goneFace(f.on, m)
    frame = faceFrame(m, face)
    if (!f.lift) f = onRim(m, face, frame, f)
  }
  if (f.lift) frame = { ...frame, o: vadd(frame.o, vscale(frame.n, f.lift)) }
  return { mesh: { ...m, sketches: [...(m.sketches ?? []), { ...f.sketch, frame, id: f.key }] }, sel: [], feature: f }
}

function runTrim(m: Mesh, f: FeatureOf<'trim'>): RunOut {
  const s = m.sketches?.find((x) => x.id === f.sketch && !x.used)
  if (!s) return { error: 'The drawing this trimmed is gone.' }
  const { left } = trimAt(m, s, f.at)
  const rest = left.map((pts, i): Sketch => ({ ...s, id: i ? `${f.key}.${i + 1}` : f.key, curve: { kind: 'path', pts, closed: false } }))
  return { mesh: { ...m, sketches: [...m.sketches!.map((x) => (x === s ? { ...x, used: true } : x)), ...rest] }, sel: [] }
}

/** The points of a drawing that can sit on a face's rim: a line's points, a rectangle's corners. */
const pinned = (c: SketchCurve): Pt[] => {
  if (c.kind === 'path' || c.kind === 'curve') return c.pts
  if (c.kind === 'arc') return [c.a, c.b]
  if (c.kind !== 'rect') return []
  const x = c.w / 2, y = c.h / 2
  return [{ x: c.x - x, y: c.y - y }, { x: c.x + x, y: c.y + y }, { x: c.x - x, y: c.y + y }, { x: c.x + x, y: c.y - y }]
}
/** Points on the rim keep their place along it when the face is a new size; the first time, they are noted. */
function onRim(m: Mesh, face: MeshFace, frame: Frame, f: FeatureOf<'sketch'>): FeatureOf<'sketch'> {
  const ring = faceVerts(m, face).map((p) => to2(frame, p))
  const lo = { x: Math.min(...ring.map((p) => p.x)), y: Math.min(...ring.map((p) => p.y)) }
  const size = { x: Math.max(...ring.map((p) => p.x)) - lo.x || 1, y: Math.max(...ring.map((p) => p.y)) - lo.y || 1 }
  const part = (p: Pt) => ({ x: (p.x - lo.x) / size.x, y: (p.y - lo.y) / size.y })
  const far = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y)
  const sides = ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const)
  const c = f.sketch.curve
  if (!f.pins) {
    const pins = pinned(c).map((p): Pin | null => {
      const s = sides.find(([a, b]) => segDist(p, a, b) < 1e-4)
      return s ? { a: part(s[0]), b: part(s[1]), t: far(s[0], p) / far(s[0], s[1]) } : null
    })
    return { ...f, pins }
  }
  const at = f.pins.map((k): Pt | null => {
    if (!k) return null
    let best: Pt | null = null
    let bd = 0.4
    for (const [a, b] of sides) for (const [p, q] of [[a, b], [b, a]]) {
      const d = far(part(p), k.a) + far(part(q), k.b)
      if (d < bd) (bd = d), (best = { x: p.x + (q.x - p.x) * k.t, y: p.y + (q.y - p.y) * k.t })
    }
    return best
  })
  // still where it was drawn: nothing to bring along
  const was = pinned(c)
  if (at.every((p, i) => !p || far(p, was[i]) < 1e-3)) return f
  let curve = c
  if (c.kind === 'path' || c.kind === 'curve') curve = { ...c, pts: c.pts.map((p, i) => at[i] ?? p) }
  else if (c.kind === 'arc') curve = { ...c, a: at[0] ?? c.a, b: at[1] ?? c.b }
  else if (c.kind === 'rect') {
    const pair = at[0] && at[1] ? [at[0], at[1]] : at[2] && at[3] ? [at[2], at[3]] : null
    const one = at.findIndex((p) => p)
    if (pair && Math.abs(pair[0].x - pair[1].x) > 0.02 && Math.abs(pair[0].y - pair[1].y) > 0.02) curve = { ...c, x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2, w: Math.abs(pair[0].x - pair[1].x), h: Math.abs(pair[0].y - pair[1].y) }
    else if (one >= 0) curve = { ...c, x: c.x + at[one]!.x - was[one].x, y: c.y + at[one]!.y - was[one].y }
  }
  return { ...f, sketch: { ...f.sketch, curve } }
}

// ---- push and pull ----------------------------------------------------------

/** How far a pull goes: what was asked for, level with a face, or right through. */
function distance(m: Mesh, f: FeatureOf<'pull'>, o: V3, n: V3, verts: V3[]): number | SolidError {
  if (f.extent.to === 'face') {
    const t = findFace(m, f.extent.face)
    if (!t) return goneFace(f.extent.face, m)
    return vdot(vsub(vmean(faceVerts(m, t)), o), n)
  }
  if (f.extent.to === 'all') {
    const h = verts.map((p) => vdot(vsub(p, o), n))
    return f.d < 0 ? Math.min(0, ...h) - 0.5 : Math.max(0, ...h) + 0.5
  }
  return f.d
}

function runPull(m0: Mesh, f: FeatureOf<'pull'>): RunOut {
  let m = m0
  const sel: string[] = []
  const tools: NonNullable<RunResult['tools']> = []
  let did: RunResult['op']
  const note: string[] = []
  const joins: string[] = []
  // whole faces: neighbours in one plane go together
  const faces: MeshFace[] = []
  for (const r of f.faces ?? []) {
    const x = findFace(m, r)
    if (!x) return goneFace(r, m)
    if (!faces.includes(x)) faces.push(x)
  }
  const groups: MeshFace[][] = []
  for (const x of faces) {
    const n = newell(faceVerts(m, x))
    const es = new Set(x.loop.map((v, i) => edgeKey(v, x.loop[(i + 1) % x.loop.length])))
    const near = groups.filter((g) => g.some((y) => bodyId(x) === bodyId(y) && vdot(newell(faceVerts(m, y)), n) > 1 - 1e-7 && y.loop.some((v, i) => es.has(edgeKey(v, y.loop[(i + 1) % y.loop.length])))))
    const all = [x, ...near.flat()]
    for (const g of near) groups.splice(groups.indexOf(g), 1)
    groups.push(all)
  }
  for (let gi = 0; gi < groups.length; gi++) {
    const ids = groups[gi].map((x) => x.id)
    const now = ids.map((id) => m.faces.find((x) => x.id === id)).filter((x): x is MeshFace => !!x)
    if (!now.length) continue
    const n = newell(faceVerts(m, now[0]))
    const d = distance(m, f, m.verts[now[0].loop[0]], n, m.verts)
    if (isErr(d)) return d
    const drawn = (m.sketches ?? []).filter((s) => !s.used && now.some((x) => liesOn(m, x, s))).map((s) => s.id)
    if (Math.abs(d) < 1e-6) {
      sel.push(...ids)
      continue
    }
    const key = `${f.key}${gi ? `g${gi}` : ''}`
    const tool = prism(m.verts, now.map((x, i) => ({ loop: x.loop, id: `${key}.cap${i || ''}` })), n, 0, d, key)
    const body = bodyId(now[0])
    const op: Exclude<SolidOp, 'auto'> = f.op === 'auto' ? (d > 0 ? 'join' : 'cut') : f.op
    did = op
    if (op === 'new') {
      const r = addTool(m, tool, 'new', null, key)
      if (isErr(r)) return r
      m = r.mesh
      sel.push(...r.sel)
      tools.push(...(r.tools ?? []))
      continue
    }
    const rename = new Map(now.map((x, i) => [`${key}.cap${i || ''}`, x]))
    let r = solidOp(m, body, tool, op, { rename: op === 'intersect' ? undefined : rename, seam: f.seam && op === 'join' })
    if (isErr(r)) return r
    if (f.connect && op === 'join') {
      const c = connect(r.mesh, body, tool, m, f.seam)
      if (isErr(c)) return c
      joins.push(...c.joins)
      r = c
    }
    // what's drawn on the face goes with it
    m = drawn.length && now.some((x) => r.mesh.faces.some((y) => y.id === x.id)) ? { ...r.mesh, sketches: r.mesh.sketches?.map((s) => (drawn.includes(s.id) ? { ...s, frame: { ...s.frame, o: vadd(s.frame.o, vscale(n, d)) } } : s)) } : r.mesh
    tools.push({ mesh: tool, body })
    sel.push(...have(m, ids))
  }
  // drawn areas
  const regions: Region[] = []
  for (const r of f.regions ?? []) {
    const x = findRegion(m, r)
    if (isErr(x)) return x
    regions.push(x)
  }
  if (regions.length) {
    const fr = regions[0].frame
    const d = distance(m, f, fr.o, fr.n, m.verts.length ? m.verts : [fr.o])
    if (isErr(d)) return d
    if (Math.abs(d) > 1e-6) {
      // areas side by side make one solid, with no wall between them
      const verts: V3[] = [], loops: number[][] = []
      for (const r of regions) {
        const x = regionLoops(r)
        loops.push(...x.loops.map((l) => l.map((v) => v + verts.length)))
        verts.push(...x.verts)
      }
      const w = stitch(weld({ verts, faces: loops.map((loop, i) => ({ id: `a${i}`, loop })) }, 1e-6))
      const tool = regions.length === 1 ? regionPrism(regions[0], 0, d, f.key) : prism(w.verts, w.faces.map((x) => ({ loop: x.loop })), fr.n, 0, d, f.key)
      // the solid it was drawn on
      const at = to3(fr, regions[0].at)
      const on = m.faces.find((x) => {
        const ps = faceVerts(m, x)
        return Math.abs(vdot(newell(ps), fr.n)) > 1 - 1e-6 && Math.abs(vdot(vsub(ps[0], at), fr.n)) < 2e-3 && pointInPolygon(regions[0].at, ps.map((p) => to2(fr, p)))
      })
      const facing = on ? vdot(newell(faceVerts(m, on)), fr.n) > 0 : false
      const op: SolidOp = f.op === 'auto' ? (on ? (d > 0 === facing ? 'join' : 'cut') : 'auto') : f.op
      const before = without(m, regions.flatMap((r) => r.curves), regions)
      const r = addTool(before, tool, op, on && op !== 'cut' && op !== 'intersect' ? bodyId(on) : on ? bodyId(on) : null, f.key)
      if (isErr(r)) return r
      m = r.mesh
      did = r.op
      if (f.connect && r.op === 'join' && on) {
        const c = connect(m, bodyId(on), tool, before)
        if (isErr(c)) return c
        joins.push(...c.joins)
        m = c.mesh
      }
      tools.push(...(r.tools ?? []))
      sel.push(...r.sel)
    }
  }
  return { mesh: m, sel, op: did, tools, ...(note.length ? { note: note.join(' ') } : {}), ...(joins.length ? { joins } : {}) }
}

// ---- lines on the glass -----------------------------------------------------

/** Divide a face along lines. Returns the loops, and the area each came from. */
function divide(verts: V3[], m: Mesh, face: MeshFace, lines: (fr: ReturnType<typeof faceFrame>) => [Pt, Pt][]): { loop: number[]; at: Region }[] {
  const fr = faceFrame(m, face)
  const ps = face.loop.map((v) => to2(fr, m.verts[v]))
  const all: [string, Pt, Pt][] = [...ps.map((p, i) => ['edge', p, ps[(i + 1) % ps.length]] as [string, Pt, Pt]), ...lines(fr).map(([a, b]) => ['line', a, b] as [string, Pt, Pt])]
  const put = (p: Pt) => {
    const i = ps.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6)
    return i >= 0 ? face.loop[i] : verts.push(to3(fr, p)) - 1
  }
  return areasOf(all, fr)
    .filter((r) => pointInPolygon(r.at, ps))
    .sort((a, b) => b.area - a.area)
    .flatMap((r) => {
      const outer = r.outer.map(put), holes = r.holes.map((h) => h.map(put))
      return (holes.length ? splitHoles(verts, outer, holes, fr.n, 'corners') : [outer]).map((loop) => ({ loop, at: r }))
    })
}

/** Swap one face for the parts it was divided into; the first keeps its name. */
function replaceFace(faces: MeshFace[], face: MeshFace, parts: { loop: number[]; open?: boolean }[]): MeshFace[] {
  const taken = new Set(faces.map((x) => x.id))
  const stem = face.id.split('~')[0]
  let k = 1
  const next = () => {
    do k++
    while (taken.has(`${stem}~${k}`))
    return `${stem}~${k}`
  }
  const out = parts.map((p, i): MeshFace => ({ ...face, id: i ? next() : face.id, ...(i && face.name ? { name: undefined } : {}), loop: p.loop, ...(p.open ? { open: true } : {}) }))
  for (const x of out) if (x.name === undefined) delete x.name
  return faces.flatMap((x) => (x === face ? out : [x]))
}

const tidy = (m: Mesh): Mesh => stitch(weld(m, 1e-6))

function runImprint(m: Mesh, f: FeatureOf<'imprint'>): RunOut {
  const regions: Region[] = []
  for (const r of f.regions) {
    const x = findRegion(m, r)
    if (isErr(x)) return x
    regions.push(x)
  }
  const ids = new Set([...f.sketches, ...regions.flatMap((r) => r.curves)])
  const drawn = (m.sketches ?? []).filter((s) => ids.has(s.id))
  if (!drawn.length) return { error: 'The drawing this was made from is gone.' }
  const verts = [...m.verts]
  let faces = m.faces
  let made = 0
  const opened: string[] = []
  for (const face of m.faces) {
    const fr = faceFrame(m, face)
    const here = drawn.filter((s) => vdot(s.frame.n, fr.n) > 1 - 1e-6 && Math.abs(vdot(vsub(s.frame.o, fr.o), fr.n)) < 2e-3)
    if (!here.length) continue
    const parts = divide(verts, m, face, (x) => here.flatMap((s) => segmentsIn(x, s)))
    const inside = (at: Region) => f.as === 'opening' && regions.some((r) => inRegion(r, to2(r.frame, to3(at.frame, at.at))))
    if (parts.length < 2 && !parts.some((p) => inside(p.at))) continue
    made += parts.length - 1
    // the part that stays glass keeps the face's name
    const sorted = [...parts.filter((p) => !inside(p.at)), ...parts.filter((p) => inside(p.at))]
    const before = new Set(faces.map((x) => x.id))
    faces = replaceFace(faces, face, sorted.map((p) => ({ loop: p.loop, open: inside(p.at) })))
    opened.push(...faces.filter((x) => (!before.has(x.id) || x.id === face.id) && x.open).map((x) => x.id))
    if (f.as === 'opening') made++
  }
  if (!made) return { error: 'The lines don’t divide a face. Draw right across it, or close the shape.' }
  const mesh = tidy(without({ ...m, verts, faces }, [...ids]))
  return { mesh: { ...mesh, sketches: mesh.sketches?.map((s) => (ids.has(s.id) ? { ...s, used: true } : s)) }, sel: opened }
}

function runEdge(m: Mesh, f: FeatureOf<'edge'>): RunOut {
  const E = edges(m)
  const keys: string[] = []
  for (const e of f.edges) {
    const k = findEdge(m, e)
    if (!k || !E.has(k)) return { error: 'An edge this pulled is gone. Pick others, or delete this step.' }
    if (!keys.includes(k)) keys.push(k)
  }
  if (Math.abs(f.d) < 1e-6) return { mesh: m, sel: [], edges: f.edges }
  const mine = [...new Set(keys.map((k) => bodyId(m.faces[E.get(k)!.faces[0]])))]
  // as neatly as it will go, without glass passing through glass
  const tried = [true, false].map((slide) => {
    const r = pullEdges(m, keys, f.way, f.d, f.key, slide)
    if ('error' in r) return r
    const t = tidy(r)
    const spoilt = mine.some((id) => {
      const a = takeBody(m, id), b = takeBody(t, id)
      if ((whole(a) && !whole(b)) || (isClosed(a) && !isClosed(b))) return true
      const x = faceClashes(a), y = faceClashes(b)
      return y.crossing.length > x.crossing.length || y.doubled.length > x.doubled.length
    })
    return spoilt ? { error: 'That’s too far: glass would pass through other glass of the same part. Go less far, or another way.' } : { r, t }
  })
  const good = tried.find((x) => !('error' in x)) ?? tried[0]
  if ('error' in good) return good
  const { r, t } = good
  const now = keys.map((k) => edgeEnds(k)).map(([a, b]) => ({ a: r.verts[a], b: r.verts[b] }))
  let mesh = keepHardware(m, t)
  const joins: string[] = []
  if (f.connect && f.d) for (const body of mine) {
    const all = bodyIds(mesh).includes(body) && bodyIds(mesh).length > 1 ? ready(mesh, body) : null
    if (!all || isErr(all)) continue
    const c = connect(mesh, body, all, m)
    if (isErr(c)) return c
    joins.push(...c.joins)
    mesh = c.mesh
  }
  return { mesh, sel: [], edges: now, ...(joins.length ? { joins } : {}) }
}
function runRidge(m: Mesh, f: FeatureOf<'ridge'>): RunOut {
  const s = (m.sketches ?? []).find((x) => x.id === f.sketch)
  if (!s) return { error: 'The line this ridge was made from is gone.' }
  if (isClosedCurve(s.curve)) return { error: 'A ridge is made from a line. Pull a closed shape instead.' }
  const face = m.faces.find((x) => {
    const fr = faceFrame(m, x)
    if (vdot(fr.n, s.frame.n) < 1 - 1e-6 || Math.abs(vdot(vsub(s.frame.o, fr.o), fr.n)) > 2e-3) return false
    const ps = faceVerts(m, x).map((p) => to2(fr, p))
    return segmentsIn(fr, s).some(([a, b]) => pointInPolygon({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ps))
  })
  if (!face) return { error: 'The line isn’t on a face any more. Draw it again.' }
  const fr = faceFrame(m, face)
  const ps = faceVerts(m, face).map((p) => to2(fr, p))
  const segs = segmentsIn(fr, s)
  const ends = [segs[0][0], segs[segs.length - 1][1]]
  const onRim = (p: Pt) => ps.some((a, i) => {
    const b = ps[(i + 1) % ps.length]
    return Math.abs(Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(p.x - b.x, p.y - b.y) - Math.hypot(a.x - b.x, a.y - b.y)) < 1e-4
  })
  // an end inside the face: hips run from it to the corners nearest that end
  const hips: [Pt, Pt][] = []
  if (ends.some((e) => !onRim(e))) for (const c of ps) {
    const e = [...ends].sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0]
    if (!onRim(e)) hips.push([c, e])
  }
  const verts = [...m.verts]
  const parts = divide(verts, m, face, () => [...segs, ...hips])
  if (parts.length < 2) return { error: 'The line has to run right across the face, or have clear space round both ends.' }
  const split = tidy({ ...m, verts, faces: replaceFace(m.faces, face, parts) })
  const line = segs.map(([a, b]) => [to3(fr, a), to3(fr, b)] as [V3, V3])
  const on = (p: V3) => line.some(([a, b]) => Math.abs(vdist(p, a) + vdist(p, b) - vdist(a, b)) < 1e-6)
  const mine = new Set(split.faces.filter((x) => bodyId(x) === bodyId(face)).flatMap((x) => x.loop))
  const mesh: Mesh = { ...split, verts: split.verts.map((p, i) => (mine.has(i) && on(p) ? vadd(p, vscale(fr.n, f.d)) : p)), sketches: split.sketches?.map((x) => (x.id === s.id ? { ...x, used: true } : x)) }
  const bent = mesh.faces.filter((x) => flatness(faceVerts(mesh, x)) > 1 / 32)
  return { mesh, sel: [], ...(bent.length ? { note: `${bent.map(faceLabel).join(', ')} can’t stay flat with this ridge. Split ${bent.length === 1 ? 'it' : 'them'} into triangles, or run the line square across.` } : {}) }
}

// ---- parts ------------------------------------------------------------------

function runCombine(m: Mesh, f: FeatureOf<'combine'>): RunOut {
  let out = m
  const ids = bodyIds(m)
  if (!ids.includes(f.target) || f.tools.some((t) => !ids.includes(t))) return { error: 'One of the parts this joins is gone.' }
  for (const t of f.tools) {
    const tool = ready(m, t)
    if (isErr(tool)) return tool
    const r = solidOp(f.keep ? out : putBody(out, t, null), f.target, { ...tool, faces: tool.faces.map((x) => ({ ...x, body: undefined })) }, f.op)
    if (isErr(r)) return r
    out = r.mesh
  }
  return { mesh: out, sel: out.faces.filter((x) => bodyId(x) === f.target).map((x) => x.id), op: f.op }
}

function runSlice(m: Mesh, f: FeatureOf<'slice'>): RunOut {
  const n = vnorm(f.n)
  const side = (p: V3) => vdot(vsub(p, f.o), n)
  const bodies = (f.body !== null && bodyIds(m).includes(f.body) ? [f.body] : live(m)).filter((id) => {
    const hs = takeBody(m, id).verts.map(side)
    return Math.min(...hs) < -1e-4 && Math.max(...hs) > 1e-4
  })
  if (!bodies.length) return { error: 'The cut doesn’t pass through the shape.' }
  if (f.keep === 'seam') {
    const verts = [...m.verts]
    let faces = m.faces
    for (const face of m.faces) {
      if (!bodies.includes(bodyId(face))) continue
      const ps = faceVerts(m, face), hs = ps.map(side)
      if (Math.min(...hs) > -1e-5 || Math.max(...hs) < 1e-5) continue
      const cut = divide(verts, m, face, (fr) => {
        // where the plane crosses the face's own plane
        const dir = vcross(n, fr.n)
        const l = vdot(dir, dir)
        if (l < 1e-12) return []
        const p = vadd(fr.o, vscale(vcross(fr.n, dir), side(fr.o) / l))
        const a = to2(fr, vadd(p, vscale(vnorm(dir), 1e3))), b = to2(fr, vadd(p, vscale(vnorm(dir), -1e3)))
        const x = crossings(ps.map((q) => to2(fr, q)), a, b)
        return x.slice(1).map((q, i) => [x[i], q])
      })
      if (cut.length > 1) faces = replaceFace(faces, face, cut)
    }
    const mesh = tidy({ ...m, verts, faces })
    return { mesh, sel: [] }
  }
  const b = meshBounds(m)
  const size = b.size * 2 + 10 + vdist(b.centre, f.o)
  // the cutter's square is centred near the model, wherever the point on the plane was
  const o = vsub(b.centre, vscale(n, side(b.centre)))
  let out = m
  for (const id of bodies) {
    const a = ready(m, id)
    if (isErr(a)) return a
    const half = (up: boolean): Mesh | SolidError => {
      const t = halfSpace(o, up ? n : vscale(n, -1), size, up ? f.key : `${f.key}b`)
      const r = combine(a, f.open ? { ...t, faces: t.faces.map((x) => (x.id.endsWith('.cut') ? { ...x, open: true, name: 'Opening' } : x)) } : t, 'intersect')
      return isErr(r) ? r : r.mesh
    }
    if (f.keep === 'both') {
      const hi = half(true), lo = half(false)
      if (isErr(hi)) return hi
      if (isErr(lo)) return lo
      out = putBody(out, id, lo)
      const nid = `${f.key}${id}`
      out = nameBody(putBody(out, nid, hi), nid)
      out = nameBody(out, id)
    } else {
      const r = half(f.keep === 'above')
      if (isErr(r)) return r
      out = putBody(out, id, r)
    }
  }
  return { mesh: out, sel: out.faces.filter((x) => /\.cut(~|$)/.test(x.id) && x.id.startsWith(f.key)).map((x) => x.id) }
}

/** Where a line crosses a polygon's edge, in order along the line. */
function crossings(ps: Pt[], a: Pt, b: Pt): Pt[] {
  const d = { x: b.x - a.x, y: b.y - a.y }
  const out: { t: number; p: Pt }[] = []
  ps.forEach((p, i) => {
    const q = ps[(i + 1) % ps.length]
    const e = { x: q.x - p.x, y: q.y - p.y }
    const den = d.x * e.y - d.y * e.x
    if (Math.abs(den) < 1e-12) return
    const t = ((p.x - a.x) * e.y - (p.y - a.y) * e.x) / den, s = ((p.x - a.x) * d.y - (p.y - a.y) * d.x) / den
    if (s < -1e-9 || s > 1 + 1e-9) return
    const at = s < 1e-7 ? p : s > 1 - 1e-7 ? q : { x: p.x + e.x * s, y: p.y + e.y * s }
    if (!out.some((x) => Math.hypot(x.p.x - at.x, x.p.y - at.y) < 1e-7)) out.push({ t, p: at })
  })
  return out.sort((x, y) => x.t - y.t).map((x) => x.p)
}

function runMove(m: Mesh, f: FeatureOf<'move'>): RunOut {
  if (f.body !== null && !bodyIds(m).includes(f.body)) return { error: 'The part this moved is gone.' }
  const mine = new Set(m.faces.filter((x) => f.body === null || bodyId(x) === f.body).flatMap((x) => x.loop))
  if (!mine.size && !m.sketches?.length) return { mesh: m, sel: [] }
  const c = mine.size ? meshBounds({ verts: [...mine].map((v) => m.verts[v]), faces: [] }).centre : ([0, 0, 0] as V3)
  const go = (p: V3) => {
    let q = f.scale === 1 ? p : vadd(c, vscale(vsub(p, c), f.scale))
    if (f.turn?.angle) q = rotateAbout(q, c, AXES[f.turn.axis], (f.turn.angle * Math.PI) / 180)
    return vadd(q, f.d)
  }
  const dir = (v: V3) => (f.turn?.angle ? rotateAbout(v, [0, 0, 0], AXES[f.turn.axis], (f.turn.angle * Math.PI) / 180) : v)
  const mesh: Mesh = {
    ...m,
    verts: m.verts.map((p, i) => (mine.has(i) ? go(p) : p)),
    // drawings on what moved go with it
    sketches: m.sketches?.map((s) => (f.body === null || onBody(m, s, f.body) ? { ...s, frame: { o: go(s.frame.o), u: dir(s.frame.u), v: dir(s.frame.v), n: dir(s.frame.n) } } : s)),
  }
  if (!mesh.sketches) delete mesh.sketches
  const sel = m.faces.filter((x) => f.body === null || bodyId(x) === f.body).map((x) => x.id)
  let out = keepHardware(m, mesh)
  if (f.body === null || !solid() || bodyIds(m).length < 2) return { mesh: out, sel }
  const body = f.body
  const own = ready(out, body)
  if (isErr(own)) return { mesh: out, sel }
  if (!f.connect) {
    const touches = live(out).filter((id) => id !== body && joined(out, id, own)).map((id) => bodyName(out, id))
    return { mesh: out, sel, ...(touches.length ? { touches } : {}) }
  }
  const joins: string[] = []
  for (const id of live(out).filter((x) => x !== body && joined(out, x, own))) {
    const r = merge(out, body, id)
    if (isErr(r)) return r
    joins.push(bodyName(m, id))
    out = r.mesh
  }
  return { mesh: out, sel: have(out, sel), ...(joins.length ? { joins } : {}) }
}
/** Is a drawing on this face (its middle, at least)? */
function liesOn(m: Mesh, x: MeshFace, s: Sketch): boolean {
  const fr = faceFrame(m, x)
  if (vdot(s.frame.n, fr.n) < 1 - 1e-6 || Math.abs(vdot(vsub(s.frame.o, fr.o), fr.n)) > 2e-3) return false
  const segs = segmentsIn(fr, s)
  const c = segs.reduce((a, [p]) => ({ x: a.x + p.x / segs.length, y: a.y + p.y / segs.length }), { x: 0, y: 0 })
  return pointInPolygon(c, faceVerts(m, x).map((p) => to2(fr, p)))
}
const onBody = (m: Mesh, s: Sketch, body: string) => m.faces.some((x) => {
  if (bodyId(x) !== body) return false
  const ps = faceVerts(m, x)
  return vdot(newell(ps), s.frame.n) > 1 - 1e-6 && Math.abs(vdot(vsub(ps[0], s.frame.o), s.frame.n)) < 2e-3
})

function runRepeat(m: Mesh, f: FeatureOf<'repeat'>, ctx: RunContext): RunOut {
  let tools: { mesh: Mesh; body: string }[]
  let op: Exclude<SolidOp, 'auto'>
  let drawnOn: { u: V3; v: V3 } | null = null
  if (f.of !== null) {
    const src = ctx.source?.(f.of)
    if (!src) return { error: 'The step this repeats is gone.' }
    const r = runFeature(src.mesh, src.feature, ctx)
    if (isErr(r)) return r
    if (!r.tools?.length || !r.op) return { error: 'Only steps that add or cut away a shape can be repeated.' }
    tools = r.tools
    const r0 = src.feature.kind === 'pull' ? src.feature.regions?.[0] : undefined
    const area = r0 && findRegion(src.mesh, r0)
    if (area && !isErr(area)) drawnOn = area.frame
    op = r.op
  } else {
    if (f.part !== undefined && !bodyIds(m).includes(f.part)) return { error: 'The part this repeats is gone.' }
    tools = (f.part !== undefined ? [f.part] : live(m)).map((id) => ({ mesh: takeBody(m, id), body: id }))
    op = 'join'
  }
  if (typeof f.axis === 'string' && !drawnOn) return { error: 'This wasn’t drawn on a face, so choose one of the other directions.' }
  const axis = typeof f.axis === 'string' ? drawnOn![f.axis] : AXES[f.axis]
  const along = (p: V3) => vdot(p, axis)
  const n = Math.max(2, Math.min(48, Math.round(f.count)))
  const whole = f.of === null ? meshBounds(f.part !== undefined ? takeBody(m, f.part) : m) : null
  // one part goes round, or across to the other side of, what it sits with
  const rest = f.part !== undefined ? m.faces.filter((x) => bodyId(x) !== f.part && live(m).includes(bodyId(x))) : []
  const hub = rest.length ? meshBounds({ verts: rest.flatMap((x) => faceVerts(m, x)), faces: [] }).centre : null
  const middle: V3 = hub ?? [0, 0, 0]
  if (whole && f.part !== undefined && f.how === 'round') {
    const off = vsub(whole.centre, middle)
    if (Math.hypot(...vsub(off, vscale(axis, vdot(off, axis)))) < 1e-3) return { error: 'This part is right in the middle of the turn, so every copy would land on it. Move it out to one side first, or repeat it in a row.' }
  }
  const across = hub && whole && (along(whole.min) > along(hub) - 1e-6 || along(whole.max) < along(hub) + 1e-6) ? along(hub) : null
  let out = m
  const step = (k: number, body: string, tb: ReturnType<typeof meshBounds>): { fn: (p: V3) => V3; flip: boolean } => {
    const about = whole ?? (bodyIds(m).includes(body) ? meshBounds(takeBody(m, body)) : tb)
    if (f.how === 'row') return { fn: (p) => vadd(p, vscale(axis, k * (f.of === null ? along(tb.max) - along(tb.min) + f.gap : f.gap))), flip: false }
    if (f.how === 'round') return { fn: (p) => rotateAbout(p, f.of === null ? middle : about.centre, axis, (2 * Math.PI * k) / n), flip: false }
    const c = f.of === null ? (across ?? along(about.min)) : along(about.centre)
    return { fn: (p) => vadd(p, vscale(axis, 2 * (c - along(p)))), flip: true }
  }
  for (let t = 0; t < tools.length; t++) {
    const { mesh: tool, body } = tools[t]
    const tb = meshBounds(tool)
    // the parts a copy may become one with: where it was made and the copies before it
    let family = [body]
    for (let k = 1; k < (f.how === 'mirror' ? 2 : n); k++) {
      const { fn, flip } = step(k, body, tb)
      const key = `${f.key}c${k}${t ? `t${t}` : ''}`
      const c = mapMesh({ verts: tool.verts, faces: tool.faces.map((x, i) => ({ ...x, id: `${key}.r${i}`, body: undefined })) }, fn, flip)
      const closed = closeRims(c, key)
      if (!closed || !isClosed(closed)) return { error: 'This part has no clear inside, so it can’t be repeated as a solid.' }
      if (f.roll !== undefined) {
        const adds = op === 'join' || op === 'new'
        const mine = family.filter((id) => bodyIds(out).includes(id))
        const others = f.roll ? live(out).filter((id) => !mine.includes(id)) : []
        const r = addTool(out, closed, adds ? 'auto' : op, [...mine, ...others], key, f.of === null ? bodyName(m, body) : undefined)
        if (isErr(r)) {
          if (op === 'cut' && /reach/.test(r.error)) continue
          return r
        }
        out = r.mesh
        if (adds && r.tools) family = [...new Set([...mine, r.tools[0].body])]
        continue
      }
      const r = op === 'new' ? addTool(out, closed, 'auto', null, key) : addTool(out, closed, op === 'join' && f.of === null ? 'join' : op, bodyIds(out).includes(body) ? body : null, key)
      if (isErr(r)) {
        // a copy that misses the shape has nothing to cut
        if (op === 'cut' && /reach/.test(r.error)) continue
        return r
      }
      out = r.mesh
    }
  }
  if (out === m) return { error: 'None of the copies reach the shape.' }
  return { mesh: out, sel: out.faces.filter((x) => x.id.startsWith(`${f.key}c`)).map((x) => x.id), op, tools }
}

// ---- edges and borders ------------------------------------------------------

function runBorder(m: Mesh, f: FeatureOf<'border'>): RunOut {
  const verts = [...m.verts]
  let faces = m.faces
  let k = 0
  const sel: string[] = []
  for (const ref of f.faces) {
    const face = findFace(m, ref)
    if (!face) return goneFace(ref, m)
    const fr = faceFrame(m, face)
    const ps = faceVerts(m, face).map((p) => to2(fr, p))
    const inner = f.w > 1e-6 ? offsetPolygon(ps, f.w) : null
    // clear of the edge all the way round, not only at its corners
    const room = (a: Pt[], b: Pt[]) => a.every((p) => b.every((c, i) => segDist(p, c, b[(i + 1) % b.length]) > f.w * 0.98))
    const simple = inner && inner.every((p) => pointInPolygon(p, ps)) && !crosses(inner) && room(inner, ps) && room(ps, inner)
    if (!inner || !simple) return { error: `A border ${Math.round(f.w * 1000) / 1000}" wide doesn’t fit inside ${faceLabel(face)}.` }
    const il = inner.map((p) => verts.push(to3(fr, p)) - 1)
    const loops = il.length === face.loop.length ? face.loop.map((v, i) => [v, face.loop[(i + 1) % il.length], il[(i + 1) % il.length], il[i]]) : splitHoles(verts, face.loop, [wind(inner, true) === inner ? [...il].reverse() : il], fr.n, 'corners')
    sel.push(face.id)
    faces = faces.flatMap((x) => (x === face ? [{ ...x, loop: il }, ...loops.map((loop): MeshFace => ({ id: `${f.key}.in${k++}`, loop, ...(x.body ? { body: x.body } : {}) }))] : [x]))
  }
  return { mesh: tidy({ ...m, verts, faces }), sel }
}
const segDist = (p: Pt, a: Pt, b: Pt) => {
  const x = b.x - a.x, y = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)))
  return Math.hypot(a.x + t * x - p.x, a.y + t * y - p.y)
}
const crosses = (ps: Pt[]) => {
  const side = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 2; j < ps.length; j++) {
      if (i === 0 && j === ps.length - 1) continue
      const [a, b, c, d] = [ps[i], ps[i + 1], ps[j], ps[(j + 1) % ps.length]]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
    }
  return false
}

function runBevel(m0: Mesh, f: FeatureOf<'bevel'>): RunOut {
  if (!(f.w > 1e-6)) return { mesh: m0, sel: [] }
  let m = m0
  // every wedge is worked out on the shape as it was, so bevels that meet are mitred by the cuts themselves
  const wedges: { body: string; tool: Mesh; op: BoolOp }[] = []
  for (let i = 0; i < f.edges.length; i++) {
    const k = findEdge(m0, f.edges[i])
    const e = k && edges(m0).get(k)
    if (!k || !e) return { error: 'An edge this bevelled is gone. Pick others, or delete this step.' }
    if (e.faces.length !== 2) return { error: 'Only an edge between two faces can be bevelled.' }
    const [F, G] = e.faces.map((x) => m0.faces[x])
    // the edge as the first face runs along it
    const j = F.loop.findIndex((v, q) => edgeKey(v, F.loop[(q + 1) % F.loop.length]) === k)
    const p = m0.verts[F.loop[j]], q = m0.verts[F.loop[(j + 1) % F.loop.length]]
    const d = vnorm(vsub(q, p))
    const n1 = newell(faceVerts(m0, F)), n2 = newell(faceVerts(m0, G))
    if (vdot(n1, n2) > 1 - 1e-6) return { error: 'That edge lies in one flat face: there is no corner to bevel.' }
    // into each face, square to the edge
    const t1 = vcross(n1, d), t2 = vscale(vcross(n2, d), -1)
    const convex = vdot(t1, n2) < 0
    const out = vscale(vnorm(vadd(n1, n2)), (convex ? 1 : -1) * f.w * 2)
    // past the ends, where that is outside the shape
    const L = vdist(p, q)
    const free = (v: number) => convex && [...edges(m0).values()].filter((x) => (x.a === v || x.b === v) && x.faces.length === 2).every((x) => isConvex(m0, x.faces, x.a, x.b))
    const [va, vb] = edgeEnds(k)
    const pv = vdist(m0.verts[va], p) < 1e-9 ? va : vb, qv = pv === va ? vb : va
    const a0 = vadd(p, vscale(d, free(pv) ? -Math.min(L, f.w * 3) : 0)), b0 = vadd(q, vscale(d, free(qv) ? Math.min(L, f.w * 3) : 0))
    // from one face to the other: straight, or round in flat strips that start and end level with the faces
    const N = Math.max(1, Math.min(8, Math.round(f.flats ?? 1)))
    const half = Math.acos(Math.max(-1, Math.min(1, vdot(t1, t2)))) / 2
    const mid = vscale(vnorm(vadd(t1, t2)), f.w / Math.cos(half))
    const e1 = vsub(vscale(t1, f.w), mid), e2 = vsub(vscale(t2, f.w), mid)
    const span = Math.PI - 2 * half
    const across = [...Array(N + 1).keys()].map((s) => {
      const u = s / N
      return s === 0 || s === N || span < 1e-6 ? vadd(vscale(t1, f.w * (1 - u)), vscale(t2, f.w * u)) : vadd(mid, vadd(vscale(e1, Math.sin((1 - u) * span) / Math.sin(span)), vscale(e2, Math.sin(u * span) / Math.sin(span))))
    })
    const M = N + 2
    const slab = (c: V3): V3[] => [...across, out].map((x) => vadd(c, x))
    const verts = [...slab(a0), ...slab(b0)]
    const tool = outward({ verts, faces: [
      // the first strip keeps its number however many there are
      ...across.slice(1).map((_, s) => ({ id: `${f.key}.b${s ? f.edges.length + i * 7 + s - 1 : i}`, loop: [s, s + 1, s + 1 + M, s + M] })),
      { id: `${f.key}.x${i}a`, loop: [N, N + 1, N + 1 + M, N + M] }, { id: `${f.key}.x${i}b`, loop: [N + 1, 0, M, N + 1 + M] },
      { id: `${f.key}.x${i}c`, loop: [...Array(M).keys()].reverse() }, { id: `${f.key}.x${i}d`, loop: [...Array(M).keys()].map((x) => x + M) },
    ] })
    wedges.push({ body: bodyId(F), tool, op: convex ? 'cut' : 'join' })
  }
  for (const w of wedges) {
    const r = solidOp(m, w.body, w.tool, w.op)
    if (isErr(r)) return r
    m = r.mesh
  }
  return { mesh: m, sel: madeBy(m, f.key, 'b'), tools: wedges.map((w) => ({ mesh: w.tool, body: w.body })), op: 'cut' }
}
function isConvex(m: Mesh, fs: number[], a: number, b: number) {
  const [F, G] = fs.map((i) => m.faces[i])
  const i = F.loop.findIndex((v, k) => edgeKey(v, F.loop[(k + 1) % F.loop.length]) === edgeKey(a, b))
  const d = vnorm(vsub(m.verts[F.loop[(i + 1) % F.loop.length]], m.verts[F.loop[i]]))
  return vdot(vcross(newell(faceVerts(m, F)), d), newell(faceVerts(m, G))) < 1e-9
}

function runOpen(m: Mesh, f: FeatureOf<'open'>): RunOut {
  const ids = new Set<string>()
  for (const r of f.faces) {
    const x = findFace(m, r)
    if (!x) return goneFace(r, m)
    ids.add(x.id)
  }
  const faces = m.faces.map((x) => {
    if (!ids.has(x.id)) return x
    const { open: _o, ...rest } = x
    return f.open ? { ...rest, open: true } : { ...rest, ...(rest.name === 'Opening' ? { name: undefined } : {}) }
  })
  for (const x of faces) if (x.name === undefined) delete x.name
  if (faces.every((x) => x.open)) return { error: 'That would leave no glass at all.' }
  return { mesh: { ...m, faces }, sel: [...ids] }
}
