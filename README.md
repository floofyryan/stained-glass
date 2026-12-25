# Glass Studio

Design stained glass panels in the browser, from the first lead line to the
printed pattern. No server or account: everything stays in your browser. All
measurements are in inches.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Open the address Vite prints (usually http://localhost:5173).

Other scripts: `npm test` (geometry and print tests), `npm run typecheck`,
`npm run build`.

## The tabs

- **Draw**: set the panel size and draw straight lines, curves, and Bézier paths
  with the Pen tool (click for a corner, drag for a smooth point). Line ends
  snap together. Gaps and loose lines are highlighted.
  - **Panel shapes**: rectangle, rounded corners, oval or circle, round arch,
    pointed (gothic) arch, or a polygon (4 sides = diamond, 6, 8…). Everything
    (pieces, snapping, symmetry, borders, checks, printing) follows the outline.
  - **Fixes that respect symmetry**: gaps close, and loose ends extend or trim,
    with one click; with symmetry on, the same fix is made at every matching
    position. Lines that break the symmetry are flagged, with a button to add
    the missing copies.
  - **Shapes** (S): rectangles, ellipses, regular polygons and stars. Shift makes
    squares and circles; Alt draws from the centre.
  - **Symmetry**: mirror left/right, top/bottom, four ways, or repeat around the
    centre (with an optional kaleidoscope mirror). Every new line is copied, and
    lines drawn to the edge reach it in every copy.
  - **Border**: add a border band with square or mitred corners, and shrink the
    design to fit inside, cut it off at the border, or leave it.
  - **Pictures & drawings**: drop, paste or choose pictures to trace over (as many
    as you like, each movable, resizable, fadeable and lockable with the
    Pictures tool, I). Drop an SVG drawing to turn its outlines straight into
    lead lines, sized to the panel, with nearly-touching ends joined.
- **Glass**: keep a library of your sheets (photo, colour, type, size, quantity,
  grain). Paint glass onto pieces and preview the panel lit from behind.
- **Check**: flags deep inside curves, thin necks, tiny pieces, sharp and inside
  corners, islands, hinge lines and points, and pieces too big for any sheet you own,
  with suggested split lines.
- **Seams**: copper foil or lead came. Cutting pieces shrink for the seam while
  the finished panel keeps its size.
- **Sheets**: lays the pieces out on your actual sheets, following the grain, with
  cutting room. Shows what glass you're short of. "Record cut" updates your library
  and saves usable scraps.
- **Print**: full-size numbered pattern and cut-apart templates tiled over letter
  paper, with alignment crosshairs and a 1 in test square on every page. Exports
  PDF and SVG.
- **Projects** (top left): open, duplicate, delete, start from one of three
  samples, and export or import project files and full backups.

See [PLAN.md](PLAN.md) for the data model and algorithms.
