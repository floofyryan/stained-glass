/**
 * Every modelling command in one list, for the panel's buttons, the menus and
 * the F3 search. Keys come from keymap.ts.
 */
import { DEFAULT_CHECK, edgeEnds, edgeKey, edges, faceBox, faceVerts, flatness, meshBounds, weld } from '../../mesh/mesh'
import {
  bevelVerts, bridgeLoops, deleteSel, dissolveEdges, dissolveFaces, dissolveVerts, duplicateFaces, edgesOfVerts, extrudeEdges, extrudeFaces, fillHole, flattenFaces,
  flipFaces, loopCut, markSeams, mergeByDistance, mergeVerts, noSel, planarize, recalcNormals, regionNormal, selFrom, splitFace, subdivideFaces, triangulateFaces, moveVerts,
  edgeLoop, edgeRing, growVerts, selectLinked, similarFaces, type Sel,
} from '../../mesh/ops'
import { triangulateBent } from '../../mesh/shapes'
import { vadd, vmean, vscale, vsub } from '../../mesh/v3'
import type { Mesh, V3 } from '../../model/types'
import { applyModifiers, commitModifiers, currentMesh, currentModifiers, runOp, useModel } from '../../store/model'
import { MODIFIER_NAMES, newModifier } from '../../mesh/modifiers'
import { hideFaces, revealAll } from './editTool'
import type { Modifier } from '../../model/types'
import { combineParts, command, glassCut, loft, noGlass, opening, repeat, revolve, toLead, mirrorDrawing, offsetDrawing } from './formOps'
import { keyText } from './keymap'

let drawGuidesNow = () => {}
/** The tool in the view tells this file how to start a guide (it can't be imported here: it imports this). */
export const setGuides = (fn: () => void) => void (drawGuidesNow = fn)

import { HARDWARE, KINDS } from '../../hardware/hardware'
export type OpGroup = 'Draw' | 'Hardware' | 'Form' | 'Cut and join' | 'Repeat' | 'Mesh' | 'Faces' | 'Edges' | 'Corners' | 'Glass' | 'Select' | 'Shape' | 'Snap' | 'Transform' | 'Show' | 'Live'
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

/** Corners the selection covers (every corner, with nothing selected). */
function selectedVerts(m: Mesh): number[] {
  const st = md()
  const s = st.sel
  if (!s.verts.length) return m.verts.map((_, i) => i)
  if (st.selectMode === 'face') return [...new Set(m.faces.filter((f) => s.faces.includes(f.id)).flatMap((f) => f.loop))]
  if (st.selectMode === 'edge') return [...new Set(s.edges.flatMap(edgeEnds))]
  return s.verts
}
const setSelection = (m: Mesh, partial: Partial<Sel>) => md().set({ sel: selFrom(m, md().selectMode, partial) })
/** Select by corners, whatever the select mode. */
const selectVerts = (m: Mesh, vs: number[]) => setSelection(m, { verts: vs, edges: edgesOfVerts(m, vs), faces: m.faces.filter((f) => f.loop.every((v) => vs.includes(v))).map((f) => f.id) })

const cmd = (id: string, label: string, group: OpGroup, hint?: string): Operator => ({ id, label, group, edit: false, hint, run: () => command(id) })

