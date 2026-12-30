/**
 * Every modelling command in one list, for the panel's buttons, the menus and
 * the F3 search. Commands run on the current selection with sensible amounts;
 * their numbers can then be changed under "Adjust last operation".
 */
import { DEFAULT_CHECK, edgeEnds, edgeKey, edges, faceBox, faceVerts, flatness, meshBounds, weld } from '../../mesh/mesh'
import {
  arrayRadial, bevelEdges, bevelVerts, bridgeLoops, deleteSel, dissolveEdges, dissolveFaces, dissolveVerts, duplicateFaces, edgesOfVerts, extrudeEdges, extrudeFaces, fillHole, flattenFaces,
  flipFaces, insetFaces, loopCut, markSeams, mergeByDistance, mergeVerts, mirrorMesh, noSel, planarize, recalcNormals, regionNormal, selFrom, splitFace, subdivideFaces, triangulateFaces, arrayLinear, moveVerts,
  edgeLoop, edgeRing, growVerts, selectLinked, similarFaces, type Sel,
} from '../../mesh/ops'
import { triangulateBent } from '../../mesh/shapes'
import { vadd, vmean, vscale, vsub } from '../../mesh/v3'
import type { Mesh, V3 } from '../../model/types'
import { applyModifiers, commitModifiers, currentMesh, currentModifiers, runOp, useModel } from '../../store/model'
import { MODIFIER_NAMES, newModifier } from '../../mesh/modifiers'
import { hideFaces, revealAll } from './editTool'
import type { Modifier } from '../../model/types'

export type OpGroup = 'Mesh' | 'Faces' | 'Edges' | 'Corners' | 'Glass' | 'Select' | 'Shape' | 'Snap' | 'Transform' | 'Show' | 'Live'
export type Operator = { id: string; label: string; key?: string; group: OpGroup; edit: boolean; hint?: string; run: () => void }

const md = () => useModel.getState()
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))
const faceIdx = (m: Mesh, ids: string[]) => m.faces.map((f, i) => (ids.includes(f.id) ? i : -1)).filter((i) => i >= 0)
const IN = 'in' as const

/** Press a key in the 3D view (for commands that follow the pointer, such as G). */
export function viewKey(code: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {}) {
  const cv = document.querySelector<HTMLCanvasElement>('.model-viewport .viewer3d-canvas')
  if (!cv) return
  cv.focus()
  cv.dispatchEvent(new KeyboardEvent('keydown', { code, key: '', bubbles: true, cancelable: true, ...mods }))
}

/** Corners the selection covers (every corner in object mode). */
function selectedVerts(m: Mesh): number[] {
  const st = md()
  if (!st.edit) return m.verts.map((_, i) => i)
  const s = st.sel
  if (st.selectMode === 'face') return [...new Set(m.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))]
  if (st.selectMode === 'edge') return [...new Set(s.edges.flatMap(edgeEnds))]
  return s.verts
}
const setSelection = (m: Mesh, partial: Partial<Sel>) => md().set({ sel: selFrom(m, md().selectMode, partial) })
/** Select by corners, whatever the select mode. */
const selectVerts = (m: Mesh, vs: number[]) => setSelection(m, { verts: vs, edges: edgesOfVerts(m, vs), faces: m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id) })

/** Put another mesh into this one, its base centred on a point (the 3D cursor). */
export function addMeshAt(old: Mesh, add: Mesh, at: V3): { mesh: Mesh; sel: Sel } {
  const b = meshBounds(add)
  const shift = vsub(at, [b.centre[0], b.min[1], b.centre[2]])
  const off = old.verts.length
  let k = old.faces.reduce((a, f) => Math.max(a, Number(f.id.replace(/\D/g, '')) || 0), 0)
  const faces = add.faces.map((f) => ({ ...f, id: `f${++k}`, loop: f.loop.map((v) => v + off) }))
  const mesh = weld({ verts: [...old.verts, ...add.verts.map((p) => vadd(p, shift))], faces: [...old.faces, ...faces], seams: old.seams })
  const ids = new Set(faces.map((f) => f.id))
  return { mesh, sel: selFrom(mesh, 'face', { faces: mesh.faces.filter((f) => ids.has(f.id)).map((f) => f.id) }) }
}

