# Glass Studio — Plan

A stained glass design app that runs entirely in the browser (React + TypeScript +
Vite). No server, no accounts. **All measurements are in inches.**

## Goals

Built for a hobbyist whose glass is mostly 4 × 6 in sheets in mixed colours and types.

1. **Draw** – panel size, straight and curved lead lines, snapping, undo/redo,
   zoom/pan, trace image underlay.
2. **Pieces** – detect every closed region as a numbered piece; highlight gaps and
   dangling lines.
3. **Glass library** – sheets with photo, colour, type, size, quantity, grain. Assign
   glass to pieces; preview the panel lit from behind.
4. **Accessories** – copper wire or tape drawn on top of the glass with a Bézier pen and the
   other line tools, and hardware (hinges, rings, feet…) placed on edges and faces. Kept
   apart from the lead, never used to find pieces. Text works here (bent wire) and in
   Draw (block letters made of cuttable pieces).
5. **Cuttability checks** – deep inside curves, thin points, tiny pieces, pieces too
   big for any owned sheet, islands. Suggest split lines (one click to apply).
6. **Seams** – copper foil or lead came with adjustable gaps; cutting pieces shrink
   so the finished panel keeps its size.
7. **Sheet layout** – nest cutting pieces on actual sheets, respecting grain and
   cutting room. Report shortfalls; save usable scraps back to the library.
8. **Print** – full-size numbered pattern and cut-apart templates tiled on letter
   paper with alignment marks and a 1 in test square. Export SVG and PDF.
9. **Projects** – saved locally (IndexedDB); export/import JSON for backup.

Build order follows the list above, committing after each working feature.

## Architecture

```
src/
  geometry/      pure, framework-free, unit-tested
    vec.ts         points & vector maths
    bezier.ts      cubic curves: flatten, split, nearest point
    polygon.ts     area, contains, distance, hull, min-area rect, ray cast
    regions.ts     planar-graph piece detection, gaps, dangling lines
    offset.ts      per-edge polygon offset (inward) with self-intersection cleanup
    seams.ts       finished pieces → cutting pieces
    copper.ts      wire and tape on top of the glass: sizes, totals
    fittings.ts    hardware: catalogue, seating on edges, outlines, which 3D face each part is on
    text.ts        lettering: glassFont.ts (cuttable block letters) and wireFont.ts (single strokes)
    checks.ts      cuttability analysis + split suggestions
    nesting.ts     raster nesting on sheets, grain, cutting room, shortfall
    scraps.ts      maximal free rectangles → reusable scraps
  print/         tiling, SVG pages, PDF (jsPDF, vector)
  model/         types, defaults, samples, units (fraction parsing/formatting)
  store/         zustand store, design timeline, IndexedDB persistence
  ui/            React components (canvas, panels, dialogs)
```

The geometry layer is pure functions over plain data so it can be tested
exhaustively with Vitest; the UI derives everything (pieces, cutting pieces,
issues, layouts) from the project document with memoisation.

## Data model

```ts
type Pt = { x: number; y: number }           // inches, y grows downward

type LeadLine = {
  id: string
  p0: Pt; p1: Pt                             // endpoints
  c1?: Pt; c2?: Pt                           // present → cubic Bézier curve
}

type TraceImage = {
  dataUrl: string; x: number; y: number;     // top-left in panel inches
  width: number;                             // displayed width in inches
  opacity: number; visible: boolean; locked: boolean
}

type PieceAssignment = {                     // survives re-detection of pieces:
  id: string                                 // the piece containing `seed`
  seed: Pt                                   // receives this glass / grain
  glassId?: string
  grainAngle?: number                        // degrees, panel coordinates
}

type SeamSettings = {
  method: 'foil' | 'came'
  foilGap: number                            // glass-to-glass gap, foil (1/32)
  cameHeart: number                          // glass-to-glass gap, came (1/16)
  borderInset: number                        // finished edge → glass edge (1/16)
}

type LayoutSettings = {
  cuttingRoom: number                        // space between pieces on a sheet (1/8)
  edgeTrim: number                           // keep-out at sheet edges (1/16)
  minScrap: number                           // smallest scrap side worth keeping (1.5)
  allowRotation: boolean                     // for sheets without grain
}

type CheckSettings = {
  minArea: number                            // sq in (0.5)
  minWidth: number                           // in (0.375)
  maxCurveDepth: number                      // inside-curve depth / mouth width (0.6)
}

type Project = {
  id: string; name: string
  width: number; height: number              // finished panel size
  lines: LeadLine[]
  assignments: PieceAssignment[]
  copper?: CopperLine[]   // LeadLine & { kind: 'wire' | 'tape'; width } on top of the glass
  fittings?: Fitting[]    // { kind: 'hinge' | 'ring' | …; at; angle; size } hardware on the glass or its edge
  traces?: TraceImage[]   // pictures to trace over, bottom first
  seams: SeamSettings
  layout: LayoutSettings
  checks?: CheckSettings                     // only when the project has limits of its own
  createdAt: number; updatedAt: number
}

type GlassType = 'cathedral' | 'opalescent' | 'streaky' | 'wispy' |
                 'textured' | 'iridescent' | 'mirror' | 'other'

type Workshop = {                            // Settings: your tools and limits, for every project
  jigs: number[]; adjustable: { from: number; to: number } | null; play: number
  maxPiece: SizeLimit | null; maxPanel: SizeLimit | null
  checks: CheckSettings; saw: boolean; minJoint: number
  copper: Record<CopperKind, number[]>; print: PrintSettings
  seams: SeamSettings; layout: LayoutSettings  // what new projects start with
}

type GlassSheet = {                          // the global library ("my sheets")
  id: string; name: string
  color: string                              // hex, used for preview
  type: GlassType
  width: number; height: number              // inches (default 4 × 6)
  quantity: number
  grain: 'none' | 'horizontal' | 'vertical'  // relative to width × height
  photo?: string                             // downscaled data URL
  isScrap?: boolean; parentId?: string      // scraps point at their parent glass
  notes?: string
}
```

