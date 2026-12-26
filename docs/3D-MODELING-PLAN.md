# Plan: Glass Studio as a 3D surface modeler

> **Status:** all nine phases are built (see the README's *Model step*). Decisions taken:
> three.js is used for the viewport; faces default to flat four-sided pieces, with
> triangles only where a face can't be flat; Model is step 1 of every 3D project.
> Simplified: mirror and arrays are one-off operations rather than a modifier stack,
> and sweep along a path is not done.

The goal is a 3D editor that feels like Blender: select, grab, extrude, cut and shape the object directly in 3D, then design the glass on its faces. It must also respect what glass needs, and that changes the design in several places.

## 0. The rule that shapes everything: glass is flat

Blender models smooth surfaces. A stained glass object is made of **flat pieces soldered at angles**. So in this modeler:

- **Every face must be planar.** A curved surface is always shown and built as flat facets. Smooth shapes (a dome, a bell, a wave) are allowed only as *guides*: a "Facet" step turns them into flat panels.
- **Every face has to come off a sheet.** A face bigger than the user's sheets (mostly 4×6 in) has to be split, or flagged.
- **Every edge is a solder seam with an angle.** Very sharp dihedral angles, slivers and tiny faces are warnings, as in the Check step today.
- **The flat pattern (the "net") is derived, not drawn.** Today the net is the main object and the 3D shape comes from parameters. In the new model the 3D mesh is the main object, and the net is unfolded from it.

Each phase below keeps these rules true after every edit.

---

## 1. Where we are now

| Part | Today | Limit |
|---|---|---|
| Object data | `Object3D = { params, faces[] }`; each face has `net` (2D) and `xyz` (3D) corners. Built from `ObjectParams` (box, lantern, lampshade, pyramid, terrarium, custom footprint plus tiers). | You can only change sizes. You can't move a vertex, cut a face or add one. |
| Design | Lead lines and glass live in **net coordinates** (`project.lines`, `assignments[].seed`). | Lines are tied to where a face sits in the net. If the net changes, lines have to be remapped (`faceRemap`, `carryFaceDesign`). |
| 3D view | `Viewer3D`: a hand-written 2D canvas drawn back to front, with orbit, pan, zoom, views, gizmo, picking, fold animation and seam letters. | No depth buffer, so crossing faces draw wrongly. Picking is polygon-in-screen only, it gets slow with many faces, and you can't edit. |
| Assembly | `assembly.ts`: joints, angles, seam letters, fold hinges, fold-up poses. | Works on any face set, so it carries over as it is. |
| Timeline | Steps with diffs; feature steps re-run (`features.ts`). | No mesh operations yet. |
| Started this turn | `geometry/camera3d.ts`: unproject a screen point onto a face (exact for perspective and orthographic), face-on view, split a line by face, clip to a face. | Not wired into the UI yet. It is the base for Phase 1. |

---

## 2. Target architecture

### 2.1 Data model

```ts
// new: the object is a polygon mesh
type Mesh = {
  verts: V3[]                      // inches, y up
  faces: MeshFace[]
  seams: Set<EdgeKey>              // edges the user marked to cut in the net (as Blender's "Mark Seam")
  rims?: Set<EdgeKey>              // open edges that get came / a rim
}
type MeshFace = {
  id: string                       // stable across edits (keeps designs attached)
  loop: number[]                   // vertex indices, counter-clockwise from outside
  name?: string
}
type EdgeKey = `${number}-${number}` // smaller index first

// new: a face's design lives on the face, not in the net
type FaceDesign = {
  faceId: string
  frame: { origin: V3; u: V3; v: V3 }   // face plane coordinates, inches
  lines: LeadLine[]                     // in (u, v)
  assignments: PieceAssignment[]        // seeds in (u, v)
}

type PanelShape = { ..., kind: 'custom', object?: Object3D, mesh?: Mesh }   // mesh replaces object over time
type Project = { ..., designs?: FaceDesign[], modelVersion?: 2 }
```

Why:
- **Stable face ids** let a face keep its design when vertices move, or when a face is cut. A cut splits the face's lines into the two new faces by clipping.
- **Face-local coordinates** mean the net can be re-unfolded at any time without breaking the design.
- **The existing 2D pipeline stays.** Unfold the mesh into an `Object3D` (net plus xyz per face), carry each `FaceDesign` into net coordinates, and hand that to `panelOf`, `detectPieces`, checks, seams, layout and print **unchanged**. Only the source of truth moves.

Migration:
1. `meshFromObject(o)` merges shared corners into vertices.
2. `designsFromNet(project)` maps each line into its face's frame with the inverse of `faceTo3D`, splitting lines that cross folds (`splitByFace` already exists).
3. Old projects load as `modelVersion: 1` and convert on first edit in the modeler. The conversion is a timeline step, so it can be undone.

Parametric objects (box, lampshade, …) become **generators**: a timeline feature step that outputs a mesh. Editing a lampshade's sizes re-runs the generator, and later mesh edits replay on top, the way Fusion 360 does it.

### 2.2 Rendering: move to WebGL

Swap the canvas painter for **three.js** (about 150 kB gzipped), behind a small `Renderer` interface:
- a real depth buffer, so faces that cross and inward corners draw correctly;
- picking by GPU id buffer (one colour per face, edge or vertex), so it stays fast at thousands of elements;
- translucent glass with proper sorting, coloured lead edges, vertex dots and edge highlights;
- the current canvas renderer stays as a fallback when WebGL is missing, and for the thumbnail in Print.

`camera3d.ts` stays the single camera maths for both renderers, so views and keys keep working the same.

### 2.3 Editor state

```ts
type ModelerState = {
  mode: 'object' | 'edit' | 'design'          // Tab toggles object/edit; design = draw glass on faces
  select: 'vert' | 'edge' | 'face'
  selection: { verts: Set<number>; edges: Set<EdgeKey>; faces: Set<string> }
  active: { kind: 'vert' | 'edge' | 'face'; id: string | number } | null
  modal: ModalOp | null                       // a G/R/S/E in progress: its type, constraint, typed number, preview mesh
  snapping: { on: boolean; to: 'increment' | 'vertex' | 'edge' | 'face' | 'grid'; step: number }
  pivot: 'median' | 'active' | 'cursor' | 'individual'
  cursor3d: V3
  xMirror: boolean
}
```

A modal operation works on a **preview mesh**. Only its confirm (click or Enter) becomes a timeline step. Esc or right-click cancels, as in Blender.

### 2.4 Mesh library (`src/mesh/`)

Plain TypeScript, with no UI, and each part tested:
- `halfedge.ts`: build a half-edge structure from `Mesh`; neighbours, edge loops and rings, boundary loops, manifold checks.
- `ops/*.ts`: one pure function per operator, `(mesh, selection, params) → { mesh, selection, faceMap }`. `faceMap` says which old face each new face came from, so designs follow.
- `planar.ts`: best-fit plane, distance off plane, flatten, and planarize (see Phase 5).
- `unfold.ts`: mesh to `Object3D` nets (see Phase 6).
- `validate.ts`: Euler check, non-manifold edges, self-intersection, too small or too large faces, slivers, sharp angles, non-planar faces.

---

## 3. Phases

Each phase ends with something the user can use. Sizes are rough (S about a day, M 2 to 4 days, L about a week of focused work).

### Phase 1: Design on the 3D surface (S/M), started

The quickest win: work on the object without leaving the 3D view.
- Tool row in the 3D view: **Orbit (Q) · Draw lead (D) · Erase (X) · Paint glass (P)**.
- Draw: click or drag on a face. The line snaps to ends, lines and face edges (radius in screen pixels, converted to inches on that face with `unproject`). Lines that run over a fold bend with the fold; past a seam they stop at the face edge. Shift snaps to 15°.
- Erase: hover a lead line to light it red, then click.
- Paint: a swatch row from the glass library; click a piece on the object to give it that glass.
- Face-on view: **. (numpad period)** or a button looks straight at the picked face and frames it (`faceOnView`).
- Symmetry "same on every matching face" works as it already does, through `addLines`.
- Middle-drag or Alt-drag orbits in every tool; left-drag on empty space orbits too.

*Done when:* you can design a whole lampshade's glass from the 3D view alone; there are unit tests for unproject round trips; and e2e draws a line in 3D and sees a new piece.

### Phase 2: Mesh model and WebGL viewport (L)

- Add `Mesh`, `FaceDesign`, the migration, and the generators as feature steps.
- three.js renderer, ID-buffer picking, and the depth-correct glass look.
- A new **Model** step before Draw (steps become Model · Draw · Glass · Check · Seams · Layout · Print). Model puts the 3D view full size, with:
  - a **toolbar on the left** (T);
  - a **properties panel on the right** (N): object sizes, the selected element's exact coordinates and lengths in inches, face area, how flat the face is, and whether it fits a sheet;
  - a **status bar** that always shows the keys for the current mode (Blender's bottom bar);
  - a **header** with menus (Add, Select, Mesh, Face, Edge, Vertex, View) that list every operator with its key, so nothing is hidden behind a shortcut.
- Flat panels (non-3D projects) skip the Model step as they do today.

*Done when:* every existing sample and object type opens, renders and prints exactly as before (golden tests compare piece counts and areas before and after migration), with 60 fps at 2,000 faces.

### Phase 3: Edit mode, selection and transforms (L)

The Blender core loop:
- **Tab** toggles Object and Edit mode. In Edit mode the top-row **1 / 2 / 3** pick vertex, edge or face select. View keys move to the numpad and the view buttons, as in Blender; laptops can turn on "emulate numpad" in settings.
- Selecting:
  - click picks; Shift-click adds or removes; A selects all, Alt-A none, Ctrl-I inverts;
  - B, or a drag in empty space, box-selects; C circle-selects;
  - Alt-click selects an edge loop, Ctrl-Alt-click an edge ring;
  - L selects linked, Ctrl-L everything linked;
  - Ctrl + numpad +/− grows or shrinks the selection;
  - "Select similar" (Shift-G) finds the same face size or the same angle.
- Transforms:
  - **G** grab, **R** rotate, **S** scale; then **X / Y / Z** to lock an axis (twice for local), Shift-X/Y/Z to lock a plane;
  - **type a number** for exact inches or degrees (`G Z 1.5 Enter`); Ctrl snaps; Shift moves finely;
  - **GG** slides a vertex or edge along its edges, keeping it in the face.
- Pivot point (median, active, 3D cursor, individual) and the 3D cursor (Shift-right-click).
- Snapping to increment (1/16 in), vertex, edge midpoint and face, with a magnet toggle in the header.
- An on-screen move/rotate/scale gizmo for mouse-only and touch users.
- **X-mirror** editing: changes on one side copy to the other.
- **Live glass checks while you drag:** faces going non-flat turn amber and then red, a face that no longer fits a sheet gets a badge, and the joint angle shows on hover.
- **Adjust last operation** (F9 or the corner panel): change the last move's numbers after the fact. It edits the last timeline step and replays the steps after it.

*Done when:* you can turn a box into a house shape by moving vertices with typed values; undo and redo, and timeline step editing, work for every transform; and e2e covers the key sequences.

### Phase 4: Modeling operators (L)

Each one is a pure function with tests, a menu entry, a key, and an "adjust last" panel:

| Operator | Key | Notes for glass |
|---|---|---|
| Extrude faces / edges / verts | E | Region extrude keeps side faces flat; the extrude distance can be typed. |
| Inset faces | I | Gives an inner panel plus a border of trapezoids: the classic framed lampshade panel. |
| Loop cut and slide | Ctrl-R | Splits a ring of faces. Designs are clipped into both halves. |
| Knife | K | Cut a face along a drawn path (reuses the Phase 1 surface drawing). Snaps to edges and midpoints. |
| Bevel edges / verts | Ctrl-B / Ctrl-Shift-B | Narrow bevel strips make a nice look in glass. Warns if a strip is narrower than about 1/2 in. |
| Subdivide | | Splits faces into smaller flat faces, with no smoothing. |
| Merge vertices | M | At centre, at cursor, or by distance. |
| Dissolve vert / edge / face | Ctrl-X | Joins coplanar faces into one bigger piece. |
| Fill / grid fill | F / | Close a hole with a face; refuses if the result can't be flat. |
| Bridge edge loops | | Join two rings, e.g. a lamp's top and bottom. |
| Spin (revolve) | | Turn a profile around an axis into N flat sides: the general form of the lampshade generator. |
| Delete | X | Vertices, edges, faces, or only faces. |
| Flip normals | Alt-N | Fixes inside-out faces after imports. |
| Separate / join | P / Ctrl-J | Several parts in one project, e.g. a lamp's shade and base. |

Non-destructive **modifiers**, kept as a stack on the object, each one an editable feature step:
- **Mirror** (X, Y or Z, with clipping at the mirror plane);
- **Array** (linear or radial, e.g. 8 copies around the Y axis);
- **Facet**: a smooth guide to flat panels (Phase 7).

### Phase 5: Keeping glass flat (M)

The hard part that Blender doesn't have:
- **Flatness measure:** a face's largest distance from its best-fit plane, in inches. The tolerance can be set (default 1/32 in, about what solder and foil absorb).
- **Show it:** a heat map in the viewport, plus a list in the Check step.
- **Fix it, three ways:**
  1. **Flatten face**: project its corners onto the best-fit plane. Neighbours may bend, so the fix repeats until it settles or reports the faces that can't be fixed.
  2. **Split into triangles**: always flat; the user picks which diagonal.
  3. **Planarize all**: an iterative solver that nudges vertices to make every face flat while staying close to the shape. This is the standard architectural-glass method: alternate "project each face to its plane" with "average shared vertices", with an optional pin on selected vertices. It must report whether it succeeded, never silently distort.
- **Prevent it:** moves that would bend a face beyond the tolerance can be blocked ("keep faces flat" toggle). With it on, a moved vertex slides within the planes of its faces where possible.

*Done when:* random vertex moves on a test cube end flat after planarize, or the result names the faces it couldn't fix; and no face that isn't flat reaches Layout or Print without a warning.

### Phase 6: Automatic unfolding into a pattern (L)

Mesh to net, like Pepakura or Blender's UV unwrap, but for glass:
1. Build the face adjacency graph, with weights. Prefer folds on **long, straight, low-angle** edges (easier to keep together while tack-soldering). Prefer seams where the user marked them (Ctrl-E, then Mark Seam), and never fold across a marked seam.
2. Take a minimum spanning tree: tree edges are folds, the rest are seams.
3. Lay faces flat along the tree (the reverse of the existing `foldedFaces` hinges).
4. **Find overlaps** (polygon tests from `polygon.ts`). Where two faces overlap, cut the tree there and start a new island. Repeat until there are none.
5. **Islands fit the paper**, packed onto pattern pages (reuse `nesting.ts`). Islands can be pinned and rotated by hand.
6. Seam letters, joint angles and the assembly sheet come from `assembly.ts` unchanged.

Because designs live on faces, the unfold can be re-run any time (a new seam, a moved vertex) without losing a single line.

*Done when:* every generator and a set of edited meshes unfold with no overlaps, each face's net is the same shape as in 3D (isometry test), and print matches the folded object.

### Phase 7: Surface modeling (L)

The "surface" part, done the glass way:
- **Curves as inputs.** Bézier profile and path curves reuse `bezier.ts` and the pen tool.
  - **Revolve**: a profile around an axis gives bells, domes, vases and lamp bases.
  - **Loft**: through several cross-section curves; a fish or a leaf lantern.
  - **Sweep**: a profile along a path; a curved border or a wave.
  - **Extrude** a closed curve: a tray or a box with a shaped outline.
- **Smooth guide surfaces** are drawn as a light grid in the viewport. They can be edited by control points with the same G/R/S tools (a control cage like Blender's subdivision cage).
- **The Facet modifier** turns a guide into flat glass:
  - for revolve, loft and sweep: rows by columns of planar quads; rows of a surface of revolution are always flat, so these give clean trapezoids;
  - for doubly curved guides: planar quads where they exist (along principal curvature directions), or triangles otherwise; the user picks "quads where possible" or "triangles";
  - controls: **number of panels around and up, max piece size, max gap to the smooth shape, minimum piece size**;
  - a live readout: number of pieces, largest piece compared with the sheet size, sharpest angle, total seam length.
- Facets stay linked to the guide until the user applies the modifier; after that they are an ordinary mesh to edit.

### Phase 8: Import and export (M)

- **Import OBJ / STL / PLY.** Merge coplanar triangles back into polygons (tolerance), weld vertices, fix normals, then report non-flat or non-manifold parts for Phase 5. Scale prompt in inches or mm.
- **Export OBJ** (with glass colours as materials) to render elsewhere, **STL** for printing a jig, and **SVG/PDF patterns** (Print already does PDF).
- **Soldering jig:** a printable or cuttable support that holds faces at the right angles, built from the joint angles (an optional extra).

### Phase 9: Polish and learnability (M)

- **Key map overlay** (? key) and a searchable **operator search** (F3), as in Blender.
- **First-run tour** of the Model step: orbit, select, grab, extrude, check flatness, unfold.
- **Pie menus** (Z for view, Tab for mode) for faster work once learned.
- **Trackpad and touch:** two-finger orbit, pinch zoom, Shift+two-finger pan; a mobile toolbar for keys.
- Settings: emulate numpad, emulate 3-button mouse, invert zoom.
- Performance budget checks in e2e (frame time, unfold time).

---

## 4. Testing strategy

- **Mesh unit tests:** every operator keeps the mesh valid (Euler characteristic, manifold or a deliberate open boundary, consistent winding), and `faceMap` covers every new face.
- **Property tests:** random op sequences on random meshes, then validate; unfold has no overlaps and keeps edge lengths.
- **Golden tests:** each sample and generator gives the same pieces and areas before and after the mesh migration.
- **Design preservation:** lines and glass survive vertex moves, loop cuts and re-unfolds, and areas stay consistent.
- **e2e (Playwright):** key sequences (`Tab`, `3`, click, `E`, `0.5`, `Enter`), picking, the timeline adjusting the last step, and a print page count.
- **Visual checks:** screenshots of the viewport for the main features, compared by eye in review.

## 5. Risks and decisions

| Risk | Plan |
|---|---|
| Key clashes: Blender's 1/2/3 select modes against our view keys and step keys | In the Model step's Edit mode, the top row picks select modes and the numpad picks views, with buttons for both. Step keys 1–6 only work outside the 3D view, as now. |
| Planarize doesn't always settle | Always report what it couldn't fix; offer triangulate as the sure fix; never silently change the shape more than the tolerance. |
| Moving the source of truth from net to mesh breaks old projects | A versioned migration, golden tests on every sample, and the old path kept readable. |
| Bundle size from three.js | Load it only when the Model step or 3D view opens (code splitting); the canvas renderer stays the fallback. |
| Timeline replay cost with many mesh steps | Snapshot the mesh every N steps; replay only from the nearest snapshot. |
| Scope creep toward full Blender | Only operators that make sense for flat glass; no sculpting, no textures, no animation, no smooth shading. |

## 6. Suggested order

1. **Phase 1**, finishing what is started: design on the object in 3D.
2. **Phase 2**: mesh model and WebGL (the foundation; everything else needs it).
3. **Phase 3**: edit mode and transforms (the "feels like Blender" moment).
4. **Phase 5**: flatness, before more operators can make non-flat faces common.
5. **Phase 4**: operators.
6. **Phase 6**: auto unfold (needed once shapes are free-form).
7. **Phase 7**: surface modeling.
8. **Phases 8 and 9**: import/export and polish.

### Open questions for you

- Is adding **three.js** as a dependency OK? It's the one big new library; without it, Phase 2 means writing a WebGL renderer by hand.
- Should triangle facets be allowed freely, or only when quads can't be flat? Triangles are easy to build but give lots of small pieces.
- Should the Model step be the first step for every 3D project, or only appear once you choose "Edit shape"?
