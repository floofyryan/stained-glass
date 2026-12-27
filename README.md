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

## The Model step (3D objects)

Every 3D project starts in **Model**: draw outlines, pull them into shapes, cut
and join them. Every face is one flat piece of glass.

- **Draw** on the floor or on any face: line (L), rectangle (Shift+R, or R with
  nothing selected), circle or polygon (C). The pointer snaps to corners,
  midpoints, centres and edges and says which. Type sizes as you draw
  (`6 Tab 4 Enter`); arrow keys keep a line straight; Shift stays on this face.
- **Draw on a face** (click it, then *Draw on it*, or D): the view turns square
  to the face, a grid appears and everything you draw stays on it until
  *Finish*, which goes back to the view you had. The bar along the top has
  line, smooth curve, arc, rectangle, circle, slot and trim; pick a drawing
  there to offset or mirror it. A rectangle's card rounds its corners. Curves
  are made of flat sections, as glass is; their card sets how many.
- **Lids and doors**: click a piece of glass and press *Make it a lid* or
  *Make it a door* (or draw a shape on a face first, for a door in a wall).
  It gets hinges and a clasp and swings open so you can see it. The card
  changes which side is hinged and what keeps it shut; *Open* and *Close* are
  there and in the side panel. It isn't counted as soldered, and the assembly
  sheet says so.
