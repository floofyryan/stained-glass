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
  snap together. Load a photo to trace over. Gaps and loose lines are highlighted.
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
