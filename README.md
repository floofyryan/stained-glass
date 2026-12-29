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

Every 3D project starts in **Model**, a full-size 3D view that works like
Blender. Every face is one flat piece of glass.

- **Object mode**: orbit (middle-drag or drag the axis ball), pan (Shift-drag),
  zoom (scroll or pinch); G / R / S move, turn and scale the whole object; draw
  lead, erase and paint glass straight onto the 3D surface (D / X / P).
- **Edit mode** (Tab): select corners, edges or faces (1 / 2 / 3), click,
  Shift-click, box-drag, Alt-click for a loop, A / Alt+A / Ctrl+I, L, Ctrl ±.
  G / R / S then X / Y / Z locks an axis and a typed number gives an exact
  value; hold Ctrl to snap. Extrude (E), inset (I), bevel (Ctrl+B), loop cut
  (Ctrl+R), knife (K), connect (J), fill (F), merge (M), delete (X), duplicate
  (Shift+D), seams (Ctrl+E), triangulate (Ctrl+T), flip and recalculate
  normals, mirror, repeat round or in a row.
- **Finding things, as in Blender**: a menu bar (View, Select, Add, Mesh/Object);
  right-click (or W) for what fits the selection; Shift+A adds a shape at the 3D
  cursor; pie menus for views (`), snapping (Shift+S) and shading (Z); F3 search.
- **Tool shelf** (T): Select, 3D cursor, Move, Rotate, Scale, Extrude, Inset,
  Bevel, Loop cut, Knife. Drag what you press on; it's selected first.
- **Proportional editing** (O): nearby corners follow a move, rotate or scale,
  less the further they are; scroll while moving to change how far.
- **Adjust last operation** (F9): a floating panel to change the distance, width
  or count after the fact.
- **Quicker editing**: double-click a face to start editing it; whatever the
  pointer is over is highlighted before you click; a small bar above the
  selection offers its most useful commands (⋯ for the rest); edge lengths are
  shown on the selection as you work; the value of a move or extrude shows by
  the pointer; Ctrl+click selects the shortest path; Shift+R repeats the last
  command (extrude again, rotate again); Ctrl+Z while moving cancels the move;
  F3 lists your recent commands first; hovering a shelf tool explains it.
- **Hide (H)**: hide faces to reach the inside of a closed shape; Shift+H hides
  everything else, Alt+H shows them all again.
- **Live changes** (Object menu, or the side panel): a live mirror, repeat round
  or repeat in a row. Edit one half, or one slice of a lampshade, and the copies
  follow every edit; they show pale while you edit. "Keep the right half" and
  "Keep one slice" cut a shape down ready for them; "Apply" makes the copies
  real when you want to change them one by one.
- Statistics in the corner (with sizes), key hints in the status bar, N hides the side panel,
  and a quick-start card the first time.
- **Glass check**: bent faces (washed red), pieces too big for your largest
  sheet, tiny or sliver pieces, joints too sharp to solder, open rims, with
  *Make every face flat* and *Split bent faces into triangles* fixes.
- **Shapes and surfaces**: box, lantern, lampshade, pyramid, domes, ball, bell,
  vase; or a surface from a curve: turned (bell, cone, globe, tulip… with rows,
  sides, twist and caps), twisted / tapered, or geodesic. Add to the model or
  replace it.
- **Import and export**: OBJ and STL (inches, mm, cm or fit to 8"); flat areas
  made of triangles are joined back into single pieces.
- The flat pattern unfolds itself along the longest edges, avoiding overlaps;
  marked seams are always cut. `?` lists every key, F3 finds any command.

Simplified for now: mirror and repeat are one-off operations, not live
modifiers, and there is no sweep along a path.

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
view and its button aren't shown in Model, Sheets or Print. The "adjust last
operation" panel goes once you select something else (F9 brings it back).

Six samples show how a design is put together: three small panels, a round
suncatcher, a geometric prairie window, and *Mountain Lake*, a very large window.
Choosing Mountain Lake asks for your opening: 36 to 108 in each way, square or
arched at the top (6 × 4 ft unless you change it). The picture is arranged afresh
for the size, not stretched, so the pieces stay practical to cut, and it says so
if a size leaves places the Check step will flag. The 12 × 12 in glass it needs
is listed in your library as glass still to buy, and glass already there is left
alone; the shopping list says how many sheets to get. A
window that size needs building in sections with reinforcing bars.

- **Draw**: set the panel size and draw straight lines, curves, and Bézier paths
  with the Pen tool (click for a corner, drag for a smooth point). Line ends
  snap together. Gaps and loose lines are highlighted.
  - **Move lines**: drag a line, or a joint, with the Select tool. Lines that touch it
    stretch to follow, ends slide along the edge, and pieces keep their glass.
    Alt-drag pulls one line free; U (or *Disconnect*) opens a joint. Drag an end back
    onto a line to join it again. With symmetry on, matching lines do the
    same, and are split, curved and deleted together.
  - **Move pieces**: with the Select tool, press on a piece and drag it. The pieces
    round it stretch to fit, and longer lines are cut at its corners so only its own
    part moves. Double-click takes everything joined to it.
    Delete takes the piece out: its space goes to the background, or to the piece it
    shares most edge with, so no lead is left open.
  - **Snapping**: whatever is drawn or dragged catches on corners, crossings, line
    middles, lines, the panel's edge and centre, and lines up with other corners. A
    mark and a label say which. Hold Ctrl (⌘) to place something freely, or turn it off
    with *Snap on* below the panel.
  - **Select and arrange**: from the background, or with Shift, drag a box to the right to select the lines inside it, or
    to the left for every line it touches (Ctrl+A for all, Shift adds). Drag the
    frame's corners to resize and its top handle to turn, or type an angle, width or
    height; flip either way. Arrow keys nudge 1/16" (1/2" with Shift). Copy, cut,
    paste and duplicate (Ctrl+C, X, V, D) take the glass along, and work between
    projects and browser tabs. Pasted lines move freely until something else is selected.
  - **Background fill** (B): click a piece to fill it with diamonds, squares, bricks or
    rays, fitted round whatever is in it. The size is yours, a preview shows first, and
    the new pieces keep the glass. Neighbouring fills line up.
  - **Round corners**: select two lines that meet, or a whole shape, and swap the
    corners for curves of any radius.
  - **Exact sizes**: length and angle show by the pointer as you draw. Type a number
    while drawing (3 1/2, then Tab for the angle) to place the next point exactly, or
    type a selected line's length and angle. Measure (M) gives the distance between
    any two points.
  - **Parallel copy**: a second line an even distance from the first, on either side or
    both, or inside and outside a closed shape, for borders, stems and ribbons.
  - **My shapes**: keep any selected lines (and their glass) as a named shape and place
    it in any design, from the Shapes tool. They are saved in this browser and go into
    full backups.
  - **Lock** (K): locked lines turn grey and can't be moved, changed or deleted by hand,
    and other lines bend round them. Fixes you run from Check can still change them.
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
  - **Basic shapes** (S): square, rectangle, circle, oval, triangles, diamond,
    kite, parallelogram, trapezoid, pentagon, hexagon, octagon, half and quarter
    circles, arch, pointed oval, teardrop, star and cross. One click places a
    shape, to resize and turn beside your own saved ones.
  - **Letters & numbers** (S): type a name, date or house number and get block
    capitals to cut. The middles of A and O are pieces of their own, no piece has
    an inside corner, and lead can run out to the edges of the panel.
  - **Bevels, jewels & nuggets** (S): bought glass in standard sizes or your own,
    with the lead drawn to fit it. They get no template and use no sheet, and the
    shopping list counts them. Check says if the space stops matching the glass.
  - **Painted details** (D): thin lines for eyes, feathers and leaf veins. They
    print in grey on the pattern and templates without dividing the glass, and
    move with their piece. The 3D view doesn't show them.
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
  grain, price). Paint glass onto pieces and preview the panel lit from behind.
  *Show the solder* draws it finished, in silver, pewter, black, copper, brass,
  gold or any colour, on flat panels and in the 3D view. It asks what width of
  copper tape you use, and draws the solder lines (on screen and on the printed
  pattern) at the width that tape gives on 1/8 in glass. A second, smaller tape
  can go on just the pieces you choose, by clicking them or by size; the printed
  templates say which pieces those are. With symmetry on, matching pieces change
  together. Either tape can have a straight, wavy, scalloped, zigzag or deckled edge.
  *Colour ideas* shows several schemes from the glass you own side by side, and
  says where there isn't enough of a colour.
- **Check**: highlights the pieces that are hard to cut, and flags deep inside curves, thin necks, tiny pieces, sharp and inside
  corners, pieces with holes, curls, weak waists, long thin strips, small circles, complicated outlines, crowded joints,
  hinge lines and points, and pieces too big for any sheet you own,
  with suggested split lines.
  - **Redesign**: pieces whose shape is the problem are listed with what to change; Draw and Glass name them too.
  - **Stars** and plus signs: split into points in one step, with lines out from the tips so the background
    has no inside corners either.
  - **Small pieces**: pick a tiny or narrow piece to see its fixes on the panel:
    merge it into a neighbour (same glass first), or move a line just enough.
    Each fix is tried on the whole design first and offered only if it leaves
    fewer problems, no open lead and every piece in its glass. *Fix small pieces*
    does all the ones that change no colours, as one undo step.
  - **Relief lines**: an inside corner gets a line to the next lead or edge, in
    the direction that leaves two good pieces; one at a time or all at once.
  - **Limits for big panels**: above about 2 × 2 ft, Check suggests a larger
    smallest piece (1.25 sq in and 9/16" for 6 × 4 ft). Nothing changes unless
    you accept it. With symmetry on, all these fixes repeat at every match.
- **Seams**: copper foil or lead came. Cutting pieces shrink for the seam while
  the finished panel keeps its size.
  - **Size and weight** (flat panels): a rough weight for the panel, and a warning
    when it is over the size or weight limits you set. This is a rule of thumb,
    not an engineering check.
  - **Sections**: break a large panel into parts built one at a time, along lead
    that is already there (pick a line and the app follows the lead to the edges)
    or with a new straight line across or down. Pieces a new line cuts keep their
    glass. Each section has a name, its pieces, the glass it needs, and its own
    pages in Print (a build sheet, pattern and templates).
  - **Reinforcing bars**: draw, move and delete them; they show on the design and
    print on the pattern. A hinge line is no longer flagged when a bar runs along
    it, when a bar crosses it and is fixed to lead on both sides, or when it is a
    section break. Each section is checked as a panel of its own.
- **Sheets**: lays the pieces out on your actual sheets, following the grain, with
  cutting room. Shows what glass you're short of. "Record cut" updates your library
  and saves usable scraps. The layout is worked out in the background, one glass
  colour at a time, and a change only redoes the colours it affects.
  - **Shopping list**: sheets needed, owned and to buy for each colour, with a
    spare allowance and your own prices (optional). Print it, copy it or save it
    as CSV.
  - **Bigger sheets**: when pieces are too big for the glass you have, list a
    common bigger size (up to 24 × 24) beside it. Glass you've recorded isn't
    changed.
- **Print**: full-size numbered pattern and cut-apart templates, with alignment
  crosshairs and a 1 in test square on every page. Exports PDF and SVG.
  - **Home printer**: tiled over letter, legal, tabloid, A4 or A3.
  - **Print shop**: the pattern on one big sheet, or as overlapping strips for a
    24, 36 or 42 in roll (or any width). A PDF page can be at most 200 in long.
  - **Templates** are turned to pack closely, their grain arrows with them, and
    stay whole wherever they fit. They can go on different paper from the
    pattern, including a roll.
  - **Reversed**: the pattern, the templates or both can print as mirror images with
    readable numbers, for tracing onto the back of textured glass.
- **Build**: a checklist for the workbench. Tick pieces off as stencil applied, cut
  out, ground, copper taped (or leaded) and soldered, on the pattern or by number, and see what is left for
  each glass. A piece redrawn after it was ticked has to be made again.
- **Projects** (top left): open, duplicate, delete, start from one of the
  samples, and export or import project files and full backups.

## On a tablet or phone

Draw with a finger or stylus: drag to draw a line, use two fingers to move and
zoom, and use the buttons on the canvas for what Shift, Alt, Esc and Delete do on
a keyboard. Once a stylus is used, fingers only move the view, so a resting hand
draws nothing.

To use it with no internet, put the built app (`npm run build`, then the `dist`
folder) on any web host with an https address, open it once on the tablet, and add
it to the home screen. After that it opens offline. Projects stay on the device
they were made on: use Export backup to move them.

See [PLAN.md](PLAN.md) for the data model and algorithms.