Derived (never stored):

```ts
type Piece = {
  id: string; number: number                 // reading order (top→bottom, left→right)
  outer: Pt[]; holes: Pt[][]                 // finished outline (flattened)
  edgeKinds: ('border' | 'interior')[]       // per outer edge
  area: number; label: Pt                    // label = pole of inaccessibility
  assignment?: PieceAssignment
}
type CuttingPiece = { pieceId: string; outline: Pt[]; holes: Pt[][] }
type Issue = { pieceId; kind: 'inside-curve'|'thin'|'tiny'|'too-big'|'island'|'sharp';
               severity; message; at: Pt; split?: { a: Pt; b: Pt } }
type Placement = { pieceId; sheetKey; x; y; rotation }   // on a physical sheet
```

## Key algorithms

- **Piece detection** – flatten curves; add the panel border; split segments at all
  intersections and at endpoints lying within 0.01 in of another segment; merge
  vertices (union-find over a spatial hash); dedupe edges; iteratively prune
  degree-1 vertices (→ dangling lines); trace faces of the half-edge structure;
  positive-area faces are pieces; nested components become holes (islands).
  Free endpoints within 0.25 in of other geometry are reported as **gaps**.
- **Seams** – each piece edge is offset inward by half the seam gap (interior edges)
  or by the border inset (panel-edge edges); adjacent offset lines are intersected
  and inverted edges removed iteratively. The finished panel size is unchanged.
- **Checks** – tiny: area/min width; inside curves: convex-hull pockets whose depth
  ÷ mouth is large (split: from the deepest point straight across the piece);
  thin points: boundary points close in space but far apart along the outline
  (split across the neck); too big: min-area bounding rectangle vs every sheet,
  honouring grain (split across the long axis); islands: holes (split: shortest
  bridge to the outside).
- **Sheet layout** – conservative raster nesting at 1/16 in: each orientation of a
  cutting piece is rasterised exactly (interior cells + super-cover of edges), then
  dilated by half the cutting room; bit-row (Uint32) collision tests; scraps and
  smaller sheets first, then lowest/left-most placement across a glass's open
  sheets; three piece orderings (area, longest side, bounding-rectangle area) are
  tried and the best kept; grain fixes rotation to {θ, θ+180°}, otherwise 45° steps
  plus the min-area-rectangle angles. Unplaced pieces → shortfall with the number of
  extra standard sheets needed. Free space → largest empty rectangles ≥ minimum
  scrap size; "Record cut" takes used sheets out of the library and adds the scraps
  (isScrap, parentId → filled first next time).
- **Print** – letter pages (8.5 × 11, 0.5 in margins) with 0.5 in overlap, crosshair
  alignment marks in the overlap bands, page grid labels, and a 1 in test square on
  every page (in a footer strip, so it never hides the pattern). Letter, legal,
  tabloid and A4. Templates: numbered cutting pieces packed by shape onto pages with
  the sheet nester (no rotation, so grain arrows stay true); pieces bigger than a
  page are tiled on their own. Same page model renders to SVG (viewBox in inches)
  and to PDF (jsPDF, unit = in); the browser print path uses @page with zero margin.
- **Shapes & symmetry** – shapes are plain lead lines (ellipses as four cubics,
  κ = 0.5523). Symmetry is a set of affine maps about the panel centre (mirror
  x, y, both; n-fold rotation, optionally with reflections). New lines get their
  copies; straight lines drawn to the panel edge are extended to the edge in each
  copy; copies are clipped to the panel and dropped if they lie along existing
  lead (sampled distance < 0.002 in).