export const OPERATORS: Operator[] = [
  // faces
  {
    id: 'extrude', label: 'Extrude', key: 'E', group: 'Faces', edit: true, hint: 'Pull the selected faces out, with new sides',
    run: () => {
      const s = md().sel
      if (md().selectMode !== 'face' || !s.faces.length) {
        const es = md().selectMode === 'edge' ? s.edges : edgesOfVerts(currentMesh()!, s.verts)
        runOp('Extrude edges', (m) => extrudeEdges(m, es, [0, 1, 0]), { params: { x: 0, y: 1, z: 0 }, fields: [{ key: 'x', label: 'X', step: 1 / 16, unit: IN }, { key: 'y', label: 'Y', step: 1 / 16, unit: IN }, { key: 'z', label: 'Z', step: 1 / 16, unit: IN }], run: (m, p) => extrudeEdges(m, es, [p.x, p.y, p.z]) })
        return
      }
      const faces = s.faces
      const dir = (m: Mesh) => regionNormal(m, faceIdx(m, faces))
      runOp('Extrude', (m) => extrudeFaces(m, faces, vscale(dir(m), 1)), { params: { distance: 1 }, fields: [{ key: 'distance', label: 'Distance', step: 1 / 16, unit: IN }], run: (m, p) => extrudeFaces(m, faces, vscale(dir(m), p.distance)) })
    },
  },
  {
    id: 'inset', label: 'Inset', key: 'I', group: 'Faces', edit: true, hint: 'A smaller face inside each face, framed by a border',
    run: () => {
      const faces = md().sel.faces
      runOp('Inset', (m) => insetFaces(m, faces, 0.25), { params: { thickness: 0.25 }, fields: [{ key: 'thickness', label: 'Border width', step: 1 / 16, min: 0, unit: IN }], run: (m, p) => insetFaces(m, faces, p.thickness) })
    },
  },
  {
    id: 'subdivide', label: 'Subdivide', group: 'Faces', edit: true, hint: 'Split each face into smaller flat faces',
    run: () => {
      const faces = md().sel.faces
      runOp('Subdivide', (m) => subdivideFaces(m, faces))
    },
  },
  { id: 'triangulate', label: 'Split into triangles', key: 'Ctrl T', group: 'Faces', edit: true, hint: 'Triangles are always flat', run: () => runOp('Triangulate', (m, s) => triangulateFaces(m, s.faces)) },
  { id: 'dissolve-faces', label: 'Join faces', group: 'Faces', edit: true, hint: 'Make neighbouring selected faces one face', run: () => (md().sel.faces.length < 2 ? toast('Select two or more faces next to each other to join them.') : void runOp('Join faces', (m, s) => dissolveFaces(m, s.faces))) },
  { id: 'duplicate', label: 'Duplicate', key: 'Shift D', group: 'Faces', edit: true, run: () => runOp('Duplicate', (m, s) => {
    const r = duplicateFaces(m, s.faces)
    return { ...r, mesh: moveVerts(r.mesh, r.sel.verts, (p) => vadd(p, [1, 0, 0])) }
  }) },
  { id: 'flip', label: 'Flip faces', key: 'Alt N', group: 'Faces', edit: true, run: () => runOp('Flip faces', (m, s) => flipFaces(m, s.faces)) },
  { id: 'fill', label: 'Fill hole', key: 'F', group: 'Faces', edit: true, hint: 'Close a ring of open edges with a face', run: () => runOp('Fill', (m, s) => fillHole(m, s.verts)) },
  // edges
  {
    id: 'loopcut', label: 'Loop cut', key: 'Ctrl R', group: 'Edges', edit: true, hint: 'Cut a ring of four-sided faces in two',
    run: () => {
      const s = md().sel
      if (s.edges.length === 1) {
        const key = s.edges[0]
        runOp('Loop cut', (m) => loopCut(m, key, 1, 0.5), { params: { cuts: 1, slide: 0.5 }, fields: [{ key: 'cuts', label: 'Cuts', step: 1, min: 1, max: 20, unit: '' }, { key: 'slide', label: 'Slide', step: 0.05, min: 0.02, max: 0.98, unit: '' }], run: (m, p) => loopCut(m, key, p.cuts, p.slide) })
      } else md().set({ tool: 'loopcut' })
    },
  },
  { id: 'knife', label: 'Knife', key: 'K', group: 'Edges', edit: true, hint: 'Click points on face edges to cut', run: () => md().set({ tool: 'knife' }) },
  {
    id: 'bevel', label: 'Bevel edges', key: 'Ctrl B', group: 'Edges', edit: true, hint: 'Turn edges into narrow faces',
    run: () => {
      const es = md().sel.edges
      runOp('Bevel edges', (m) => bevelEdges(m, es, 0.25), { params: { width: 0.25 }, fields: [{ key: 'width', label: 'Width', step: 1 / 16, min: 0, unit: IN }], run: (m, p) => bevelEdges(m, es, p.width) })
    },
  },
  { id: 'bridge', label: 'Bridge rings', group: 'Edges', edit: true, hint: 'Join two open rings with a band of faces', run: () => runOp('Bridge', (m, s) => bridgeLoops(m, s.edges.length ? s.edges : edgesOfVerts(m, s.verts))) },
  { id: 'dissolve-edges', label: 'Dissolve edges', key: 'Ctrl X', group: 'Edges', edit: true, run: () => runOp('Dissolve edges', (m, s) => dissolveEdges(m, s.edges)) },
  { id: 'seam', label: 'Mark seam', key: 'Ctrl E', group: 'Edges', edit: true, hint: 'The pattern is always cut along a seam', run: () => runOp('Mark seams', (m, s) => ({ mesh: markSeams(m, s.edges, true), sel: s })) },
  { id: 'unseam', label: 'Clear seam', group: 'Edges', edit: true, run: () => runOp('Clear seams', (m, s) => ({ mesh: markSeams(m, s.edges, false), sel: s })) },
  // corners
  {
    id: 'bevel-verts', label: 'Bevel corners', key: 'Ctrl Shift B', group: 'Corners', edit: true, hint: 'Cut corners off',
    run: () => {
      const vs = md().sel.verts
      runOp('Bevel corners', (m) => bevelVerts(m, vs, 0.25), { params: { width: 0.25 }, fields: [{ key: 'width', label: 'Width', step: 1 / 16, min: 0, unit: IN }], run: (m, p) => bevelVerts(m, vs, p.width) })
    },
  },
  { id: 'merge', label: 'Merge at middle', key: 'M', group: 'Corners', edit: true, run: () => runOp('Merge', (m, s) => mergeVerts(m, s.verts)) },
  { id: 'merge-cursor', label: 'Merge at 3D cursor', group: 'Corners', edit: true, run: () => runOp('Merge', (m, s) => mergeVerts(m, s.verts, md().cursor3d)) },
  {
    id: 'merge-dist', label: 'Merge by distance', group: 'Corners', edit: true,
    run: () => {
      const vs = md().sel.verts.length ? md().sel.verts : undefined
      runOp('Merge by distance', (m) => mergeByDistance(m, 1 / 32, vs), { params: { distance: 1 / 32 }, fields: [{ key: 'distance', label: 'Distance', step: 1 / 64, min: 0, unit: IN }], run: (m, p) => mergeByDistance(m, p.distance, vs) })
    },
  },
  {
    id: 'connect', label: 'Connect corners', key: 'J', group: 'Corners', edit: true, hint: 'Cut a face between two of its corners',
    run: () => runOp('Connect corners', (m, s) => {
      if (s.verts.length !== 2) return { mesh: m, sel: s, note: 'Select two corners of the same face.' }
      const f = m.faces.find((x) => s.verts.every((v) => x.loop.includes(v)))
      return f ? splitFace(m, f.id, s.verts[0], s.verts[1]) : { mesh: m, sel: s, note: 'Those corners aren’t on the same face.' }
    }),
  },
  { id: 'dissolve-verts', label: 'Dissolve corners', group: 'Corners', edit: true, run: () => runOp('Dissolve corners', (m, s) => dissolveVerts(m, s.verts)) },
  { id: 'delete', label: 'Delete', key: 'X', group: 'Mesh', edit: true, run: () => runOp('Delete', (m, s) => deleteSel(m, md().selectMode, s)) },
  // whole mesh
  { id: 'recalc', label: 'Recalculate normals', key: 'Shift N', group: 'Mesh', edit: false, hint: 'Make every face point out', run: () => runOp('Recalculate normals', (m) => recalcNormals(m)) },
  {
    id: 'mirror', label: 'Mirror (left–right)', group: 'Mesh', edit: false, hint: 'Copy the model across its middle and join the halves',
    run: () => runOp('Mirror', (m) => mirrorMesh(m, 0, meshBounds(m).min[0]), { params: { axis: 0 }, fields: [{ key: 'axis', label: 'Axis (0 X, 1 Y, 2 Z)', step: 1, min: 0, max: 2, unit: '' }], run: (m, p) => {
      const ax = Math.max(0, Math.min(2, Math.round(p.axis))) as 0 | 1 | 2
      return mirrorMesh(m, ax, meshBounds(m).min[ax])
    } }),
  },
  {
    id: 'array-radial', label: 'Repeat round', group: 'Mesh', edit: false, hint: 'Copies round the upright axis (through the 3D cursor)',
    run: () => runOp('Repeat round', (m) => arrayRadial(m, 6, md().cursor3d), { params: { count: 6 }, fields: [{ key: 'count', label: 'Copies', step: 1, min: 2, max: 48, unit: '' }], run: (m, p) => arrayRadial(m, p.count, md().cursor3d) }),
  },
  {
    id: 'array-line', label: 'Repeat in a row', group: 'Mesh', edit: false,
    run: () => runOp('Repeat in a row', (m) => arrayLinear(m, 3, [meshBounds(m).max[0] - meshBounds(m).min[0], 0, 0]), { params: { count: 3, gap: 0 }, fields: [{ key: 'count', label: 'Copies', step: 1, min: 2, max: 30, unit: '' }, { key: 'gap', label: 'Gap', step: 1 / 16, unit: IN }], run: (m, p) => arrayLinear(m, p.count, [meshBounds(m).max[0] - meshBounds(m).min[0] + p.gap, 0, 0]) }),
  },
  // showing and hiding
  { id: 'hide', label: 'Hide selected', key: 'H', group: 'Show', edit: true, hint: 'Get faces out of the way to reach what is behind them', run: () => hideFaces(true) },
  { id: 'hide-others', label: 'Hide everything else', key: 'Shift H', group: 'Show', edit: true, run: () => hideFaces(false) },
  { id: 'reveal', label: 'Show hidden', key: 'Alt H', group: 'Show', edit: true, run: () => revealAll() },
  // live modifiers: edit one part, the copies follow
  { id: 'live-mirror', label: 'Live mirror', group: 'Live', edit: false, hint: 'Edit one half (x > 0); the other half follows', run: () => addLive('mirror') },
  { id: 'live-radial', label: 'Live repeat round', group: 'Live', edit: false, hint: 'Edit one slice; the copies round the middle follow', run: () => addLive('radial') },
  { id: 'live-linear', label: 'Live repeat in a row', group: 'Live', edit: false, run: () => addLive('linear') },
  { id: 'keep-half', label: 'Keep the right half', group: 'Live', edit: false, hint: 'Delete faces left of the middle, ready for a live mirror', run: () => runOp('Keep right half', (m) => keepWhere(m, (c) => c[0] > -1e-4)) },
  { id: 'keep-slice', label: 'Keep one slice', group: 'Live', edit: false, hint: 'Keep one wedge of a round shape, ready for a live repeat', run: () => keepSlice() },
  { id: 'apply-live', label: 'Apply live changes', group: 'Live', edit: false, hint: 'Make the copies real, to edit them one by one', run: () => (applyModifiers() ? toast('The copies are now part of the model.') : toast('No live changes to apply.')) },
  // glass
  { id: 'planarize', label: 'Make every face flat', group: 'Glass', edit: false, hint: 'Nudge corners until every face is flat glass', run: () => runOp('Make faces flat', (m) => planarize(m)) },
  { id: 'flatten', label: 'Flatten selected faces', group: 'Glass', edit: true, run: () => runOp('Flatten faces', (m, s) => flattenFaces(m, s.faces.length ? s.faces : m.faces.map((f) => f.id), 60)) },
  { id: 'tri-bent', label: 'Split bent faces into triangles', group: 'Glass', edit: false, run: () => runOp('Split bent faces', (m) => ({ mesh: triangulateBent(m), sel: noSel() })) },
  // selecting
  { id: 'select-all', label: 'Select all', key: 'A', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) md().set({ sel: selFrom(m, md().selectMode, { verts: m.verts.map((_, i) => i), edges: [...edges(m).keys()], faces: m.faces.map((f) => f.id) }) })
  } },
  { id: 'select-none', label: 'Select none', key: 'Alt A', group: 'Select', edit: true, run: () => md().set({ sel: noSel() }) },
  { id: 'select-open', label: 'Select open edges', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (!m) return
    const open = [...edges(m).entries()].filter(([, e]) => e.faces.length === 1).map(([k]) => k)
    if (!open.length) return toast('There are no open edges.')
    md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: open }) })
  } },
  { id: 'select-seams', label: 'Select seams', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (!m) return
    const ks = (m.seams ?? []).filter((k) => edges(m).has(k))
    md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: ks, verts: [...new Set(ks.flatMap(edgeEnds))] }) })
  } },
]

