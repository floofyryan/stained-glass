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
  the shape changes, and the assembly sheet lists what to buy. Hardware on the
  finished glass, and a flat panel's hangers, are in the Accessories step.
- **Where there's no glass** is hatched in red and labelled, and the count is by
  the size (View → *Mark places with no glass* turns the marks off). Glass with
  no colour chosen yet is pale blue.
- **Push/Pull** (Q or E, or drag the orange arrow): out adds, in cuts, past the
  far side cuts right through. The result shows live, with how many pieces of
  glass it makes and any problem it would cause. Tab changes between join, cut,
  intersect and a separate part; Ctrl keeps the seam; pointing at a face stops
  level with it; double-click repeats the last distance. A line pulls up into a
  ridge. Pulled on to another part, it stops at that part and the two become
  one, with no wall between (untick *Join parts it reaches* to keep them apart).
- **Pull an edge**: the same tool, on an edge. The glass on both sides follows;
  Tab changes between straight out, up or down, and level. Glass that could no
  longer lie flat is divided into flat pieces.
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
  outline into a round shape, mirror, repeat round or in a row. A repeat copies
  only the thing or the part picked, not what it sits on, and stays with the
  part it was made on; tick *Rolling* to carry on to the next part it reaches.
- **Parts moved together** say what they touch; tick *Join parts it touches* on
  the card to make them one.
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
    Ctrl or Alt, to go without (it is the same switch as in Draw). The flat Draw step snaps to centres and middles too, and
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
  follow every edit; they show pale while you edit. A see-through pink sheet
  shows the plane a mirror flips across (the Mirror switch in Edit shape has one
  too). "Keep the right half" and
  "Keep one slice" cut a shape down ready for them; "Apply" makes the copies
  real when you want to change them one by one.
- **Glass check**: bent faces (washed red), pieces too big for your largest
  sheet, tiny or sliver pieces, joints too sharp to solder, open rims. It goes
  through them one at a time: the face or joint is shown on the object with what
  the fix would do (*Flatten it*, *Split it*, *Cut it in two*…), to accept or decline.
- **Shapes and surfaces**: box, lantern, lampshade, pyramid, domes, ball, bell,
  vase; an empty floor to draw your own; or a surface from a curve: turned (bell, cone, globe, tulip… with rows,
  sides, twist and caps), twisted / tapered, or geodesic. Add to the model or
  replace it.