- **Panel outline** – `Project.shape` (rect, rounded, oval, arch, gothic,
  polygon) inside the width × height box, built as a closed loop of lines
  (`geometry/outline.ts`). Detection uses it as the border; border edges are those
  lying on its flattening. Lines are clipped to it by sampling inside/outside and
  bisecting, with cut ends snapped onto the true curve. Changing the shape
  stretches straight lines that met the old edge and clips to the new one.
- **Symmetric fixes** – a fix at point p is repeated at each symmetry image of p
  that has the same problem (gap or loose end); Extend follows the end's heading to
  the first line or edge, Trim cuts back to the nearest crossing or T-joint.
- **Border** – an inner rectangle at the border width plus corner squares or
  mitres; existing lines are mapped into the inner rectangle (fit), cut at it
  (clip, cubic crossings found by bisection and split by de Casteljau), or kept.
- **Drawings** – SVG paths, lines, polylines, polygons, rects (incl. rounded),
  circles, ellipses and `<use>`, with transforms, viewBox and units; arcs become
  ≤ 90° cubics. Imported outlines are scaled, ends within the join distance merged,
  duplicates removed and lines clipped to the panel. Pictures to trace are a list
  of layers (`Project.traces`); older single `trace` files are upgraded on read.
- **Hinges** – runs of collinear straight lead crossing the panel edge to edge
  (≥ hinge length) and four-way junctions where two straight lines cross.
- **Projects** – IndexedDB (projects, library, meta.current, meta.workshop); autosave 0.5 s after a
  change; untouched blank panels aren't stored. Project files carry the glass they
  use; backups carry everything. Imports are validated and clamped, and only
  `data:image/` URLs are accepted for photos and trace images.

- **3D objects** (`geometry/object3d.ts`) – a solid is a list of faces (3D
  corners, wound anticlockwise from outside). It is unfolded into a net by laying
  a root face flat and placing each neighbour rigidly about the shared edge, on
  the far side from its parent; the net is turned to its smallest bounding box
  and checked for overlaps. The panel is the net's outline (`shape.kind =
  'custom'`, `shape.path`) with the shared edges as fixed fold seams
  (`shape.folds`) that take part in piece detection. Each face keeps its net and
  3D corners, so any net point maps into 3D by the affine map of three corners.
  Matching faces are those with the same side lengths in cyclic order (turns, not
  mirror images); designs and fixes are repeated through the affine map between
  them. The 3D view draws faces back to front on a 2D canvas.
- **Assembly** (`geometry/assembly.ts`) – face edges are matched by their 3D
  end points: a match whose layout end points also coincide is a fold, else a
  lettered seam; unmatched edges are the rim. The angle inside the object is
  180° − the angle between outward normals, or 180° + it where the corner turns
  inward (face b lies in front of face a just beside the edge, tested with
  n_b × edge). Folding up: folds form a tree hung from each part's biggest face;
  each child turns about its hinge by (1 − t) × the angle that lays its normal
  onto its parent's, composed down the tree.
- **Custom 3D shapes** – a footprint polygon (made clockwise) scaled about its
  area centroid at each tier's height, optionally turned. Untwisted bands give
  flat trapezoids (homothetic rings); twisted bands are split into two triangles
  along the shorter diagonal. Faces are wound outward from the ring edge each
  stands on. They are laid flat greedily: each face is turned out about an edge
  shared with a placed face (preferred neighbour first) and kept where it
  overlaps nothing in its part; a face that fits nowhere starts a new part.
  Three preference trees are tried (columns up, columns hanging, rows as strips)
  and the tidiest kept; parts are packed in shelves. An outline can therefore
  have several loops (`outlineLoops`, `panel.polys`).
- **Custom outlines** – selected lines that join end to end into one loop
  (`loopFromLines`) become `shape.path`; the panel's box is the loop's bounds.
- **Timeline** (`store/timeline.ts`) – a step stores a diff (lines and glass added,
  removed or changed by id, plus any other project fields set) and the project
  after it. Replaying diffs on a new starting point (`rebase`) is what lets an
  earlier step change: steps after it are re-applied, and changes to lines that
  no longer exist are skipped. Feature steps keep their settings (`StepEdit`) and
  are re-run as pure functions (`store/features.ts`). When a 3D object's sizes
  change, later steps' lines and seeds are carried face to face
  (`faceRemap`). Drags and sliders become one step when they end. The timeline is
  stored as the start plus diffs under `meta/timeline:<project id>` and restored
  only if it still leads to the saved project.

## Testing

Vitest suites for geometry: region detection (including Euler-formula property
tests over random chords), seam gaps (measured distances between neighbouring
cutting pieces and to the panel edge), sheet layout (bounds, exact pairwise
clearance, grain), scraps, units, and print scale (SVG and PDF test squares measure
exactly 1 in / 72 pt). Each UI feature is exercised in Chromium via Playwright.

## Samples

Three original designs: **Sunrise Window** (beginner, straight lines + one arc),
**Tulip Garden** (intermediate, curves), **Lantern Rose** (complex, rings and arcs).
