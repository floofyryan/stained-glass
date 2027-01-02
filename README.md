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

- **Object mode**: drag to turn the view, Shift-drag to slide it, scroll or
  pinch to zoom (while editing, turn it with Alt-drag or middle-drag); G / R / S move, turn and scale the whole object; draw
  lead, erase and paint glass straight onto the 3D surface (D / X / P).
- **Edit mode** (Tab): select corners, edges or faces (1 / 2 / 3), click,
  Shift-click, box-drag, Alt-click for a loop, A / Alt+A / Ctrl+I, L, Ctrl ±.
  G / R / S then X / Y / Z locks an axis and a typed number gives an exact
  value; hold Ctrl to snap, or choose what to snap to and turn about under
  *Moving* in the side panel. Extrude (E), inset (I), bevel (Ctrl+B), loop cut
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
  follow every edit; they show pale while you edit. A see-through pink sheet
  shows the plane a mirror flips across (the Mirror switch in Edit shape has one
  too). "Keep the right half" and
  "Keep one slice" cut a shape down ready for them; "Apply" makes the copies
  real when you want to change them one by one.
- Statistics in the corner (with sizes), key hints in the status bar, N hides the side panel,
  and a quick-start card the first time.
- **Glass check**: bent faces (washed red), pieces too big for your largest
  sheet, tiny or sliver pieces, joints too sharp to solder, open rims. It goes
  through them one at a time: the face or joint is shown on the object with what
  the fix would do (*Flatten it*, *Split it*, *Cut it in two*…), to accept or decline.
- **Shapes and surfaces**: box, lantern, lampshade, pyramid, domes, ball, bell,
  vase; or a surface from a curve: turned (bell, cone, globe, tulip… with rows,
  sides, twist and caps), twisted / tapered, or geodesic. Add to the model or
  replace it.