// commands for the menus: moving (they follow the pointer), the 3D cursor, and more ways to select
OPERATORS.push(
  { id: 'move', label: 'Move', key: 'G', group: 'Transform', edit: false, run: () => viewKey('KeyG') },
  { id: 'rotate', label: 'Rotate', key: 'R', group: 'Transform', edit: false, run: () => viewKey('KeyR') },
  { id: 'scale', label: 'Scale', key: 'S', group: 'Transform', edit: false, run: () => viewKey('KeyS') },
  {
    id: 'cursor-to-selected', label: 'Cursor to selection', group: 'Snap', edit: false, hint: 'Put the 3D cursor at the middle of the selection',
    run: () => {
      const m = currentMesh()
      if (!m) return
      const vs = selectedVerts(m)
      md().set({ cursor3d: vs.length ? vmean(vs.map((v) => m.verts[v])) : meshBounds(m).centre })
    },
  },
  { id: 'cursor-origin', label: 'Cursor to the middle of the floor', group: 'Snap', edit: false, run: () => md().set({ cursor3d: [0, 0, 0] }) },
  {
    id: 'sel-to-cursor', label: 'Selection to cursor', group: 'Snap', edit: false, hint: 'Move the selection so its middle is at the 3D cursor',
    run: () => runOp('Selection to cursor', (m, s) => {
      const vs = selectedVerts(m)
      if (!vs.length) return { mesh: m, sel: s, note: 'Select something first.' }
      const d = vsub(md().cursor3d, vmean(vs.map((v) => m.verts[v])))
      return { mesh: moveVerts(m, vs, (p) => vadd(p, d)), sel: s }
    }),
  },
  {
    id: 'sel-to-floor', label: 'Stand on the floor', group: 'Snap', edit: false, hint: 'Move the whole object so its lowest point is on the floor',
    run: () => runOp('Stand on the floor', (m, s) => {
      const y = meshBounds(m).min[1]
      return { mesh: moveVerts(m, m.verts.map((_, i) => i), (p) => [p[0], p[1] - y, p[2]] as V3), sel: s }
    }),
  },
  { id: 'select-invert', label: 'Invert selection', key: 'Ctrl I', group: 'Select', edit: true, run: () => viewKey('KeyI', { ctrlKey: true }) },
  { id: 'select-more', label: 'Select more', key: 'Ctrl +', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, growVerts(m, selectedVerts(m), true))
  } },
  { id: 'select-less', label: 'Select less', key: 'Ctrl −', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, growVerts(m, selectedVerts(m), false))
  } },
  { id: 'select-linked', label: 'Select linked', key: 'Ctrl L', group: 'Select', edit: true, hint: 'Everything joined to the selection', run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, selectLinked(m, selectedVerts(m)))
  } },
  { id: 'select-similar', label: 'Select similar faces', key: 'Shift G', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (!m) return
    if (!md().sel.faces.length) return toast('Select a face first.')
    md().set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: similarFaces(m, md().sel.faces) }) })
  } },
  { id: 'select-loop', label: 'Select edge loops', group: 'Select', edit: true, hint: 'Run each selected edge on round its loop (or Alt-click an edge)', run: () => {
    const m = currentMesh()
    if (!m) return
    const ks = md().sel.edges
    if (!ks.length) return toast('Select an edge first, or Alt-click one.')
    const all = [...new Set(ks.flatMap((k) => edgeLoop(m, k)))]
    md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: all }) })
  } },
  { id: 'select-ring', label: 'Select edge rings', group: 'Select', edit: true, hint: 'The edges across a band of four-sided faces (or Ctrl+Alt-click)', run: () => {
    const m = currentMesh()
    if (!m) return
    const ks = md().sel.edges
    if (!ks.length) return toast('Select an edge first, or Ctrl+Alt-click one.')
    const all = [...new Set(ks.flatMap((k) => edgeRing(m, k).ring.map(([a, b]) => edgeKey(a, b))))]
    md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: all }) })
  } },
  { id: 'select-bent', label: 'Select bent faces', group: 'Select', edit: true, hint: 'Faces that aren’t flat enough to be one piece of glass', run: () => {
    const m = currentMesh()
    if (!m) return
    const ids = m.faces.filter((f) => flatness(faceVerts(m, f)) > DEFAULT_CHECK.flatTol).map((f) => f.id)
    if (!ids.length) return toast('Every face is flat.')
    md().set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: ids }) })
  } },
  { id: 'select-big', label: 'Select faces too big for a 6×4" sheet', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (!m) return
    const ids = m.faces.filter((f) => {
      const [L, S] = faceBox(faceVerts(m, f))
      return L > 6 + 1e-6 || S > 4 + 1e-6
    }).map((f) => f.id)
    if (!ids.length) return toast('Every face fits a 6×4" sheet.')
    md().set({ selectMode: 'face', sel: selFrom(m, 'face', { faces: ids }) })
  } },
)