/** Drawing, forming, cutting and joining: the main tools. */
const FORM: Operator[] = [
  cmd('sketch', 'Draw on it', 'Draw', 'Turns to face it, and everything you draw stays on it until you finish'),
  cmd('line', 'Line', 'Draw', 'Click points on a face or the floor'),
  cmd('curve', 'Smooth curve', 'Draw', 'Click points for it to pass through; Enter to finish'),
  cmd('arc', 'Arc', 'Draw', 'Click its two ends, then how high it goes'),
  cmd('slot', 'Slot', 'Draw', 'Click the middle of each round end, then how wide'),
  cmd('trim', 'Trim', 'Draw', 'Click a part of a drawn line to take it away, as far as the next line'),
  { id: 'sk-offset', label: 'Offset the drawing', group: 'Draw', edit: false, hint: 'The same outline again, a set distance inside or outside', run: offsetDrawing },
  { id: 'sk-mirror', label: 'Mirror left–right', group: 'Draw', edit: false, hint: 'Across the middle of the face', run: () => mirrorDrawing('x') },
  { id: 'sk-mirror-up', label: 'Mirror up–down', group: 'Draw', edit: false, hint: 'Across the middle of the face', run: () => mirrorDrawing('y') },
  cmd('rect', 'Rectangle', 'Draw', 'Click two corners, or type 6 Tab 4'),
  cmd('circle', 'Circle or polygon', 'Draw', 'Click the middle, then how wide; ↑ ↓ change the number of sides'),
  { id: 'guide', label: 'Guide line', group: 'Draw', edit: false, hint: 'A line only for lining things up', run: () => drawGuidesNow() },
  ...KINDS.map((k) => cmd(`hw-${k}`, HARDWARE[k].name, 'Hardware', HARDWARE[k].hint)),
  cmd('door-swing', 'Open or close the lid or door', 'Hardware', 'Swing it, to see it open'),
  cmd('pull', 'Push/Pull', 'Form', 'Pull a face, a drawn area or an edge out, or push it in'),
  cmd('move', 'Move', 'Form', 'Moves what’s selected; X, Y, Z lock a direction'),
  cmd('rotate', 'Turn', 'Form'),
  cmd('scale', 'Scale', 'Form'),
  { id: 'loft', label: 'Loft between two areas', group: 'Form', edit: false, hint: 'Flat sides from one drawn area to another above it', run: loft },
  { id: 'revolve', label: 'Turn an area into a round shape', group: 'Form', edit: false, hint: 'Flat sides all the way round, from half an outline', run: revolve },
  cmd('slice', 'Slice', 'Cut and join', 'Click two points: cut the glass there, or the shape in two'),
  cmd('border', 'Offset border', 'Cut and join', 'A smaller face inside each face, framed by a border'),
  cmd('bevel', 'Bevel edges', 'Cut and join', 'Cut a corner off, or fill an inside one'),
  { id: 'glass-cut', label: 'Cut the glass along it', group: 'Cut and join', edit: false, hint: 'The drawing divides the face into separate pieces', run: glassCut },
  { id: 'opening', label: 'Make an opening', group: 'Cut and join', edit: false, hint: 'No glass inside the drawn area', run: opening },
  { id: 'to-lead', label: 'Make it a lead line', group: 'Cut and join', edit: false, hint: 'Part of the design, not the shape', run: toLead },
  { id: 'no-glass', label: 'No glass here', group: 'Cut and join', edit: false, hint: 'Leave the selected faces open, as the top of a lampshade', run: () => noGlass(true) },
  { id: 'glass-back', label: 'Put glass back', group: 'Cut and join', edit: false, run: () => noGlass(false) },
  { id: 'join', label: 'Join parts', group: 'Cut and join', edit: false, hint: 'Make two parts one', run: () => combineParts('join') },
  { id: 'cut-away', label: 'Cut one part from the other', group: 'Cut and join', edit: false, run: () => combineParts('cut') },
  { id: 'overlap', label: 'Keep only the overlap', group: 'Cut and join', edit: false, run: () => combineParts('intersect') },
  { id: 'mirror', label: 'Mirror', group: 'Repeat', edit: false, hint: 'Of the last thing made here, the part picked, or the whole model', run: () => repeat('mirror') },
  { id: 'array-radial', label: 'Repeat round', group: 'Repeat', edit: false, hint: 'The same again on every side', run: () => repeat('round') },
  { id: 'array-line', label: 'Repeat in a row', group: 'Repeat', edit: false, hint: 'Copies along the face, or of the part picked beside it', run: () => repeat('row') },
  cmd('measure', 'Measure', 'Show', 'Between corners, edges or faces, and the angle between faces'),
]

