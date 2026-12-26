/**
 * Every modelling command in one list, for the panel's buttons, the menus and
 * the F3 search. Commands run on the current selection with sensible amounts;
 * their numbers can then be changed under "Adjust last operation".
 */
import { edgeEnds, edges, meshBounds } from '../../mesh/mesh'
import {
  arrayRadial, bevelEdges, bevelVerts, bridgeLoops, deleteSel, dissolveEdges, dissolveFaces, dissolveVerts, duplicateFaces, edgesOfVerts, extrudeEdges, extrudeFaces, fillHole, flattenFaces,
  flipFaces, insetFaces, loopCut, markSeams, mergeByDistance, mergeVerts, mirrorMesh, noSel, planarize, recalcNormals, regionNormal, selFrom, splitFace, subdivideFaces, triangulateFaces, arrayLinear, moveVerts,
} from '../../mesh/ops'
import { triangulateBent } from '../../mesh/shapes'
import { vadd, vscale } from '../../mesh/v3'
import type { Mesh } from '../../model/types'
import { currentMesh, runOp, useModel } from '../../store/model'

export type OpGroup = 'Mesh' | 'Faces' | 'Edges' | 'Corners' | 'Glass' | 'Select' | 'Shape'
export type Operator = { id: string; label: string; key?: string; group: OpGroup; edit: boolean; hint?: string; run: () => void }

const md = () => useModel.getState()
const toast = (msg: string) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))
const faceIdx = (m: Mesh, ids: string[]) => m.faces.map((f, i) => (ids.includes(f.id) ? i : -1)).filter((i) => i >= 0)
const IN = 'in' as const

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
  { id: 'dissolve-faces', label: 'Join faces', group: 'Faces', edit: true, hint: 'Make neighbouring selected faces one face', run: () => runOp('Join faces', (m, s) => dissolveFaces(m, s.faces)) },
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

export const opById = (id: string) => OPERATORS.find((o) => o.id === id)!