- **Size arrows**: with nothing picked, the width, height and depth are shown
  beside the shape. Drag a blue arrow (Shift for all sizes together, Ctrl for
  1/16") or click a number and type.
- **Hardware** (the Hardware menu, or the ring on the toolbar): hanging rings,
  chain, hinges, clasps, locks, knobs, handles and feet. Pick one, then click
  an edge, corner or face (or select the place first). Its card sets the size,
  how many, where and the metal; Delete takes it off. A chain on a corner can
  go up from every corner to one ring, for a lantern or a shade. It keeps its place when
  the shape changes, and the assembly sheet lists what to buy. A flat panel's
  hangers are in Draw, under *Hangers*, and are marked on the printed pattern.
- **Where there's no glass** is hatched in red and labelled, and the count is by
  the size (View → *Mark places with no glass* turns the marks off). Glass with
  no colour chosen yet is pale blue.
- **Push/Pull** (Q or E, or drag the orange arrow): out adds, in cuts, past the
  far side cuts right through. The result shows live, with how many pieces of
  glass it makes and any problem it would cause. Tab changes between join, cut,
  intersect and a separate part; Ctrl keeps the seam; pointing at a face stops
  level with it; double-click repeats the last distance. A line pulls up into a
  ridge.
- **Joint angles**: click an edge to see its length and the angle to set a jig
  to. The two pieces of glass are tinted, an arc runs between them, and the side
  panel draws the joint seen end on. Under *Jigs*, list the angles you own
  (`90, 135, 60-120`): edges you have no jig for turn pink on the model and are
  noted in the Seams step and on the printed assembly sheet.
- **Cut and join**: slice (K), offset border (I), bevel edges (Ctrl+B: drag an
  edge, or a face for every edge round it; Shift-click picks more; ↑ ↓ or *Flat
  sections* makes it rounder), and
  join, cut or intersect two parts (B). Touching shapes join by themselves,
  with no seam left between them. A face with a hole is split into pieces that
  can really be cut.
- **More ways to make a shape**: loft between two drawn areas, turn a drawn
  outline into a round shape, mirror, repeat round or in a row.
- **Drawings as glass**: cut the glass along a drawing, make an opening with no
  glass, or turn it into lead lines.
- **Everything can be changed later.** Each step is on the timeline with its
  settings. Click one to go back to it, or double-click to change it and watch
  everything after it follow, lead and glass included. A step that no longer
  fits turns amber and says why.
- **Pick anything**: a click picks the nearest corner, edge, face or drawing; a
  double-click picks the whole part. 1 / 2 / 3 / 4 pick only corners, edges,
  faces or parts. G / R / S move, turn and scale. Click a length to type a new
  one. M measures.
- **Edit points** (More on the toolbar): corner-by-corner tools: extrude, loop
  cut, knife, merge, connect, seams, proportional editing.
- **Look around** with a mouse (middle-drag, wheel) or a trackpad (two fingers,
  pinch); choose under View. `.` looks straight at a face, Home fits everything.
- **Design** (Tab) switches to designing the glass straight on the shape:
  - **Pattern** (T): squares, diamonds, bricks, stripes, waves, scales, petals,
    ogee, vine, flowers, one flower, sunburst, medallion or a border, on its own
    or round another pattern. Point at a face to see it, click to put it on.
    *Put it on* takes in this face, every face the same shape, all the sides, or
    every face. The pattern just put on follows the settings until you do
    something else. *Plain* clears a face.
  - **Line** (D), **Curve** (C: start, end, then the bend) and **Shape** (S:
    circle, rectangle, polygon, star, flower, tulip, leaf, heart, drop, moon,
    butterfly). A flower has settings for its petals, their shape, how full they
    are and its middle, and follows them until you do something else. Shapes get
    lines out to the edges, so the glass round them can be cut; untick *Join it
    to the edges* to leave them off. *Put it on* here is the Faces setting of
    Draw's Symmetry.
  - **Adjust** (A): change lead that's already drawn. Drag a line to bend it, a
    square to move its end, a round handle to shape the curve; the blue spot
    moves a whole shape and the yellow one sizes and turns it. Every petal, or
    both sides of a leaf, changes alike unless you untick it, and so do matching
    faces. Delete removes the shape.
  - **Snapping**: to ends, corners, middles, the centre of the face and of
    shapes, lines and edges, in line with centres (a dashed line shows what), a
    size already used, or a grid. It says what it caught. Untick *Snap*, or hold
    Alt, to go without. The flat Draw step snaps to centres and middles too, and
    has the same shapes; its select tool bends their curves.
  - **Erase** (X) and **Paint glass** (P). The same tools are in the 3D view
    beside the flat drawing. The piece count by the size counts the pieces the
    lead makes.
- Right-click (or W) lists what fits the selection, `?` lists every key, and F3
  finds any command. "Show me how" under View walks through a first shape.
- **Hide (H)**: hide faces to reach the inside of a closed shape; Shift+H hides
  everything else, Alt+H shows them all again.
- **Live mirror and repeats** (side panel): a live mirror, repeat round
  or repeat in a row. Edit one half, or one slice of a lampshade, and the copies
  follow every edit; they show pale while you edit. "Keep the right half" and
  "Keep one slice" cut a shape down ready for them; "Apply" makes the copies
  real when you want to change them one by one.
- **Glass check**: bent faces (washed red), pieces too big for your largest
  sheet, tiny or sliver pieces, joints too sharp to solder, open rims, with
  *Make every face flat* and *Split bent faces into triangles* fixes.
- **Shapes and surfaces**: box, lantern, lampshade, pyramid, domes, ball, bell,
  vase; an empty floor to draw your own; or a surface from a curve: turned (bell, cone, globe, tulip… with rows,
  sides, twist and caps), twisted / tapered, or geodesic. Add to the model or
  replace it.
- **Import and export**: OBJ and STL (inches, mm, cm or fit to 8"); flat areas
  made of triangles are joined back into single pieces.
- The flat pattern unfolds itself along the longest edges, avoiding overlaps;
  marked seams are always cut.

Joining and cutting solids uses [Manifold](https://github.com/elalish/manifold)
(Apache 2.0), loaded only for 3D projects. There is no sweep along a path yet.

## The tabs

The tabs are numbered steps (keys 1–6; 3D objects get a **Model** step first, so 1–7). Badges show what's left (open lead,
pieces without glass, problems to check), and each side panel ends with what's
left in that step and a button on to the next. A new panel shows a short guide
until the first line is drawn. Draw panel sections fold away and stay as you
left them.

A green tick on a step means it's finished (every piece closed, every piece has
glass, nothing to fix). **Ctrl+K** (or the search button) opens one search box
for the whole app: go to a step, pick a drawing tool, open a recent project, or,
in Model, run any modelling command. **Projects** opens on big start tiles
(flat panel with common sizes, 3D object, open a file), the samples, and your
projects as a grid, most recent first. Print ends with a way on to the next
project.

Panels only show what the moment needs. Projects opens by itself only on your
first visit. Sections open when they're wanted and fold away after, showing a
one-line summary when folded:
- Draw: panel size, symmetry and pictures until you've drawn something.
- Model: the shape list until you've edited the shape, and the glass check
  only when there's a problem.
- Glass: the glass-needed list only when you're short of some glass.
- Check: open lead only when there is some.

Advanced settings (Check limits, Sheets cutting room, Print paper and labels)
start folded. Teaching hints go once they're no longer needed. The floating 3D
view and its button aren't shown in Model, Sheets or Print.

- **Draw**: set the panel size and draw straight lines, curves, and Bézier paths
  with the Pen tool (click for a corner, drag for a smooth point). Line ends
  snap together. Gaps and loose lines are highlighted.
  - **Panel shapes**: rectangle, rounded corners, oval or circle, round arch,
    pointed (gothic) arch, or a polygon (4 sides = diamond, 6, 8…). Everything
    (pieces, snapping, symmetry, borders, checks, printing) follows the outline.
  - **Custom shapes**: draw any closed outline (pen, curves, shapes or an imported
    drawing), select it and choose *Use selected lines as the edge*. *Edit the
    edge* turns it back into lines to reshape.
  - **3D objects** (Projects → *3D object*): box, lantern, lampshade,
    pyramid, terrarium, or **Custom**: draw the footprint seen from above
    (drag corners, add or remove them), then build the sides row by row, each
    row a width and an optional turn. Turned rows split into triangles
    (diamond patterns). Lampshade profiles (drum, empire, bell, dome, tulip,
    flared, onion) make the rows for you, up to 48 panels round. Shapes that
    can't lie flat in one piece are laid out in separate parts (a strip per
    row for lampshades). Any template can be customised as a start.
  - **3D view** works like a 3D viewport: drag to orbit, Shift-drag or
    right-drag to pan, scroll to zoom (about the pointer). With the view
    focused: 1 front, 3 side, 7 top (Ctrl for the opposite side), 5
    perspective/flat, F fit, arrows to turn. Click the X/Y/Z gizmo to look
    along an axis. Click a face to find it on the layout and see its joints;
    hovering the layout lights the face in 3D. *Side by side* docks it beside
    the layout. The fold slider and ▶ unfold the object flat and fold it back up.
  - **Assembly**: edges that solder together but are apart in the layout get
    matching letters (on screen and on the printed pattern). The Seams step
    lists the angle each pair of panels meets at, and printing adds an
    assembly sheet. The object is designed laid flat, its faces joined by
    fold seams, so pieces, glass, checks, sheets and printing all work as for a
    panel. A floating 3D view shows it folded up in its glass colours (drag to
    turn it). Symmetry *Faces* repeats lines and fixes on every face of the same
    shape, and a face's design can be copied to its matches.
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
- **Timeline** (along the bottom, as in a CAD program): every change is a step.
  Click a step to roll the design back to just after it; later steps stay,
  greyed, until you move forward again (or discard them). A change made while
  rolled back goes in at the marker and the later steps are replayed on top.
  Steps with settings (panel shape, border, 3D object sizes, shown in gold) can
  be edited, and everything after them is replayed: change an arch to an
  octagon after drawing on it, or make a lantern taller and its side designs
  stretch to fit. Steps can be deleted. Undo and redo step along the timeline,
  which is saved with the project.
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
