/** Turn a picture into a design: see it as glass while you choose how much detail to keep. Nothing changes until you use it. */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { lineToSvgPath } from '../geometry/bezier'
import { faceAt } from '../geometry/object3d'
import { outlinePath, panelOf } from '../geometry/outline'
import { bbox, shapeToSvgPath } from '../geometry/polygon'
import { uid } from '../model/defaults'
import type { LeadLine, Object3D, PanelShape, Pt, TraceImage } from '../model/types'
import { formatFraction } from '../model/units'
import { Designer } from '../picture/ask'
import { facesLike, gridSize, type PictureDesign } from '../picture/design'
import { newLineId, useStore, type PendingPicture } from '../store/store'
import { addLayer, loadImage } from './dropIn'
import { Modal } from './Modal'

type Box = { x: number; y: number; w: number; h: number }
type Spot = { x: number; y: number; width: number }
type View = 'design' | 'both' | 'picture'

/** What you last chose for a picture, so opening it again carries on from there. */
type Choices = { detail: number; zoom: number; off: Pt; useGlass: boolean; splitBig: boolean; lines: boolean | null; face: number; match: boolean }
const remembered = new Map<string, Choices>()

const FEWEST = 5
/** From a few big pieces to as many as there's room for. */
const piecesFor = (detail: number, area: number, least: number) => {
  const most = Math.max(12, Math.min(260, area / (2.4 * least)))
  return Math.round(FEWEST * (most / FEWEST) ** (detail / 100))
}

/** The faces of a 3D object in sets that match: sides before tops and bottoms, then the biggest set first. */
const faceSets = (o: Object3D): number[][] => {
  const left = new Set(o.faces.keys())
  const out: number[][] = []
  for (const i of o.faces.keys()) {
    if (!left.has(i)) continue
    const set = facesLike(o, i)
    set.forEach((f) => left.delete(f))
    out.push(set)
  }
  const flat = (s: number[]) => +/bottom|top|base|lid/i.test(o.faces[s[0]].name)
  return out.sort((a, b) => flat(a) - flat(b) || b.length - a.length)
}

/** The panel's size turned to the picture's shape: the longest side stays as it is. */
export function sizeFor(aspect: number, long: number): { width: number; height: number } {
  const round = (v: number) => Math.max(1, Math.round(v * 2) / 2)
  return aspect > 1 ? { width: round(long / aspect), height: long } : { width: long, height: round(long * aspect) }
}