export const OPERATORS: Operator[] = [
  ...FORM,
  // faces
  {
    id: 'extrude', label: 'Extrude freely', group: 'Faces', edit: true, hint: 'New sides from the selected faces or open edges, without joining or cutting',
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
    id: 'subdivide', label: 'Subdivide', group: 'Faces', edit: true, hint: 'Split each face into smaller flat faces',
    run: () => {
      const faces = md().sel.faces
      runOp('Subdivide', (m) => subdivideFaces(m, faces))
    },
  },
  { id: 'triangulate', label: 'Split into triangles', group: 'Faces', edit: true, hint: 'Triangles are always flat', run: () => runOp('Triangulate', (m, s) => triangulateFaces(m, s.faces)) },
  { id: 'dissolve-faces', label: 'Join faces', group: 'Faces', edit: true, hint: 'Make neighbouring selected faces one face', run: () => (md().sel.faces.length < 2 ? toast('Pick two or more faces next to each other to join them.') : void runOp('Join faces', (m, s) => dissolveFaces(m, s.faces))) },
  { id: 'duplicate', label: 'Duplicate', group: 'Faces', edit: true, run: () => runOp('Duplicate', (m, s) => {
    const r = duplicateFaces(m, s.faces)
    return { ...r, mesh: moveVerts(r.mesh, r.sel.verts, (p) => vadd(p, [1, 0, 0])) }
  }) },
  { id: 'flip', label: 'Flip faces', group: 'Faces', edit: true, run: () => runOp('Flip faces', (m, s) => flipFaces(m, s.faces)) },
  { id: 'fill', label: 'Fill hole', group: 'Faces', edit: true, hint: 'Close a ring of open edges with a face', run: () => runOp('Fill', (m, s) => fillHole(m, s.verts)) },
  // edges
  cmd('knife', 'Knife', 'Edges', 'Click points on face edges to cut'),
  {
    id: 'loopcut', label: 'Loop cut', group: 'Edges', edit: true, hint: 'Cut a ring of four-sided faces in two',
    run: () => {
      const s = md().sel
      if (s.edges.length === 1) {
        const key = s.edges[0]
        runOp('Loop cut', (m) => loopCut(m, key, 1, 0.5), { params: { cuts: 1, slide: 0.5 }, fields: [{ key: 'cuts', label: 'Cuts', step: 1, min: 1, max: 20, unit: '' }, { key: 'slide', label: 'Slide', step: 0.05, min: 0.02, max: 0.98, unit: '' }], run: (m, p) => loopCut(m, key, p.cuts, p.slide) })
      } else md().set({ tool: 'loopcut' })
    },
  },
  { id: 'bridge', label: 'Bridge rings', group: 'Edges', edit: true, hint: 'Join two open rings with a band of faces', run: () => runOp('Bridge', (m, s) => bridgeLoops(m, s.edges.length ? s.edges : edgesOfVerts(m, s.verts))) },
  { id: 'dissolve-edges', label: 'Dissolve edges', group: 'Edges', edit: true, run: () => runOp('Dissolve edges', (m, s) => dissolveEdges(m, s.edges)) },
  { id: 'seam', label: 'Mark seam', group: 'Edges', edit: true, hint: 'The pattern is always cut along a seam', run: () => runOp('Mark seams', (m, s) => ({ mesh: markSeams(m, s.edges, true), sel: s })) },
  { id: 'unseam', label: 'Clear seam', group: 'Edges', edit: true, run: () => runOp('Clear seams', (m, s) => ({ mesh: markSeams(m, s.edges, false), sel: s })) },
  // corners
  {
    id: 'bevel-verts', label: 'Bevel corners', group: 'Corners', edit: true, hint: 'Cut corners off',
    run: () => {
      const vs = md().sel.verts
      runOp('Bevel corners', (m) => bevelVerts(m, vs, 0.25), { params: { width: 0.25 }, fields: [{ key: 'width', label: 'Width', step: 1 / 16, min: 0, unit: IN }], run: (m, p) => bevelVerts(m, vs, p.width) })
    },
  },
  { id: 'merge', label: 'Merge at middle', group: 'Corners', edit: true, run: () => runOp('Merge', (m, s) => mergeVerts(m, s.verts)) },
  { id: 'merge-cursor', label: 'Merge at 3D cursor', group: 'Corners', edit: true, run: () => runOp('Merge', (m, s) => mergeVerts(m, s.verts, md().cursor3d)) },
  {
    id: 'merge-dist', label: 'Merge by distance', group: 'Corners', edit: true,
    run: () => {
      const vs = md().sel.verts.length ? md().sel.verts : undefined
      runOp('Merge by distance', (m) => mergeByDistance(m, 1 / 32, vs), { params: { distance: 1 / 32 }, fields: [{ key: 'distance', label: 'Distance', step: 1 / 64, min: 0, unit: IN }], run: (m, p) => mergeByDistance(m, p.distance, vs) })
    },
  },
  {
    id: 'connect', label: 'Connect corners', group: 'Corners', edit: true, hint: 'Cut a face between two of its corners',
    run: () => runOp('Connect corners', (m, s) => {
      if (s.verts.length !== 2) return { mesh: m, sel: s, note: 'Select two corners of the same face.' }
      const f = m.faces.find((x) => s.verts.every((v) => x.loop.includes(v)))
      return f ? splitFace(m, f.id, s.verts[0], s.verts[1]) : { mesh: m, sel: s, note: 'Those corners aren’t on the same face.' }
    }),
  },
  { id: 'dissolve-verts', label: 'Dissolve corners', group: 'Corners', edit: true, run: () => runOp('Dissolve corners', (m, s) => dissolveVerts(m, s.verts)) },
  { id: 'delete', label: 'Delete faces, edges or corners', group: 'Mesh', edit: true, run: () => runOp('Delete', (m, s) => deleteSel(m, md().selectMode, s)) },
  // whole mesh
  { id: 'recalc', label: 'Recalculate normals', group: 'Mesh', edit: false, hint: 'Make every face point out', run: () => runOp('Recalculate normals', (m) => recalcNormals(m)) },
  // showing and hiding
  { id: 'hide', label: 'Hide selected', group: 'Show', edit: true, hint: 'Get faces out of the way to reach what is behind them', run: () => hideFaces(true) },
  { id: 'hide-others', label: 'Hide everything else', group: 'Show', edit: true, run: () => hideFaces(false) },
  { id: 'reveal', label: 'Show hidden', group: 'Show', edit: true, run: () => revealAll() },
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
  { id: 'select-all', label: 'Select all', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) md().set({ sel: selFrom(m, md().selectMode, { verts: m.verts.map((_, i) => i), edges: [...edges(m).keys()], faces: m.faces.map((f) => f.id) }) })
  } },
  { id: 'select-none', label: 'Select none', group: 'Select', edit: true, run: () => md().set({ sel: noSel() }) },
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
  { id: 'select-invert', label: 'Invert selection', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (!m) return
    const { selectMode, sel: s } = md()
    md().set({ sel: selFrom(m, selectMode, { verts: m.verts.map((_, i) => i).filter((v) => !s.verts.includes(v)), edges: [...edges(m).keys()].filter((k) => !s.edges.includes(k)), faces: m.faces.map((f) => f.id).filter((f) => !s.faces.includes(f)) }) })
  } },
  { id: 'select-more', label: 'Select more', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, growVerts(m, selectedVerts(m), true))
  } },
  { id: 'select-less', label: 'Select less', group: 'Select', edit: true, run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, growVerts(m, selectedVerts(m), false))
  } },
  { id: 'select-linked', label: 'Select linked', group: 'Select', edit: true, hint: 'Everything joined to the selection', run: () => {
    const m = currentMesh()
    if (m) selectVerts(m, selectLinked(m, selectedVerts(m)))
  } },
  { id: 'select-similar', label: 'Select similar faces', group: 'Select', edit: true, run: () => {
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

for (const o of OPERATORS) o.key = keyText(o.id)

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
