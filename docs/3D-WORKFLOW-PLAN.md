# Plan: a smoother 3D building workflow

The goal: build planar forms by **drawing shapes, pulling and cutting them, and merging the results**, with every face still one flat piece of glass.

This follows on from [3D-MODELING-PLAN.md](3D-MODELING-PLAN.md), whose nine phases are built. All five phases below are built. Section 11 says where the result differs from the plan.

## 1. The short version

The Model step copied Blender's *mesh editor*: corners, edges, loops, modes and about 70 key bindings. What you want is closer to Fusion 360 and SketchUp: solid shapes that you draw, push, cut and join.

Three things are missing, and most of the friction comes from them:

1. **No drawing in 3D.** You can't put a rectangle on a face and pull it.
2. **No real cut or merge.** Two overlapping shapes just sit inside each other.
3. **A history that can't be changed.** Every 3D step stores a finished copy of the shape, so earlier steps can't be edited.

**Recommendation:** make *draw → pull → combine* the main way to work. Use Fusion's model for shapes and history, SketchUp's push/pull and snapping for feel, and keep Blender's navigation and G/R/S keys. The corner-by-corner editor stays as an "Edit points" tool for fine changes.

Before any of that, fix six bugs that lose work or give wrong sizes (Phase 0).

## 2. What happens today

Found by reading the code, running the geometry functions directly, and driving the live app in a browser.

### Bugs that lose work or mislead

| # | What happens | Evidence | Where |
|---|---|---|---|
| B1 | **"Add to the model" replaces the model** when the project is still a template (box, lantern…). | Box + Pyramid should have 11 faces; it had 5. The box was gone. | `ModelPanel.tsx`, `put()`: only joins when `kind === 'mesh'` |
| B2 | **Cutting one face erases the design on the next one.** | Two lead lines on Front; knifed the face beside it; 0 lines left. The cut adds a corner to Front, and designs only carry over if the corner count matches. | `object3d.ts`, `carryFaceDesign` |
| B3 | **Redo can wipe newer work.** Add pyramid → undo → add vase → redo: the vase disappears. | 47 faces before the redo, 11 after. | `timeline.ts`: later steps replay a full copy of the shape |
| B4 | **Deleting or editing an earlier 3D step does nothing**, though the timeline offers it. | Deleted "Taller": height stayed 5". Set the starting box to 9" high: still 5". | same cause as B3 |
| B5 | **Typing `3/8` gives 3 inches.** | The status bar reads `Extrude: distance 3" [3/8]`. | `editTool.ts`, `parseFloat(M.typed)` |
| B6 | **Glass check says "all good" for shapes that pass through each other.** | Two overlapping boxes: no issues, 12 faces, ready to print. Pushing a face out through the back of a box also passes. | `mesh.ts`, `checkMesh` |

### Missing for "shapes, cuts, extrusions, merging"

| You want to | Today |
|---|---|
| Draw a shape on a face, then pull or cut it | Not possible. Lead lines and the knife can't become a form. |
| Cut a window or notch | Inset, extrude inward, delete faces, fill by hand. Pushing to exactly the far side leaves two faces in the same place; it doesn't open a hole. |
| Merge two shapes | Not possible. Side-by-side boxes keep both hidden inner walls. |
| Slice at an angle | Not possible. The knife goes edge to edge across one face at a time. |
| Extrude flush with a neighbour | The surface stays split. A simple L-shape came out with 14 faces instead of 8, so 6 unwanted solder lines. |
| Bevel the 4 top edges of a box | 2 are done and 2 are skipped. |
| Inset an L-shaped face | A 1.2" border came out about 0.9": it is quietly limited by the shortest edge. On a face with one tiny clipped corner, a 1" border became ⅛". |

### Friction

- **Two modes, each with its own tools.** Object/Edit, then Corners/Edges/Faces, before the first change. Right after creating a box, the screen shows shapes, size and glass tools, but nothing that says "pull this face".
- **68 buttons and fields** were visible at once in Edit mode.
- **The same action works differently by route.** The E key starts a drag; the Extrude button jumps straight to 1".
- **Orbiting needs a middle button or Alt.** On a trackpad, two-finger scroll only zooms. The hints say Shift-drag pans, but in Object mode it orbits.
- **Snapping covers only corners and 1/16" steps.** There are no midpoints, edges, faces, alignment guides or "up to that face".
- **"Size" can't make a 6×4×3 box 8 wide.** Changing one size scales all three.
- **It slows down.** Every confirm rebuilds the whole flat pattern:

| Faces | Rebuilding the pattern |
|---|---|
| 33 | 11 ms |
| 129 | 62 ms |
| 289 | 248 ms (about 0.9 s for a whole confirm in the app) |
| 801 | 1,422 ms |

### What works and stays

The three.js view, axis ball and views, typed values, the live value by the pointer, the action bar over the selection, right-click menus, F3 search, live mirror and repeat, unfolding, seam letters, and everything from Draw to Print.

## 3. How it should feel

**A lantern with a window and a pitched roof:**

1. New 3D project opens an empty floor with *Rectangle, Circle/Polygon, Line* and ready-made shapes.
2. Press `R`, drag a rectangle on the floor, type `6 Tab 4 Enter`.
3. Point at it; an arrow appears. Drag up, or type `8`. It's a box.
4. Point at the front face and draw a rectangle on it. It snaps to the centre line.
5. Push it inward. The preview turns red and says **Cut**. Pull it outward and it turns blue: **Join**.
6. Draw a line along the middle of the top and lift it. That's the roof.
7. Click "Rectangle 6×4" in the timeline, change 6 to 7, and everything after it follows.

No modes and no clean-up. The glass check stays live throughout.

## 4. What to borrow

| From | Take | Why |
|---|---|---|
| **Fusion 360** | Sketch on a plane or face, then extrude | Exact shapes, quickly |
| | One Extrude with **Join / Cut / Intersect / New body**, picked for you | One tool instead of four |
| | Extents: distance, **to object**, **all** | "Through everything" without measuring |
| | **Press Pull (Q)**: does what fits the thing selected | One tool to learn first |
| | A timeline you can edit | Change your mind later |
| | Bodies list with show/hide | Lid, base and shade kept separate |
| **SketchUp** | Hover a face, push or pull it, no mode | Shortest route from idea to form |
| | Named snap points and guides; arrow keys lock an axis | Precision without typing |
| | Pushing right through opens a hole; double-click repeats the last distance | Matches what people expect |
| **Blender** | Orbit/pan/zoom, number-pad views, G/R/S with X/Y/Z and a typed value | Already built and familiar |
| | Extrude Manifold: tidies flush faces as you extrude | Fewest pieces of glass |
| | Live mirror and repeat, adjust last operation | Already built |

**Leave out:** constraint-solved sketches (dimensions and snaps are enough for glass), fillets and curved faces, sculpting and assemblies with joints.

## 5. Interaction design

### 5.1 One mode for shape

- Drop the Object/Edit switch. Click selects what's under the pointer: a corner or edge when close to one, otherwise the face. Double-click selects the whole body.
- `1` `2` `3` become *filters* (corners, edges, faces only); `4` is bodies; press again for Auto.
- Drawing lead and painting glass move to a separate **Design** switch, so shaping tools and glass tools are never mixed.

### 5.2 The toolbar: nine tools, then "More"

| Group | Tools (key) |
|---|---|
| Draw | Line (`L`), Rectangle (`Shift+R`, or `R` with nothing selected), Circle/Polygon (`C`) |
| Form | **Push/Pull** (`Q` or `E`), Move/Turn/Scale (`G` `R` `S`) |
| Cut | Slice (`K`), Offset border (`I`) |
| Combine | Join/Cut/Intersect (`B`) |
| Help | Measure (`M`) |

Loop cut, bevel, bridge, dissolve, merge corners, proportional editing, normals and the rest go under **More → Edit points**, with today's keys. `M` moves from "merge corners" to Measure; merging stays in the menu.

### 5.3 Push/Pull

One behaviour, whether started by dragging the arrow, a key or a button:

| Action | Result |
|---|---|
| Pull a face straight out | The body grows; neighbouring sides stretch; no extra seam |
| Pull a drawn shape outward | **Join** (blue preview) |
| Push it inward | **Cut** (red preview) |
| Push past the far side | A through-hole |
| `Tab` while dragging | Cycle Join → Cut → Intersect → New body |
| Hold `Ctrl` | Keep a seam at the old position (today's extrude) |
| Point at another face | Stops level with it ("to object") |
| Double-click a face | Repeat the last distance |

A choice you make yourself is never overridden while the drag goes on.

### 5.4 Drawing on faces and planes

- The plane is the face under the pointer, or the floor. `Shift` holds it. The view does **not** swing round by itself; `.` looks straight at the face.
- Dimensions are typed as you draw: `6 Tab 4`. Fields take `3/8`, `1 1/2`, `10mm` and `6/2`.
- Any closed area, including one bounded by the face's own edges, becomes a **region** you can click and pull.
- Drawn lines that are never pulled can become glass cuts, lead lines, or be deleted.
- Snaps, each named on screen: end, midpoint, centre, on edge, on face, crossing, parallel, square to, level with. Arrow keys lock an axis.

### 5.5 Always-visible feedback

- **Preview what you'll get**: the real result with its colour (blue join, red cut), piece count and any new glass problem, before you confirm.
- **An operation card** by the pointer with editable fields: distance, operation, extent. It replaces the F9 panel.
- Bent faces, too-large faces and crossing shapes are marked on the model, with a one-click fix beside each.

### 5.6 Navigation presets

Offered once, changeable later:
- **Mouse** (default): middle-drag orbits, Shift+middle or right-drag pans, and dragging empty space box-selects.
- **Trackpad**: two fingers orbit, Shift + two fingers pan, pinch zooms, and dragging empty space orbits.

The key hints are generated from the active preset, so they can't be wrong.

### 5.7 Exact sizes

Width, height and depth change independently, with a lock for "keep proportions". Click any length shown on the model to type a new one; you choose which end moves.

## 6. Technical decisions

### 6.1 Bodies are closed solids, and a face can be "open"

Cut and merge need a definite inside and outside, but lampshades are open. So each body stays closed, and a face can be marked `open: true` ("no glass here"). It is left out of the glass, pattern and price, but still tells the program where the inside is. "Remove this panel" becomes a switch that can be undone, instead of a delete.

```ts
type Body = { id: string; name: string; mesh: Mesh; visible: boolean }
type MeshFace = { id: string; loop: number[]; name?: string; open?: boolean }
type Mesh = { verts: V3[]; faces: MeshFace[]; seams?: string[]; cuts?: string[] }
```

`cuts` marks flat seams made **on purpose** (knife, loop cut, slice line). Everything else that ends up flush is merged automatically. Without it, tidying would delete deliberate glass cuts.

Imports and old models that aren't closed get *Close holes as open faces*. If that fails they can still be point-edited and sliced, with a clear message about what isn't available.

### 6.2 Cut and merge: use `manifold-3d`

I tried it on this project's kind of shapes, turning the result back into whole flat faces:

| Test | Result | Time |
|---|---|---|
| Two overlapping boxes, joined | 12 flat faces, no inner walls | 4.6 ms |
| Two boxes side by side, joined | **6 faces**: hidden walls and seams gone | 0.5 ms |
| Window cut through a box | 10 faces, 2 with a hole | 0.8 ms |
| Corner cut out | 9 faces | 0.5 ms |

It reports which original face each new face came from, which is what designs need to follow. Apache-2.0 licence, about 226 kB compressed plus its loader, loaded only for the Model step. It works in triangles, so we need our own small layer to regroup them into faces. My version of that was a throwaway test.

Writing this ourselves isn't worth it: touching and flush faces are where home-made versions break, and those are the normal case here.

### 6.3 Faces with holes are split into real pieces

A window leaves a face with a hole, which can't be one piece of glass and which the current data can't store. After a cut, such faces are split automatically, corner to corner where possible (four mitred pieces round a square window). The splits are recorded as `cuts`, and you can switch to straight cuts or move them. Unfolding, sheets and printing then need no changes.

### 6.4 History stores the recipe, not the result

```ts
type Feature =
  | { kind: 'shape'; shape: PrimitiveSpec; at: Frame }
  | { kind: 'sketch'; plane: PlaneRef; curves: Curve[]; dims: Dim[] }
  | { kind: 'extrude'; regions: RegionRef[]; extent: Extent; op: 'join' | 'cut' | 'intersect' | 'new' }
  | { kind: 'combine'; target: BodyRef; tools: BodyRef[]; op: 'join' | 'cut' | 'intersect'; keepTools: boolean }
  | { kind: 'slice'; plane: Frame; keep: 'both' | 'above' | 'below' }
  | { kind: 'transform' | 'mirror' | 'pattern' | 'pointEdit' | 'legacyMesh'; /* … */ }
```

- Steps are **re-run** when something before them changes, with a saved result after each so only later steps recompute.
- New faces get names from the step that made them (`extrude3/side2`), so later steps can find them again.
- **Known hard part:** an edit can remove a face a later step relies on. That step turns amber and says "the face this was drawn on is gone: pick another". It never guesses silently.
- Old projects open with their current shape as one `legacyMesh` step.
- Ctrl+Z then a new change discards the undone steps. Inserting into the middle stays possible by moving the timeline marker on purpose.

### 6.5 Designs live on faces

Store each face's lead and glass in the face's own flat coordinates instead of the pattern's (planned in the first document, never done). When a face is stretched the design isn't distorted; when split, each part keeps its share; when merged, designs combine. This is the real fix for B2.

### 6.6 Speed

Unfold only when leaving Model or when the pattern is shown, in a background worker. Budgets: under 16 ms per frame while dragging at 300 faces, under 100 ms to confirm.

### 6.7 Code layout

`editTool.ts` (1,325 lines) holds picking, dragging, every tool and all drawing. Split it as tools are touched:

```
src/solid/    boolean.ts · regroup.ts · splitHoles.ts · slice.ts
src/sketch/   curves.ts · regions.ts (reuse geometry/regions.ts) · snap3d.ts
src/features/ types.ts · run.ts · refs.ts
src/ui/model/ tools/{select,draw,pushPull,slice,combine,points}.ts · pick.ts · overlay.ts · keymap.ts
```

One `keymap.ts` feeds the keys, hints, menus and help sheet, which today are separate lists.

## 7. Phases

Each phase can be released on its own. Size is relative effort.

### Phase 0: Stop losing work (small, do first)

- B1: build the starting mesh from any kind of project; use one "add" function for the panel and the menu.
- B2: ignore corners that lie on a straight edge when matching faces; clip a design across split faces.
- B3: drop undone steps when a new 3D change is made.
- B4: hide Delete on earlier 3D steps, with a reason, until Phase 3 makes it work.
- B5: one inch parser for typed values and fields.
- B6: detect crossing and doubled faces in the glass check.
- Shift-drag pans as the hints say; width, height and depth change independently.

*Done when* each row in the bug table has a test that fails today and passes after.

### Phase 1: Push/Pull and one mode (medium)

- Auto-select, no Object/Edit switch, the short toolbar, Edit points under More.
- Push/Pull with the arrow and operation card; E, the button and the drag all behave the same.
- Flush faces merge, with `cuts` respected. Correct inset for any outline.
- Navigation presets, `keymap.ts`, and unfolding off the main path.

*Done when* a new user makes a box taller within 10 seconds without a keyboard, and an L-shape built by pulling has 8 faces.

### Phase 2: Cut and merge (large, the core)

- `manifold-3d` behind `solid/boolean.ts`; regrouping, face origins, splitting faces with holes.
- Bodies list (name, hide, select) and open faces; convert open shades.
- Combine tool with live preview; Slice by plane (line on screen, or through three points).
- Adding a shape that touches the model asks **Join / Cut / Keep separate**, with Join as the default.

*Done when* every test in 6.2 passes in the app, a lampshade can have a window cut in it, and random cut/merge sequences always end closed and flat.

### Phase 3: Draw on faces, editable history (large)

- Line, rectangle, circle/polygon, with typed sizes and named snaps.
- Regions to push, pull or cut; extents *distance / to object / through all*.
- Features replace snapshots; double-click a step to edit it; amber steps when something is missing.
- Designs stored on faces.

*Done when* the lantern in section 3 can be built as written, and changing its first rectangle updates everything after it, including the lead design.

### Phase 4: Finish (medium)

- Measure, click-to-edit lengths, guides, copy along a face.
- Pull a line into a ridge; loft between two drawn shapes; revolve a drawn profile.
- Mirror and repeat as timeline steps that work on whole features.
- Bevel that handles meeting edges (as angled slices on the solid).
- A short interactive first project in place of the text card.

**Order:** Phase 0 now. Phase 1 before 2 because push/pull gives the biggest improvement in feel for the least work. Phase 2 before 3 because pulling a drawn shape needs Join and Cut. If you stop after Phase 2 you still have a good shape builder.

## 8. How we'll know it's smoother

Scripted in the browser, before and after each phase:

| Task | Today | Goal |
|---|---|---|
| Make a box 2" taller | mode switch, pick face, extrude (adds 4 unwanted seams) | 1 drag, or click + type |
| Cut a window through a wall | no direct way | draw + push |
| Join two boxes into one form | not possible | 1 command |
| Change the first size after 5 steps | not possible | edit 1 step |
| Unwanted flush seams in an L-shape | 6 | 0 |
| Confirm a move at 289 faces | about 0.9 s | under 0.1 s |
| Controls visible while shaping | 68 | under 30 |

Automated tests: random sequences of pull, cut, join and slice must stay closed, flat and unfoldable; volume must add up (`A + B = join + overlap`); every sample and old project must open with the same pieces and areas; lead and glass must survive each operation.

## 9. Risks

| Risk | Response |
|---|---|
| Later steps lose the face they refer to | Named faces, a position-based fallback, amber steps. Budget real time for this: it's the hardest part of Phase 3. |
| Small rounding errors leave slivers | Snap corners to a fine grid after each cut, then merge; reject results thinner than 1/64" with a message |
| Cuts make faces too small to be glass | Show the glass check in the preview, before confirming |
| Existing users lose familiar keys | G/R/S/E/I/K and views keep their keys; only `M` changes |
| Scope grows into general CAD | Test for every feature: does it make flat glass faces easier to build? |

## 10. Decisions for you

The plan assumes the first option each time.

1. **Which style leads?** Fusion/SketchUp drawing and pulling, with Blender navigation; or stay closer to Blender and add cut and merge to it.
2. **Merge touching shapes by default?** Yes, with "keep separate" one key away; or always ask.
3. **Add the `manifold-3d` library?** Yes; without it Phase 2 is much larger and less reliable.

## 11. What was built differently

- **No list of glass cuts on the mesh** (6.1). A simpler rule does the same job: flat faces side by side that were already in the model are deliberate cuts and stay; ones an operation creates are merged.
- **The unfold was made faster** instead of moved to a background worker (6.6).
- **Designs are still stored on the flat pattern** (6.5), but every change carries them across through 3D, so they stay on their faces.
- **Digits typed just after a step is saved** don't change it, because 1 to 4 choose what a click picks. Use the step's card.
- **The card sits by the pointer only while you work.** Once a step is saved it moves to the corner, clear of the model.

Measured in a development build: confirming a pull on 326 faces shows in about 90 ms, and 22 controls are visible while shaping.

## Sources

- Fusion: [Extrude reference](https://help.autodesk.com/view/fusion360/ENU/?guid=SLD-REF-EXTRUDE), [Press Pull](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-02F9ADA3-7556-42A9-8AD1-552728D537AB.htm), [keyboard shortcuts](https://help.autodesk.com/view/fusion360/ENU/?guid=GUID-F0491540-0324-470A-B651-2238D0EFAC30), [request that the automatic operation not override the user's](https://forums.autodesk.com/t5/fusion-360-ideastation-archived/predictable-behavior-in-create-dialog-options/idi-p/4388003)
- SketchUp: [Push/Pull](https://help.sketchup.com/en/sketchup/pushing-and-pulling-shapes-3d), [drawing basics and inference](https://help.sketchup.com/en/sketchup/introducing-drawing-basics-and-concepts)
- Blender: [Extrude Manifold](https://docs.blender.org/manual/en/5.1/modeling/meshes/tools/extrude_manifold.html), [Boolean modifier](https://docs.blender.org/manual/en/5.0/modeling/modifiers/generate/booleans.html)
- Manifold: [mesh and face origin fields](https://manifoldcad.org/jsdocs/classes/manifold.Mesh.html)