const midOf = (l: LeadLine): Pt => (l.c1 && l.c2 ? { x: (l.p0.x + 3 * l.c1.x + 3 * l.c2.x + l.p1.x) / 8, y: (l.p0.y + 3 * l.c1.y + 3 * l.c2.y + l.p1.y) / 8 } : { x: (l.p0.x + l.p1.x) / 2, y: (l.p0.y + l.p1.y) / 2 })
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`

export function PictureDialog({ pending }: { pending: PendingPicture }) {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const symmetry = useStore((s) => s.symmetry)
  const { set, update } = useStore.getState()
  const { checks, layout, shape } = project
  const object = shape?.object
  const sets = useMemo(() => (object ? faceSets(object) : []), [object])
  const owned = library.some((g) => g.quantity > 0)

  const [c, setC] = useState<Choices>(() => {
    const layer = pending.trace ? project.traces?.find((t) => t.id === pending.trace) : undefined
    const face = sets[0]?.length > 1 ? sets[0][0] : -1
    const start: Choices = { detail: 45, zoom: 1, off: { x: 0, y: 0 }, useGlass: true, splitBig: true, lines: null, face, match: false }
    const before = remembered.get(pending.dataUrl)
    if (before) return { ...before, face: object && (before.face < 0 || object.faces[before.face]) ? before.face : face }
    // a picture already on the panel stays where it was put
    if (layer && !object) {
      const fill = Math.max(project.width, project.height / layer.aspect)
      return { ...start, zoom: layer.width / fill, off: { x: layer.x + layer.width / 2 - project.width / 2, y: layer.y + (layer.width * layer.aspect) / 2 - project.height / 2 } }
    }
    return start
  })
  const put = (ch: Partial<Choices>) => setC((v) => ({ ...v, ...ch }))
  const [view, setView] = useState<View>('design')
  const [design, setDesign] = useState<PictureDesign | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const close = () => {
    remembered.set(pending.dataUrl, c)
    set({ pendingPicture: null })
  }

  // an empty plain panel can take the picture's shape
  const turned = sizeFor(pending.aspect, Math.max(project.width, project.height))
  const canMatch = !object && (shape?.kind ?? 'rect') === 'rect' && !project.lines.length && Math.abs(turned.height / turned.width - project.height / project.width) > 0.08 * (project.height / project.width)
  const width = canMatch && c.match ? turned.width : project.width
  const height = canMatch && c.match ? turned.height : project.height
  const face = object && c.face >= 0 ? c.face : undefined

  // where the picture goes: over the panel, or over one face
  const box: Box = useMemo(() => {
    if (face === undefined) return { x: 0, y: 0, w: width, h: height }
    const b = bbox(object!.faces[face].net)
    return { x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY }
  }, [face, object, width, height])
  const spot: Spot = useMemo(() => {
    const w = Math.max(box.w, box.h / pending.aspect) * c.zoom
    return { width: w, x: box.x + box.w / 2 + c.off.x - w / 2, y: box.y + box.h / 2 + c.off.y - (w * pending.aspect) / 2 }
  }, [box, c.zoom, c.off, pending.aspect])
  const fit = Math.min(box.w, box.h / pending.aspect) / Math.max(box.w, box.h / pending.aspect)
  const area = box.w * box.h

  // ---- making it -------------------------------------------------------------
  const image = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const designer = useRef<Designer | null>(null)
  useEffect(() => {
    let gone = false
    designer.current = new Designer()
    loadImage(pending.dataUrl).then(
      (img) => {
        if (gone) return
        image.current = img
        setReady(true)
      },
      () => !gone && setFailed(true),
    )
    return () => {
      gone = true
      designer.current?.stop()
    }
  }, [pending.dataUrl])

  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!ready || dragging) return
    const panel: { width: number; height: number; shape?: PanelShape } = { width, height, shape }
    // sliders send a stream of values: wait for a pause
    const t = setTimeout(() => {
      setBusy(true)
      designer.current?.ask({
        job: {
          key: JSON.stringify([spot, width, height, face, c.lines, checks.minWidth]),
          panel,
          minWidth: checks.minWidth,
          lines: c.lines ?? undefined,
          face,
          opts: { pieces: piecesFor(c.detail, area, checks.minArea), library, useGlass: c.useGlass && owned, splitBig: c.splitBig && owned, checks, layout },
        },
        pixels: () => pixels(image.current!, spot, pending.aspect, width, height, checks.minWidth),
        done: (a) => {
          setBusy(false)
          setFailed(!!a.error)
          if (a.design) setDesign(a.design)
        },
      })
    }, 120)
    return () => clearTimeout(t)
  }, [ready, dragging, spot, width, height, shape, face, area, c.detail, c.lines, c.useGlass, c.splitBig, owned, library, checks, layout, pending.aspect])

  // ---- using it --------------------------------------------------------------
  const covered = object && face !== undefined ? new Set(facesLike(object, face)) : null
  const replaced = covered ? project.lines.filter((l) => covered.has(faceAt(object!, midOf(l)))) : project.lines
  const use = () => {
    if (!design) return
    remembered.set(pending.dataUrl, c)
    update(
      (p) => {
        const gone = new Set(replaced.map((l) => l.id))
        const glass = covered ? p.assignments.filter((a) => !covered.has(faceAt(object!, a.seed))) : []
        // the picture stays as a hidden layer, to try again from or compare with
        const layer: TraceImage = { id: pending.trace ?? uid('img_'), name: pending.name || 'Picture', dataUrl: pending.dataUrl, ...spot, aspect: pending.aspect, opacity: 0.5, visible: false, locked: false }
        const traces = p.traces ?? []
        return {
          ...p,
          width,
          height,
          lines: [...p.lines.filter((l) => !gone.has(l.id)), ...design.lines.map((l) => ({ ...l, id: newLineId() }))],
          assignments: [...glass, ...design.assignments.map((a) => ({ ...a, id: uid('as_') }))],
          traces: traces.some((t) => t.id === layer.id) ? traces.map((t) => (t.id === layer.id ? { ...t, x: layer.x, y: layer.y, width: layer.width, visible: false } : t)) : [...traces, layer],
        }
      },
      { label: `Design from “${pending.name || 'picture'}”`, kind: 'picture' },
    )
    set({
      pendingPicture: null,
      selection: [],
      selectedTrace: null,
      tool: 'select',
      mode: 'draw',
      ...(uneven ? { symmetry: { ...symmetry, mode: 'off' as const } } : {}),
    })
    setTimeout(() => window.dispatchEvent(new Event('gs-fit')), 80)
    const look = design.issues.length
    window.dispatchEvent(
      new CustomEvent('gs-toast', { detail: `${n(design.pieces.length, 'piece')} ready. ${look ? `${look === 1 ? 'One place' : `${look} places`} may be hard to cut: Check takes you through ${look === 1 ? 'it' : 'them one at a time'}.` : 'All of them can be cut.'}` }),
    )
  }
  // a picture isn't the same on both sides, so symmetry would only complain
  const uneven = symmetry.mode !== 'off' && !(symmetry.mode === 'faces' && face !== undefined)
  const trace = () => {
    set({ pendingPicture: null, tool: 'image', mode: 'draw' })
    if (pending.trace) set({ selectedTrace: pending.trace })
    else addLayer(pending)
  }

  // ---- the preview -----------------------------------------------------------
  const panel = useMemo(() => panelOf(width, height, shape), [width, height, shape])
  const svg = useRef<SVGSVGElement>(null)
  const grab = useRef<{ x: number; y: number; off: Pt; per: number } | null>(null)
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button) return
    const r = svg.current!.getBoundingClientRect()
    grab.current = { x: e.clientX, y: e.clientY, off: c.off, per: (width + 2 * pad) / r.width }
    svg.current!.setPointerCapture(e.pointerId)
  }
  const drag = (e: PointerEvent<SVGSVGElement>) => {
    const g = grab.current
    if (!g) return
    if (!dragging && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return
    setDragging(true)
    put({ off: hold({ x: g.off.x + (e.clientX - g.x) * g.per, y: g.off.y + (e.clientY - g.y) * g.per }) })
  }
  const drop = () => {
    grab.current = null
    setDragging(false)
  }
  /** Keeps at least a corner of the picture on the panel. */
  const hold = (o: Pt): Pt => {
    const [mx, my] = [(box.w + spot.width) / 2 - 1, (box.h + spot.width * pending.aspect) / 2 - 1]
    return { x: Math.max(-mx, Math.min(mx, o.x)), y: Math.max(-my, Math.min(my, o.y)) }
  }
  const pad = Math.max(width, height) * 0.02
  const long = Math.max(width, height)
  const glass = useMemo(() => new Map(library.map((g) => [g.id, g.color])), [library])
  const show: View = dragging ? 'both' : view
  const fills = useMemo(() => design?.pieces.map((p, i) => ({ id: p.id, d: shapeToSvgPath(p.outer, p.holes), fill: glass.get(design.glass[i] ?? '') ?? design.colors[i] })) ?? [], [design, glass])
  const biggest = library.filter((g) => g.quantity > 0).reduce((a, g) => (g.width * g.height > a.w * a.h ? { w: g.width, h: g.height } : a), { w: 0, h: 0 })
  const moved = c.zoom !== 1 || c.off.x !== 0 || c.off.y !== 0

  return (
    <Modal title="Turn a picture into a design" onClose={close} wide>
      <div className="svg-import picture-import">
        <div className="svg-preview">
          <div className="seg" role="group" aria-label="What to show">
            {(['design', 'both', 'picture'] as View[]).map((v) => (
              <button key={v} className={view === v ? 'active' : ''} aria-pressed={view === v} onClick={() => setView(v)}>
                {v === 'design' ? 'Design' : v === 'both' ? 'Both' : 'Picture'}
              </button>
            ))}
          </div>
          <div className={`picture-stage ${busy ? 'busy' : ''}`}>
            <svg ref={svg} viewBox={`${-pad} ${-pad} ${width + 2 * pad} ${height + 2 * pad}`} style={{ aspectRatio: `${width + 2 * pad} / ${height + 2 * pad}` }} className={dragging ? 'dragging' : ''} onPointerDown={down} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} role="img" aria-label={design ? `Preview: ${n(design.pieces.length, 'piece')}` : 'Preview'}>
              <clipPath id="picture-clip">
                <path d={face === undefined ? outlinePath(panel.lines) : `M${object!.faces[face].net.map((q) => `${q.x} ${q.y}`).join('L')}Z`} />
              </clipPath>
              <path d={outlinePath(panel.lines)} fill="#fff" />
              {show !== 'design' && <image href={pending.dataUrl} x={spot.x} y={spot.y} width={spot.width} height={spot.width * pending.aspect} clipPath="url(#picture-clip)" preserveAspectRatio="none" />}
              {show === 'design' && fills.map((p) => <path key={p.id} d={p.d} fill={p.fill} fillRule="evenodd" />)}
              {covered && project.lines.filter((l) => !replaced.includes(l)).map((l) => <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#b9b2a5" strokeWidth={long / 260} />)}
              {show !== 'picture' && !dragging && design?.lines.map((l) => <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#24211e" strokeWidth={long / 200} strokeLinecap="round" />)}
              {panel.folds.map((l) => (
                <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#24211e" strokeWidth={long / 260} />
              ))}
              <path d={outlinePath(panel.lines)} fill="none" stroke="#24211e" strokeWidth={long / 130} strokeLinejoin="round" />
            </svg>
            {busy && !failed && <span className="picture-busy">Working it out…</span>}
          </div>
          <p className="picture-sum" role="status">
            {failed ? (
              <span className="warn-text">That picture couldn’t be turned into a design. Try another, or trace over it instead.</span>
            ) : design ? (
              <>
                <strong>{n(design.pieces.length, 'piece')}</strong>
                {design.issues.length > 0 ? ` · ${n(design.issues.length, 'place')} to check afterwards, one at a time` : ' · all of them can be cut'}
              </>
            ) : (
              'Looking at the picture…'
            )}
          </p>
        </div>
        <div className="svg-options">
          <h3>Detail</h3>
          <input type="range" min={0} max={100} step={5} value={c.detail} aria-label="Detail" onChange={(e) => put({ detail: +e.target.value })} />
          <div className="range-ends">
            <span>Few big pieces</span>
            <span>Lots of small ones</span>
          </div>
          {design?.spent && c.detail > 0 && <p className="hint">That’s every shape in this picture big enough to cut, so more detail won’t change it.</p>}

          <h3>Picture</h3>
          {sets.length > 0 && (
            <label className="row">
              <span>Put it on</span>
              <select value={c.face} onChange={(e) => put({ face: +e.target.value, off: { x: 0, y: 0 }, zoom: 1 })}>
                {sets.map((s) => (
                  <option key={s[0]} value={s[0]}>
                    {s.length > 1 ? `${object!.faces[s[0]].name} and the ${s.length - 1} like it` : object!.faces[s[0]].name}
                  </option>
                ))}
                <option value={-1}>All the faces, as one picture</option>
              </select>
            </label>
          )}
          <label className="row">
            <span>Size</span>
            <input type="range" min={Math.log(fit)} max={Math.log(4)} step={0.01} value={Math.log(Math.max(fit, c.zoom))} onChange={(e) => put({ zoom: Math.exp(+e.target.value) })} />
          </label>
          <p className="hint">
            Drag the picture to move it.{' '}
            {moved && (
              <button className="link" onClick={() => put({ zoom: 1, off: { x: 0, y: 0 } })}>
                Fill the {face === undefined ? 'panel' : 'face'} again
              </button>
            )}
          </p>
          {canMatch && (
            <label className="check">
              <input type="checkbox" checked={c.match} onChange={(e) => put({ match: e.target.checked, zoom: 1, off: { x: 0, y: 0 } })} /> Make the panel the picture’s shape ({formatFraction(turned.width)} × {formatFraction(turned.height)} in)
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={c.lines ?? design?.drawing ?? false} onChange={(e) => put({ lines: e.target.checked })} /> It’s a line drawing: put the lead on its lines
          </label>

          <h3>Glass</h3>
          {owned ? (
            <>
              <label className="check">
                <input type="checkbox" checked={c.useGlass} onChange={(e) => put({ useGlass: e.target.checked })} /> Pick the closest colours from my glass
              </label>
              <label className="check">
                <input type="checkbox" checked={c.splitBig} onChange={(e) => put({ splitBig: e.target.checked })} /> Split pieces too big for my sheets (up to {formatFraction(biggest.w)} × {formatFraction(biggest.h)} in)
              </label>
              {c.useGlass && !!design?.poor && <p className="hint">{design.poor === design.pieces.length ? 'You have no glass close to the picture’s colours' : `${n(design.poor, 'piece')} had no close colour in your glass`}, so {design.poor === 1 ? 'it uses' : 'they use'} the nearest there is. You can change any of them in Glass.</p>}
            </>
          ) : (
            <p className="hint">Add your sheets to My glass and this can pick the colours for you.</p>
          )}

          {(replaced.length > 0 || uneven) && (
            <p className="hint picture-note">
              {replaced.length > 0 && `This replaces the ${n(replaced.length, 'line')} already ${covered ? 'on those faces' : 'on the panel'}. Undo brings ${replaced.length === 1 ? 'it' : 'them'} back. `}
              {uneven && 'Symmetry will be switched off, as a picture isn’t the same on every side.'}
            </p>
          )}
          <div className="form-actions">
            <button onClick={trace}>Trace over it instead</button>
            <button className="primary" disabled={!design?.lines.length || busy || failed} onClick={use}>
              Use this design
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

/** The panel as the picture covers it, at the size it will be looked at. Bare parts are white. */
function pixels(img: HTMLImageElement, spot: Spot, aspect: number, width: number, height: number, minWidth: number): Uint8ClampedArray {
  const { w, h } = gridSize({ width, height }, minWidth)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, h)
  g.imageSmoothingQuality = 'high'
  const k = w / width
  g.drawImage(img, spot.x * k, spot.y * (h / height), spot.width * k, spot.width * aspect * (h / height))
  return g.getImageData(0, 0, w, h).data
}
