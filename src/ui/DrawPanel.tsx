import {
  addShapedBorder,
  insidePanel,
  outlineLines,
  outlinePath,
  panelOf,
  shapeParams,
  SHAPE_LABELS,
} from "../geometry/outline";
import type { PanelShape } from "../model/types";
import {
  flattenLine,
  isCurve,
  quadToCubic,
  splitLine,
} from "../geometry/bezier";
import { dist, lerp, perp, sub, norm, add, scale } from "../geometry/vec";
import type { LeadLine } from "../model/types";
import { fmtIn } from "../model/units";
import { usePieces } from "../store/analysis";
import { newLineId, useStore } from "../store/store";
import { InchInput } from "./InchInput";
import {
  addBorder,
  clipLinesToPanel,
  dedupeLines,
  refitLines,
  symmetricCopies,
  type BorderDesign,
  type ShapeKind,
  type SymmetryMode,
} from "../geometry/shapes";
import { useState } from "react";
import { takeFiles } from "./dropIn";

const lineLength = (l: LeadLine) => {
  const pts = flattenLine(l);
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
};

export function DrawPanel() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const snapGrid = useStore((s) => s.snapGrid);
  const gridSize = useStore((s) => s.gridSize);
  const showNumbers = useStore((s) => s.showNumbers);
  const { update, set, focusOn, deleteLines } = useStore.getState();
  const [scaleTo, setScaleTo] = useState<number | null>(null);
  const { pieces, gaps, looseEnds, dangling } = usePieces();
  const tool = useStore((s) => s.tool);
  const symmetry = useStore((s) => s.symmetry);

  const resize = (w: number, h: number, scaleLines: boolean) => {
    update((p) => {
      if (!scaleLines) {
        const from = panelOf(p.width, p.height, p.shape);
        const to = panelOf(w, h, p.shape);
        if (from.rect && to.rect) return { ...p, width: w, height: h };
        return {
          ...p,
          width: w,
          height: h,
          lines: refitLines(p.lines, from, to, newLineId),
          assignments: p.assignments.filter((a) => insidePanel(to, a.seed)),
        };
      }
      const sx = w / p.width;
      const sy = h / p.height;
      const f = <T extends { x: number; y: number } | undefined>(q: T): T =>
        q ? ({ x: q.x * sx, y: q.y * sy } as T) : q;
      const shape = p.shape && {
        ...p.shape,
        ...(p.shape.rise !== undefined ? { rise: p.shape.rise * sy } : {}),
        ...(p.shape.radius !== undefined
          ? { radius: p.shape.radius * Math.min(sx, sy) }
          : {}),
      };
      return {
        ...p,
        width: w,
        height: h,
        ...(shape ? { shape } : {}),
        lines: p.lines.map((l) => ({
          ...l,
          p0: f(l.p0),
          p1: f(l.p1),
          c1: f(l.c1),
          c2: f(l.c2),
        })),
        assignments: p.assignments.map((a) => ({ ...a, seed: f(a.seed) })),
      };
    });
  };

  const closeGap = (i: number) => {
    const g = gaps[i];
    update((p) => ({
      ...p,
      lines: p.lines.map((l) =>
        dist(l.p0, g.at) < 1e-6
          ? { ...l, p0: g.to }
          : dist(l.p1, g.at) < 1e-6
            ? { ...l, p1: g.to }
            : l,
      ),
    }));
  };

  const closeAllGaps = () => {
    update((p) => ({
      ...p,
      lines: p.lines.map((l) => {
        let nl = l;
        for (const g of gaps) {
          if (dist(nl.p0, g.at) < 1e-6) nl = { ...nl, p0: g.to };
          if (dist(nl.p1, g.at) < 1e-6) nl = { ...nl, p1: g.to };
        }
        return nl;
      }),
    }));
  };

  const sel = project.lines.filter((l) => selection.includes(l.id));
  const one = sel.length === 1 ? sel[0] : null;

  const toggleCurve = (l: LeadLine) => {
    update((p) => ({
      ...p,
      lines: p.lines.map((x) => {
        if (x.id !== l.id) return x;
        if (isCurve(x)) return { id: x.id, p0: x.p0, p1: x.p1 };
        const m = lerp(x.p0, x.p1, 0.5);
        const off = scale(perp(norm(sub(x.p1, x.p0))), dist(x.p0, x.p1) * 0.2);
        return { ...x, ...quadToCubic(x.p0, add(m, scale(off, 2)), x.p1) };
      }),
    }));
  };

  const split = (l: LeadLine) => {
    const [a, b] = splitLine(l, 0.5, newLineId(), newLineId());
    update((p) => ({
      ...p,
      lines: p.lines.flatMap((x) => (x.id === l.id ? [a, b] : [x])),
    }));
    set({ selection: [a.id, b.id] });
  };

  return (
    <div className="side-panel">
      <section>
        <h3>Panel shape & size</h3>
        <PanelShapePicker />
        <div className="row">
          <label>Width</label>
          <InchInput
            value={project.width}
            min={1}
            max={120}
            onChange={(w) => resize(w, project.height, false)}
          />
        </div>
        <div className="row">
          <label>Height</label>
          <InchInput
            value={project.height}
            min={1}
            max={120}
            onChange={(h) => resize(project.width, h, false)}
          />
        </div>
        <div className="row small">
          <button onClick={() => resize(project.height, project.width, false)}>
            Swap
          </button>
          <button
            title="Scale the drawing to a new size"
            onClick={() => setScaleTo(scaleTo === null ? project.width : null)}
          >
            Scale design…
          </button>
        </div>
        {scaleTo !== null && (
          <>
            <div className="row">
              <label>New width</label>
              <InchInput
                value={scaleTo}
                min={1}
                max={120}
                onChange={setScaleTo}
              />
            </div>
            <p className="hint">
              Height becomes {fmtIn((project.height * scaleTo) / project.width)}
              . Lines and glass scale with it.
            </p>
            <div className="row small">
              <button
                className="primary"
                onClick={() => {
                  resize(
                    scaleTo,
                    (project.height * scaleTo) / project.width,
                    true,
                  );
                  setScaleTo(null);
                }}
              >
                Scale
              </button>
              <button onClick={() => setScaleTo(null)}>Cancel</button>
            </div>
          </>
        )}
      </section>

      <section>
        <h3>Snapping & view</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={snapGrid}
            onChange={(e) => set({ snapGrid: e.target.checked })}
          />{" "}
          Snap to grid
        </label>
        {snapGrid && (
          <div className="row">
            <label>Grid</label>
            <InchInput
              value={gridSize}
              min={1 / 32}
              max={4}
              onChange={(v) => set({ gridSize: v })}
            />
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={showNumbers}
            onChange={(e) => set({ showNumbers: e.target.checked })}
          />{" "}
          Show piece numbers
        </label>
        <p className="hint">
          Line ends always snap to other ends, to lines and to the panel edge.
        </p>
      </section>

      {tool === "shape" && <ShapeOptions />}
      <SymmetrySection />
      <PicturesSection />
      <BorderSection />

      {one && (
        <section>
          <h3>Selected {isCurve(one) ? "curve" : "line"}</h3>
          <p className="stat">Length {fmtIn(lineLength(one))}</p>
          <div className="row small">
            <button onClick={() => toggleCurve(one)}>
              {isCurve(one) ? "Make straight" : "Make curve"}
            </button>
            <button onClick={() => split(one)}>Split</button>
            <button className="danger" onClick={() => deleteLines([one.id])}>
              Delete
            </button>
          </div>
        </section>
      )}
      {sel.length > 1 && (
        <section>
          <h3>{sel.length} lines selected</h3>
          <p className="hint">
            Drag any selected line to move them together. Shift-click adds or
            removes lines.
          </p>
          <button className="danger" onClick={() => deleteLines(selection)}>
            Delete
          </button>
        </section>
      )}
      {sel.length > 0 && symmetry.mode !== "off" && (
        <section>
          <button onClick={() => mirrorSelection(sel)}>
            Copy selection with symmetry
          </button>
          <p className="hint">
            Adds the symmetric copies of the selected lines, as if you had just
            drawn them.
          </p>
        </section>
      )}

      <section>
        <h3>Pieces</h3>
        <p className="stat big">{pieces.length}</p>
        <p className="hint">
          Every closed region is a piece, numbered top to bottom, left to right.
        </p>
        {gaps.length > 0 && (
          <div className="issue-group">
            <div className="issue-head bad">
              {gaps.length} gap{gaps.length > 1 ? "s" : ""}
              <button className="link" onClick={closeAllGaps}>
                Close all
              </button>
            </div>
            {gaps.map((g, i) => (
              <div className="issue" key={i}>
                <button
                  className="link"
                  onClick={() => focusOn(g.at.x, g.at.y)}
                >
                  Gap of {fmtIn(g.distance, 32)}
                </button>
                <button className="link" onClick={() => closeGap(i)}>
                  Close
                </button>
              </div>
            ))}
          </div>
        )}
        {looseEnds.length > 0 && (
          <div className="issue-group">
            <div className="issue-head warn">
              {looseEnds.length} dangling end{looseEnds.length > 1 ? "s" : ""}
            </div>
            {looseEnds.slice(0, 20).map((p, i) => (
              <div className="issue" key={i}>
                <button className="link" onClick={() => focusOn(p.x, p.y)}>
                  Loose end at {fmtIn(p.x)}, {fmtIn(p.y)}
                </button>
              </div>
            ))}
          </div>
        )}
        {gaps.length === 0 &&
          looseEnds.length === 0 &&
          dangling.length === 0 &&
          project.lines.length > 0 && (
            <p className="ok">All lines are closed. No gaps.</p>
          )}
      </section>
    </div>
  );
}

function mirrorSelection(sel: LeadLine[]) {
  const { update, symmetry, set } = useStore.getState();
  let added: string[] = [];
  update((p) => {
    const copies = symmetricCopies(
      sel,
      symmetry,
      p.width,
      p.height,
      p.lines,
      newLineId,
      panelOf(p.width, p.height, p.shape),
    );
    added = copies.map((c) => c.id);
    return { ...p, lines: [...p.lines, ...copies] };
  });
  set({ selection: [...sel.map((l) => l.id), ...added] });
}

const SHAPES: { id: ShapeKind; label: string; icon: string }[] = [
  { id: "rect", label: "Rectangle", icon: "M4 6h16v12H4z" },
  {
    id: "ellipse",
    label: "Ellipse",
    icon: "M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z",
  },
  { id: "polygon", label: "Polygon", icon: "M12 3l8 6-3 10H7L4 9z" },
  {
    id: "star",
    label: "Star",
    icon: "M12 3l2.6 6 6.4.6-4.9 4.2 1.5 6.2L12 16.8 6.4 20l1.5-6.2L3 9.6 9.4 9z",
  },
];

function ShapeOptions() {
  const shape = useStore((s) => s.shape);
  const { set } = useStore.getState();
  const setShape = (patch: Partial<typeof shape>) =>
    set({ shape: { ...shape, ...patch } });
  return (
    <section>
      <h3>Shape</h3>
      <div className="seg icons">
        {SHAPES.map((k) => (
          <button
            key={k.id}
            className={shape.kind === k.id ? "active" : ""}
            title={k.label}
            onClick={() => setShape({ kind: k.id })}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            >
              <path d={k.icon} />
            </svg>
          </button>
        ))}
      </div>
      {(shape.kind === "polygon" || shape.kind === "star") && (
        <div className="row">
          <label>{shape.kind === "star" ? "Points" : "Sides"}</label>
          <input
            type="number"
            min={3}
            max={24}
            value={shape.sides}
            onChange={(e) =>
              setShape({
                sides: Math.max(
                  3,
                  Math.min(24, Math.round(+e.target.value) || 3),
                ),
              })
            }
          />
        </div>
      )}
      {shape.kind === "star" && (
        <div className="row">
          <label>Point depth</label>
          <input
            type="range"
            min={0.2}
            max={0.85}
            step={0.05}
            value={1.05 - shape.innerRatio}
            onChange={(e) => setShape({ innerRatio: 1.05 - +e.target.value })}
          />
        </div>
      )}
      <p className="hint">
        Shapes join up with the lines they cross. Symmetry copies them too.
      </p>
    </section>
  );
}

const SYM_MODES: { id: SymmetryMode; label: string; title: string }[] = [
  { id: "off", label: "Off", title: "No symmetry" },
  { id: "mirror-x", label: "◧", title: "Mirror left and right" },
  { id: "mirror-y", label: "⬒", title: "Mirror top and bottom" },
  { id: "mirror-xy", label: "⊞", title: "Mirror four ways" },
  { id: "radial", label: "✳", title: "Rotate around the centre" },
];

function SymmetrySection() {
  const symmetry = useStore((s) => s.symmetry);
  const { set } = useStore.getState();
  const setSym = (patch: Partial<typeof symmetry>) =>
    set({ symmetry: { ...symmetry, ...patch } });
  return (
    <section>
      <h3>Symmetry</h3>
      <div className="seg">
        {SYM_MODES.map((m) => (
          <button
            key={m.id}
            className={symmetry.mode === m.id ? "active" : ""}
            title={m.title}
            onClick={() => setSym({ mode: m.id })}
          >
            {m.label}
          </button>
        ))}
      </div>
      {symmetry.mode === "radial" && (
        <>
          <div className="row">
            <label>Copies</label>
            <input
              type="number"
              min={2}
              max={36}
              value={symmetry.count}
              onChange={(e) =>
                setSym({
                  count: Math.max(
                    2,
                    Math.min(36, Math.round(+e.target.value) || 2),
                  ),
                })
              }
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={symmetry.mirror}
              onChange={(e) => setSym({ mirror: e.target.checked })}
            />{" "}
            Mirror each copy (kaleidoscope)
          </label>
        </>
      )}
      <p className="hint">
        {symmetry.mode === "off"
          ? "Turn on to repeat every line you draw around the centre of the panel."
          : "Every new line, curve and shape is repeated around the panel centre. Copies stop at the panel edge and lines drawn to the edge reach it in every copy."}
      </p>
    </section>
  );
}

function PicturesSection() {
  const traces = useStore((s) => s.project.traces) ?? [];
  const selectedTrace = useStore((s) => s.selectedTrace);
  const { update, set } = useStore.getState();
  const [msg, setMsg] = useState<string | null>(null);
  const patch = (id: string, ch: Partial<(typeof traces)[0]>, history = true) =>
    update(
      (p) => ({
        ...p,
        traces: (p.traces ?? []).map((t) =>
          t.id === id ? { ...t, ...ch } : t,
        ),
      }),
      history,
    );
  const move = (id: string, dir: -1 | 1) =>
    update((p) => {
      const list = [...(p.traces ?? [])];
      const i = list.findIndex((t) => t.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return p;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...p, traces: list };
    });
  return (
    <section>
      <h3>Pictures &amp; drawings</h3>
      <label className="button file">
        Add picture or drawing…
        <input
          type="file"
          accept="image/*,.svg"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) {
              set({ tool: "image" });
              void takeFiles(files).then(setMsg);
            }
          }}
        />
      </label>
      <p className="hint">
        Or drop files on the canvas, or paste. Pictures sit under your lines to
        trace over. An SVG drawing can be turned straight into lead lines.
      </p>
      {msg && <p className="warn-text">{msg}</p>}
      {traces.length > 0 && (
        <ul className="layer-list">
          {[...traces].reverse().map((t) => (
            <li
              key={t.id}
              className={t.id === selectedTrace ? "sel" : ""}
              onClick={() => set({ selectedTrace: t.id })}
            >
              <div className="layer-top">
                <img src={t.dataUrl} alt="" />
                <span className="layer-name" title={t.name}>
                  {t.name}
                </span>
                <button
                  className="icon-btn"
                  title={t.visible ? "Hide" : "Show"}
                  onClick={() => patch(t.id, { visible: !t.visible })}
                >
                  {t.visible ? "👁" : "◌"}
                </button>
                <button
                  className="icon-btn"
                  title={t.locked ? "Unlock" : "Lock in place"}
                  onClick={() => patch(t.id, { locked: !t.locked })}
                >
                  {t.locked ? "🔒" : "🔓"}
                </button>
              </div>
              {t.id === selectedTrace && (
                <div
                  className="layer-body"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="row">
                    <label>Opacity</label>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={t.opacity}
                      onChange={(e) =>
                        patch(t.id, { opacity: +e.target.value }, false)
                      }
                    />
                  </div>
                  <div className="row">
                    <label>Width</label>
                    <InchInput
                      value={t.width}
                      min={0.25}
                      onChange={(v) => patch(t.id, { width: v })}
                    />
                  </div>
                  <div className="row">
                    <label>X / Y</label>
                    <InchInput
                      value={t.x}
                      min={-500}
                      onChange={(v) => patch(t.id, { x: v })}
                    />
                    <InchInput
                      value={t.y}
                      min={-500}
                      onChange={(v) => patch(t.id, { y: v })}
                    />
                  </div>
                  <div className="row small">
                    <button
                      onClick={() =>
                        update((p) => ({
                          ...p,
                          traces: (p.traces ?? []).map((x) =>
                            x.id === t.id ? fitTrace(x, p.width, p.height) : x,
                          ),
                        }))
                      }
                    >
                      Fit panel
                    </button>
                    <button onClick={() => move(t.id, 1)} title="Bring forward">
                      ↑
                    </button>
                    <button onClick={() => move(t.id, -1)} title="Send back">
                      ↓
                    </button>
                    <button
                      onClick={() => set({ tool: "image" })}
                      disabled={t.locked}
                    >
                      Move
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        update((p) => ({
                          ...p,
                          traces: (p.traces ?? []).filter((x) => x.id !== t.id),
                        }));
                        set({ selectedTrace: null });
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function fitTrace<
  T extends { width: number; aspect: number; x: number; y: number },
>(t: T, W: number, H: number): T {
  const width = Math.min(W, H / t.aspect);
  return { ...t, width, x: (W - width) / 2, y: (H - width * t.aspect) / 2 };
}

function BorderSection() {
  const [width, setWidth] = useState(1);
  const [corners, setCorners] = useState<"square" | "mitre">("square");
  const [design, setDesign] = useState<BorderDesign>("fit");
  const [pieces, setPieces] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasLines = useStore((s) => s.project.lines.length > 0);
  const shapeKind = useStore((s) => s.project.shape?.kind ?? "rect");
  const curved =
    shapeKind === "oval" || shapeKind === "arch" || shapeKind === "gothic";
  const apply = () => {
    const { update, project } = useStore.getState();
    setErr(null);
    const panel = panelOf(project.width, project.height, project.shape);
    if (!panel.rect) {
      const r = addShapedBorder(
        panel,
        project.lines,
        width,
        design,
        pieces ?? undefined,
        newLineId,
        (ls, inner) => clipLinesToPanel(ls, inner, "inside", newLineId),
        dedupeLines,
      );
      if ("error" in r) return setErr(r.error);
      update((p) => {
        let assignments = p.assignments;
        if (r.map)
          assignments = assignments.map((a) => ({
            ...a,
            seed: r.map!(a.seed),
          }));
        else if (design === "clip")
          assignments = assignments.filter((a) => r.inside(a.seed));
        return { ...p, lines: r.lines, assignments };
      });
      return;
    }
    update((p) => {
      const r = addBorder(
        p.width,
        p.height,
        p.lines,
        width,
        corners,
        design,
        newLineId,
      );
      let assignments = p.assignments;
      // glass stays with its pieces: shrink seeds with the design, or drop seeds now in the band
      if (r.map)
        assignments = assignments.map((a) => ({ ...a, seed: r.map!(a.seed) }));
      else if (design === "clip")
        assignments = assignments.filter(
          (a) =>
            a.seed.x > r.inner.x0 &&
            a.seed.x < r.inner.x1 &&
            a.seed.y > r.inner.y0 &&
            a.seed.y < r.inner.y1,
        );
      return { ...p, lines: r.lines, assignments };
    });
  };
  return (
    <section>
      <h3>Border</h3>
      <div className="row">
        <label>Width</label>
        <InchInput value={width} min={0.25} max={6} onChange={setWidth} />
      </div>
      {curved && (
        <div className="row">
          <label title="How many pieces the curved part of the border is cut into">
            Pieces on curves
          </label>
          <input
            type="number"
            min={1}
            max={64}
            placeholder="auto"
            value={pieces ?? ""}
            onChange={(e) =>
              setPieces(
                e.target.value
                  ? Math.max(1, Math.round(+e.target.value))
                  : null,
              )
            }
          />
        </div>
      )}
      {shapeKind === "rect" && (
        <div className="row">
          <label>Corners</label>
          <div className="seg">
            <button
              className={corners === "square" ? "active" : ""}
              onClick={() => setCorners("square")}
            >
              Squares
            </button>
            <button
              className={corners === "mitre" ? "active" : ""}
              onClick={() => setCorners("mitre")}
            >
              Mitred
            </button>
          </div>
        </div>
      )}
      {hasLines && (
        <div className="radio-list">
          <label>
            <input
              type="radio"
              checked={design === "fit"}
              onChange={() => setDesign("fit")}
            />{" "}
            Shrink the design to fit inside
          </label>
          <label>
            <input
              type="radio"
              checked={design === "clip"}
              onChange={() => setDesign("clip")}
            />{" "}
            Cut the design off at the border
          </label>
          <label>
            <input
              type="radio"
              checked={design === "keep"}
              onChange={() => setDesign("keep")}
            />{" "}
            Leave lines crossing the border
          </label>
        </div>
      )}
      <button onClick={apply}>Add border</button>
      {err && <p className="warn-text">{err}</p>}
      <p className="hint">
        The panel stays the same size. Undo removes the border again.
      </p>
    </section>
  );
}

const SHAPE_KINDS: PanelShape["kind"][] = [
  "rect",
  "rounded",
  "oval",
  "arch",
  "gothic",
  "polygon",
];

/** Change the panel's outline; lines are stretched or cut to the new edge (undo restores them). */
function setShape(shape: PanelShape) {
  useStore.getState().update((p) => {
    const from = panelOf(p.width, p.height, p.shape);
    const to = panelOf(p.width, p.height, shape);
    const next = { ...p, shape: shape.kind === "rect" ? undefined : shape };
    if (from.rect && to.rect) return next;
    return {
      ...next,
      lines: refitLines(p.lines, from, to, newLineId),
      assignments: p.assignments.filter((a) => insidePanel(to, a.seed)),
    };
  });
}

function PanelShapePicker() {
  const project = useStore((s) => s.project);
  const { width: W, height: H } = project;
  const shape: PanelShape = project.shape ?? { kind: "rect" };
  const prm = shapeParams(W, H, shape);
  const icon = (kind: PanelShape["kind"]) => {
    const s = 18;
    return (
      <svg viewBox={`-1 -1 ${s + 2} ${s + 2}`} width="20" height="20">
        <path
          d={outlinePath(
            outlineLines(s, s, {
              kind,
              sides: shape.kind === "polygon" ? prm.sides : 8,
            }),
          )}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    );
  };
  return (
    <>
      <div className="seg icons shape-picker">
        {SHAPE_KINDS.map((k) => (
          <button
            key={k}
            title={SHAPE_LABELS[k]}
            aria-label={SHAPE_LABELS[k]}
            className={shape.kind === k ? "active" : ""}
            onClick={() => shape.kind !== k && setShape({ kind: k })}
          >
            {icon(k)}
          </button>
        ))}
      </div>
      {shape.kind === "rounded" && (
        <div className="row">
          <label>Corner radius</label>
          <InchInput
            value={prm.radius}
            min={0.25}
            max={Math.min(W, H) / 2}
            onChange={(v) => setShape({ ...shape, radius: v })}
          />
        </div>
      )}
      {(shape.kind === "arch" || shape.kind === "gothic") && (
        <div className="row">
          <label>Arch height</label>
          <InchInput
            value={prm.rise}
            min={shape.kind === "gothic" ? W / 2 : 0.5}
            max={H}
            onChange={(v) => setShape({ ...shape, rise: v })}
          />
        </div>
      )}
      {shape.kind === "polygon" && (
        <div className="row">
          <label>Sides</label>
          <input
            type="number"
            min={3}
            max={16}
            value={prm.sides}
            onChange={(e) =>
              setShape({
                ...shape,
                sides: Math.max(
                  3,
                  Math.min(16, Math.round(+e.target.value) || 3),
                ),
              })
            }
          />
        </div>
      )}
      {shape.kind === "oval" && Math.abs(W - H) > 1e-6 && (
        <div className="row small">
          <button
            onClick={() =>
              useStore
                .getState()
                .update((p) => ({
                  ...p,
                  height: p.width,
                  lines: refitLines(
                    p.lines,
                    panelOf(p.width, p.height, p.shape),
                    panelOf(p.width, p.width, p.shape),
                    newLineId,
                  ),
                }))
            }
          >
            Make it a circle
          </button>
        </div>
      )}
      {shape.kind !== "rect" && (
        <p className="hint">
          {SHAPE_LABELS[shape.kind]} inside a {fmtIn(W)} × {fmtIn(H)} box.{" "}
          {shape.kind === "polygon" && prm.sides === 4
            ? "Four sides make a diamond. "
            : ""}
          {shape.kind === "arch" && Math.abs(prm.rise - W / 2) < 1e-6
            ? "Arch height half the width makes a semicircle. "
            : ""}
          Lines are cut at the new edge; Undo brings them back.
        </p>
      )}
    </>
  );
}