export const opById = (id: string) => OPERATORS.find((o) => o.id === id)!

function addLive(kind: Modifier['kind']) {
  const mods = currentModifiers()
  if (mods.some((x) => x.kind === kind)) return toast(`${MODIFIER_NAMES[kind]} is already on: change it under Live changes.`)
  let mod = newModifier(kind, mods)
  if (kind === 'radial') {
    const n = sliceCount()
    if (n) mod = { ...mod, count: n } as Modifier
  }
  commitModifiers([...mods, mod], `Live ${MODIFIER_NAMES[kind].toLowerCase()}`)
  md().set({ panelOpen: true })
}

/** Keep the faces whose middle passes the test. */
function keepWhere(m: Mesh, keep: (c: V3) => boolean) {
  const faces = m.faces.filter((f) => keep(vmean(f.loop.map((v) => m.verts[v]))))
  if (!faces.length || faces.length === m.faces.length) return { mesh: m, sel: noSel(), note: 'Nothing to take away here.' }
  return { mesh: weld({ ...m, faces }, 1e-6), sel: noSel() }
}

/** How many equal wedges a round shape seems to be made of: the faces round its middle. */
function sliceCount(): number | null {
  const m = currentMesh()
  if (!m) return null
  const live = currentModifiers().find((x) => x.kind === 'radial')
  if (live && live.kind === 'radial') return live.count
  const angles = new Set(m.faces.map((f) => {
    const c = vmean(f.loop.map((v) => m.verts[v]))
    return Math.hypot(c[0], c[2]) < 1e-3 ? null : Math.round((Math.atan2(c[2], c[0]) * 180) / Math.PI)
  }).filter((a) => a !== null))
  return angles.size >= 3 && angles.size <= 64 ? angles.size : null
}

function keepSlice() {
  const n = sliceCount()
  if (!n) return toast('This shape doesn’t look round: it needs faces spaced evenly round the middle.')
  const half = Math.PI / n
  runOp('Keep one slice', (m) => keepWhere(m, (c) => {
    if (Math.hypot(c[0], c[2]) < 1e-3) return false
    const a = Math.atan2(c[2], c[0])
    return a >= -half - 1e-6 && a < half - 1e-6
  }))
  toast(`Kept 1 of ${n} slices. Add Live repeat round (${n} copies) to build the rest.`)
}