- **Import and export**: OBJ and STL (inches, mm, cm or fit to 8"); flat areas
  made of triangles are joined back into single pieces. Exports take the whole
  object, live copies included.
- The flat pattern unfolds itself along the longest edges, avoiding overlaps;
  marked seams are always cut. `?` lists every key, F3 finds any command.

Simplified for now: there is no sweep along a path.

## Settings: my workshop

The sliders button (top right, or **Ctrl+K** → *Settings*) opens a page for what you
have and what you can make with it. It is kept in this browser, apart from any
project, and goes into full backups. Restoring a backup brings it back only if you
haven't set anything up yet.

Used in every project:
- **Angle jigs**: tick the soldering jigs you have (30° to 150°, or add any angle), an
  adjustable one with its range, and how much play a fixed jig allows. Seams and the
  printed assembly sheet then say which jig holds each joint of a 3D object, and
  Model and the 3D object dialog warn about angles none of them fits.
- **Glass size limits**: the biggest piece you can cut (on top of what fits your
  sheets), the narrowest, and the smallest area.
- **Cutting, soldering and bench**: a ring, band or wire saw (deep inside curves and
  inside corners are then fine), the deepest inside curve without one, the tightest
  joint your iron reaches, the biggest flat panel, and the longest straight lead line.
- **Copper wire and tape**: the sizes you have; Accessories offers only those.
- **Printing**: paper, overlap and labels, the same as in Print.

What new projects start with: **seams** and **laying out sheets**. Each project can
change its own, and *Use these in it* brings them into the open one.

Changing a limit in Check makes it that project's own; *Go back to my workshop's*
undoes that.

## The tabs

The tabs are numbered steps (keys 1–7; 3D objects get a **Model** step first, so 1–8). Badges show what's left (open lead,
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
- Check: the list of hanging lines and gaps only when there are some.

Advanced settings (Check limits, Sheets cutting room, Print paper and labels)
start folded. Teaching hints go once they're no longer needed. The 3D view and
its button aren't shown in Model, Sheets or Print. The "adjust last
operation" panel goes once you select something else (F9 brings it back).

**Size boxes** take fractions or decimals (`1 1/2`, `0.75`, `3/16`). A size is
used when you press Enter or leave the box; Esc puts the old one back. One that
can't be read goes back to the last size, and one out of range moves to the
nearest that works, with a note either way.

**Phones and tablets**: the settings sit under the drawing on a small screen.
Tap or drag to draw, double-tap to stop a line, and use two fingers to zoom and
move.

- **Draw**: set the panel size and draw straight lines, curves and shapes. Line ends
  snap together, and a line that reaches another one is finished. Drawing back
  over a line adds nothing. Gaps and hanging lines are highlighted and listed. Resizing the
  panel refits the lines to the new edge.
  - **Panel shapes**: rectangle, rounded corners, oval or circle, round arch,
    pointed (gothic) arch, or a polygon (4 sides = diamond, 6, 8…). Everything
    (pieces, snapping, symmetry, borders, checks, printing) follows the outline.
  - **Custom shapes**: draw any closed outline (lines, curves, shapes or an imported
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
    hovering the layout lights the face in 3D. It sits beside the layout;
    *Float* puts it over the layout instead. On small screens it starts closed. The fold slider and ▶ unfold the object flat and fold it back up.
  - **Assembly**: edges that solder together but are apart in the layout get
    matching letters (on screen and on the printed pattern). The Seams step
    lists the angle each pair of panels meets at, and printing adds an
    assembly sheet. The object is designed laid flat, its faces joined by
    fold seams, so pieces, glass, checks, sheets and printing all work as for a
    panel. The 3D view shows it folded up in its glass colours. Symmetry *Faces* repeats lines and fixes on every face of the same
    shape, and a face's design can be copied to its matches.
  - **One problem at a time**: gaps, hanging lines and lines that break the
    symmetry are listed; click one (or *Review*) and the drawing moves to it, with
    what is wrong in red, how far out it is, and what the suggested fix would put
    there in green. *Accept* makes that one change, *Decline* leaves it as it is and
    asks no more (*Ask me again* brings it back), and ‹ › skip. Nothing is ever fixed
    all at once. With symmetry on, a fix to a gap or hanging line is also made in the
    matching places, and the card says so.
  - **Broken symmetry**: lines that don't match their partner glow, dashes show where
    a copy is missing, and the fixes are to move either line to match, add the copy,
    or take the odd one out.
  - **Shapes** (S): rectangles, ellipses, regular polygons and stars. Shift makes
    squares and circles; Alt draws from the centre.
  - **Symmetry**: mirror left/right, top/bottom, four ways, or repeat around the
    centre (with an optional kaleidoscope mirror). Every new line is copied, and
    lines drawn to the edge reach it in every copy. A glowing pink line shows
    where the design flips over, on the panel and on the 3D view; plain repeats
    get dashed lines instead, since nothing is flipped.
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
  grain). Pick a glass, then click the pieces to fill, or pick a piece first and
  then its glass. Preview the panel lit from behind.
- **Accessories** (optional): copper and hardware added to the finished glass. None of
  it divides a piece or changes what is cut.
  - **Copper** wire (12 to 22 gauge) or tape (1/8" to 1/2"), for veins, stems,
    outlines and scrolls. Draw with the **Pen** (P: click for a corner, drag for a
    smooth curve), straight lines, quick curves or shapes. The pen runs on over lead
    lines until you press Enter, and ends snap to lead, copper and the edge. Select
    copper to move or reshape it, or to change its material or size.
  - **Hinges & hardware** (A): hinges, clasps, hanging rings, hooks, ball feet, knobs
    and glass gems, each in the usual sizes. Click to add one, drag to move it. The
    ones that belong on an edge find it and turn to face out by themselves, and stay
    on it when the panel changes size. On a 3D object a hinge joins the two faces that
    meet there, and *Add hardware* in the 3D view puts one straight on the object.
  - Symmetry works as it does in Draw, and *Draw copper* in the 3D view lays it
    straight on the faces.
  - *What you need* adds up the length of each copper size and counts the hardware.
    It all shows on the glass, in 3D and, in brown at full size, on the printed
    pattern. It is saved, undone and resized with the rest of the design.
- **Text** (T, in Draw and in Accessories): type a name, date or number, then click
  where it goes. It lines up with the centre, and gets smaller if there isn't room.
  - In **Draw** it makes block letters out of pieces you can cut, joined to the design
    by a box or by a strip that runs on to the next lead. Letters 3" or taller pass
    every cutting check; smaller ones have tight curves. You can choose the letters'
    glass, and pieces they divide keep theirs.
  - In **Accessories** it is bent from copper wire or tape, joined-up or plain. A word
    is picked and moved as one.
  - Click its step in the timeline to change the words, size or place later.
- **Check**: flags hanging lines first: every line has to join another line or the
  edge (a fold counts, on a 3D object) at both ends. Each one is marked on the
  drawing with what is wrong (one end or neither end joined, or how far it
  sticks out past the last line it crosses). *Extend* carries it on to the next
  line; *Trim* or *Remove* takes away the part that holds nothing. Print warns
  about them too. It also flags deep inside curves, thin necks, tiny pieces, sharp and inside
  corners, islands, hinge lines and points, and pieces too big for any sheet you own,
  each marked on the drawing and gone through one at a time in the same way, with a
  line to split a piece or the neighbour to join it to. What can't be cut still
  counts after you decline its fix; warnings go quiet.
- Later warnings say which pieces they mean (no glass yet, too small once the seams
  are off, too big for the sheet); click a number to go to that piece.
- **Seams**: copper foil or lead came. Cutting pieces shrink for the seam while
  the finished panel keeps its size.
- **Sheets**: lays the pieces out on your actual sheets, following the grain, with
  cutting room. Shows what glass you're short of. *I've cut this glass…* takes the
  used sheets out of your library and saves usable scraps; the plan then stays as
  you cut it, and you can undo it if you recorded it by mistake.
- **Print**: full-size numbered pattern and cut-apart templates tiled over letter
  paper, with alignment crosshairs and a 1 in test square on every page. Blank
  pages are left out. Exports PDF and SVG.
- **Projects** (top left): open, duplicate, delete, start from one of three
  samples, and export or import project files and full backups. You can also drop
  a project file anywhere on the app to open it. Restoring a backup never replaces
  newer work: if the project here is newer, the backup's version comes in beside
  it, marked "from backup".

See [PLAN.md](PLAN.md) for the data model and algorithms.

## Credits

The wire lettering is made from the Hershey Fonts, originally created by Dr. A. V.
Hershey while working at the U. S. National Bureau of Standards. The format of the
font data in the distribution they were taken from was originally created by James
Hurt, Cognition, Inc., 900 Technology Park Drive, Billerica, MA 01821
(mit-eddie!ci-dandelion!hurt).