- **Import and export**: OBJ and STL (inches, mm, cm or fit to 8"); flat areas
  made of triangles are joined back into single pieces. Exports take the whole
  object, live copies included.
- The flat pattern unfolds itself along the longest edges, avoiding overlaps;
  marked seams are always cut.

Joining and cutting solids uses [Manifold](https://github.com/elalish/manifold)
(Apache 2.0), loaded only for 3D projects. There is no sweep along a path yet.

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
start folded. Teaching hints go once they're no longer needed. The floating 3D
view and its button aren't shown in Model, Sheets or Print.

Six samples show how a design is put together: three small panels, a round
suncatcher, a geometric prairie window, and *Mountain Lake*, a very large window.
Choosing Mountain Lake asks for your opening: 36 to 108 in each way, square or
arched at the top (6 × 4 ft unless you change it). The picture is arranged afresh
for the size, not stretched, so the pieces stay practical to cut, and it says so
if a size leaves places the Check step will flag. The 12 × 12 in glass it needs
is listed in your library as glass still to buy, and glass already there is left
alone; the shopping list says how many sheets to get. A
window that size needs building in sections with reinforcing bars.

**Size boxes** take fractions or decimals (`1 1/2`, `0.75`, `3/16`). A size is
used when you press Enter or leave the box; Esc puts the old one back. One that
can't be read goes back to the last size, and one out of range moves to the
nearest that works, with a note either way.

**Phones and tablets**: the settings sit under the drawing on a small screen.
Tap or drag to draw, double-tap to stop a line, and use two fingers to zoom and
move.

- **Draw**: set the panel size and draw straight lines, curves and shapes. Line ends
  snap together, and a line that reaches another one is finished. Drawing back
  over a line adds nothing. Gaps and hanging lines are highlighted and listed.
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
    middles, the centres of shapes and faces, lines, the panel's edge and centre, and lines up with other corners. A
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
  - **Shapes** (S): rectangles, ellipses, regular polygons and stars, and (folded away) the flowers,
    leaves and hearts of the 3D tools. Shift makes squares and circles; Alt draws from
    the centre.
  - **Ready-made shapes** (S, *Or click one to add it*): square, rectangle, circle, oval, triangles, diamond,
    kite, parallelogram, trapezoid, pentagon, hexagon, octagon, half and quarter
    circles, arch, pointed oval, teardrop, star and cross. One click places a
    shape, to resize and turn beside your own saved ones.
  - **Bevels, jewels & nuggets** (S): bought glass in standard sizes or your own,
    with the lead drawn to fit it. They get no template and use no sheet, and the
    shopping list counts them. Check says if the space stops matching the glass.
  - **Painted details** (D): thin lines for eyes, feathers and leaf veins. They
    print in grey on the pattern and templates without dividing the glass, and
    move with their piece. The 3D view doesn't show them.
  - **Symmetry**: mirror left/right, top/bottom, four ways, or repeat around the
    centre (with an optional kaleidoscope mirror). Every new line is copied, and
    lines drawn to the edge reach it in every copy. A glowing pink line shows
    where the design flips over, on the panel and on the 3D view; plain repeats
    get dashed lines instead, since nothing is flipped.
  - **Border**: add a border band with square or mitred corners, and shrink the
    design to fit inside, cut it off at the border, or leave it.
  - **A design from a picture**: drop, paste or choose a photo or drawing (or start
    with “From a picture” in Projects) and see it as pieces of glass. Choose how
    much detail to keep, from a few big pieces to lots of small ones, and drag or
    resize the picture on the panel. The lines are joined up, rings and pieces too
    big for your sheets are split, and each piece gets the closest colour from your
    own glass. A line drawing or colouring page gets its lead on the drawn lines.
    On a 3D object the picture can go on one face and every face like it, or over
    all of them. Nothing changes until you use it, one Undo takes it all back, and
    Check goes through anything still hard to cut, one at a time. Clear shapes work
    best; busy photos and faces need some tidying by hand. The picture never leaves
    your device.
  - **Pictures & drawings**: or trace over pictures yourself (as many as you like,
    each movable, resizable, fadeable and lockable with the Pictures tool, I).
    Drop an SVG drawing to turn its outlines straight into lead lines, sized to the
    panel, with nearly-touching ends joined.
- **Timeline** (along the bottom, as in a CAD program): every change is a step.
  Click a step to roll the design back to just after it; later steps stay,
  greyed, until you move forward again (or discard them). A change made while
  rolled back goes in at the marker and the later steps are replayed on top.
  Steps with settings (panel shape, border, 3D object sizes, shown in gold) can
  be edited, and everything after them is replayed: change an arch to an
  octagon after drawing on it, or make a lantern taller and its side designs
  stretch to fit. Steps can be deleted. Undo and redo step along the timeline,
  which is saved with the project. An undone step can be brought back until your
  next change in any step, which replaces it. Undo in the middle of a push/pull
  or a drawing takes that back first.
- **Glass**: keep a library of your sheets (photo, colour, type, size, quantity,
  grain, price). Pick a glass, then click the pieces to fill, or pick a piece first and
  then its glass. Preview the panel lit from behind.
  *Show the solder* draws it finished, in silver, pewter, black, copper, brass,
  gold or any colour, on flat panels and in the 3D view. It asks what width of
  copper tape you use, and draws the solder lines (on screen and on the printed
  pattern) at the width that tape gives on 1/8 in glass. A second, smaller tape
  can go on just the pieces you choose, by clicking them or by size; the printed
  templates say which pieces those are. With symmetry on, matching pieces change
  together. Either tape can have a straight, wavy, scalloped, zigzag or deckled edge.
  *Colour ideas* shows several schemes from the glass you own side by side, and
  says where there isn't enough of a colour.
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
  - **Hang it by the top**: on a flat panel, choose how many hangers and how far in
    from the sides. They are marked on the printed pattern and counted in *What you need*.
  - Symmetry works as it does in Draw, and *Draw copper* in the 3D view lays it
    straight on the faces.
  - *What you need* adds up the length of each copper size and counts the hardware.
    It all shows on the glass, in 3D and, in brown at full size, on the printed
    pattern. It is saved, undone and resized with the rest of the design.
- **Text** (T, in Draw and in Accessories): type a name, date or number, then click
  where it goes. It lines up with the centre, and gets smaller if there isn't room.
  - In **Draw** it makes block letters out of pieces you can cut, joined to the design
    by a box or by a strip that runs on to the next lead. Letters 3" or taller pass
    every cutting check; smaller ones have tight curves. You can choose the glass
    for the letters and for what is behind them, and pieces they divide keep theirs.
  - In **Accessories** it is bent from copper wire or tape, joined-up or plain. A word
    is picked and moved as one.
  - Click its step in the timeline to change the words, size or place later.
- **Check**: flags hanging lines first: every line has to join another line or the
  edge (a fold counts, on a 3D object) at both ends. Each one is marked on the
  drawing with what is wrong (one end or neither end joined, or how far it
  sticks out past the last line it crosses). *Extend* carries it on to the next
  line; *Trim* or *Remove* takes away the part that holds nothing. Print warns
  about them too. It also flags deep inside curves, thin necks, tiny pieces, sharp and inside
  corners, pieces with holes, curls, weak waists, long thin strips, small circles, complicated
  outlines, crowded joints, hinge lines and points, and pieces too big for any sheet you own,
  each marked on the drawing and gone through one at a time in the same way. What can't be cut still
  counts after you decline its fix; warnings go quiet.
  - **Small pieces**: merge it into a neighbour (same glass first), or move a line
    just enough. Each fix is tried on the whole design first and offered only if it
    leaves fewer problems, no open lead and every piece in its glass.
  - **Relief lines**: an inside corner gets a line to the next lead or edge, in
    the direction that leaves two good pieces.
  - **Stars** and plus signs: split into points, with lines out from the tips so the
    background has no inside corners either.
  - **Redesign**: where no line would help, it says what to change instead; Draw and
    Glass name those pieces too.
  - **Limits for big panels**: above about 2 × 2 ft, Check suggests a larger
    smallest piece (1.25 sq in and 9/16" for 6 × 4 ft). Nothing changes unless
    you accept it. With symmetry on, all these fixes repeat at every match.
- Later warnings say which pieces they mean (no glass yet, too small once the seams
  are off, too big for the sheet); click a number to go to that piece.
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
  cutting room. Shows what glass you're short of. *I've cut this glass…* takes the
  used sheets out of your library and saves usable scraps; the plan then stays as
  you cut it, and you can undo it if you recorded it by mistake. The layout is worked out in the background, one glass
  colour at a time, and a change only redoes the colours it affects.
  - **Shopping list**: sheets needed, owned and to buy for each colour, with a
    spare allowance and your own prices (optional). Print it, copy it or save it
    as CSV.
  - **Bigger sheets**: when pieces are too big for the glass you have, list a
    common bigger size (up to 24 × 24) beside it. Glass you've recorded isn't
    changed.
- **Print**: full-size numbered pattern and cut-apart templates, with alignment
  crosshairs and a 1 in test square on every page. Blank pages are left out. Exports PDF and SVG.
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
  samples, and export or import project files and full backups. You can also drop
  a project file anywhere on the app to open it. Restoring a backup never replaces
  newer work: if the project here is newer, the backup's version comes in beside
  it, marked "from backup".

## Themes and a second window

The button with two screens, top right, has both.

- **Themes**: Paper, Mist, Rose, Night, Blueprint, Workshop and High contrast, or
  match the computer. They change the app only, never the design or what prints.
- **Second window**: for a second monitor. Design in one window while the other
  shows the pieces on your glass sheets, the paper pattern, the design in colour or
  the build list. It keeps up as you draw, and changes made there come back as
  steps you can undo. Opening the app twice offers the same. The main window does
  all the saving, so the two never save over each other.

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

## Credits

The wire lettering is made from the Hershey Fonts, originally created by Dr. A. V.
Hershey while working at the U. S. National Bureau of Standards. The format of the
font data in the distribution they were taken from was originally created by James
Hurt, Cognition, Inc., 900 Technology Park Drive, Billerica, MA 01821
(mit-eddie!ci-dandelion!hurt).
