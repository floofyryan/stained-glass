import { seamPlan } from '../geometry/seams'
import { DEFAULT_SOLDER } from '../model/solder'
import { useEffect, useMemo, useRef, useState } from 'react'
import { symmetryGuides } from '../geometry/shapes'
import { objectJoints } from '../geometry/assembly'
import { fmtIn } from '../model/units'
import { faceOfPoint } from '../geometry/camera3d'
import { usePieces } from '../store/analysis'
import { useReview } from '../store/problems'
import { useStore } from '../store/store'
import { Viewer3D, viewPieces, type ViewJump, type ViewName } from './Viewer3D'
import { designHint, designModes, DesignOptions, DesignToolbar, designKey, useDesignTool, type DesignMode } from './viewport/useDesignTool'

const VIEW_BUTTONS: { name: ViewName; label: string; key: string }[] = [
  { name: 'front', label: 'Front', key: '1' },
  { name: 'right', label: 'Side', key: '3' },
  { name: 'top', label: 'Top', key: '7' },
  { name: 'home', label: 'Fit', key: 'F' },
]

/** Floating 3D viewport for the object being designed, in its glass colours. */
export function ObjectView() {
  const object = useStore((s) => s.project.shape?.object)
  const open = useStore((s) => s.show3d)
  const library = useStore((s) => s.library)
  const hoverFace = useStore((s) => s.hoverFace)
  const pickedFace = useStore((s) => s.pickedFace)
  const set = useStore((s) => s.set)
  const { pieces, assigned } = usePieces()
  const [big, setBig] = useState(false)
  const docked = useStore((s) => s.dock3d)
  // Model has its own 3D view; Sheets and Print are about flat glass and paper
  const inModel = useStore((s) => s.mode === 'model' || s.mode === 'layout' || s.mode === 'print')
  // docked, the view fills the width of its pane
  const holder = useRef<HTMLDivElement>(null)
  const [paneSize, setPaneSize] = useState(360)
  useEffect(() => {
    const el = holder.current
    if (!el || !docked) return
    const ro = new ResizeObserver(() => setPaneSize(Math.max(200, Math.floor(Math.min(el.clientWidth, window.innerHeight * 0.6)))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [docked, object, open, inModel])
  const [fold, setFold] = useState(1)
  const [playing, setPlaying] = useState(false)
  const labels = useStore((s) => s.seamLetters)
  const setLabels = (v: boolean) => set({ seamLetters: v })
  const [view, setView] = useState<ViewJump | undefined>()
  const [mode, setMode] = useState<DesignMode>('orbit')
  const tool = useDesignTool(mode, () => setMode('orbit'))
  const lines = useStore((s) => s.project.lines)
  const copper = useStore((s) => s.project.copper)
  const fittings = useStore((s) => s.project.fittings)
  const accessories = useStore((s) => s.mode === 'accessories')
  const showSolder = useStore((s) => s.showSolder)
  const solder = useStore((s) => s.project.solder ?? DEFAULT_SOLDER)
  const seams = useStore((s) => s.project.seams)
  const plan = useMemo(() => seamPlan(pieces, assigned, seams), [pieces, assigned, seams])
  const metal = useMemo(() => (showSolder ? { color: solder, ...plan } : undefined), [showSolder, solder, plan])
  const vp = useMemo(() => {
    const lib = new Map(library.map((g) => [g.id, g]))
    return viewPieces(pieces, (id) => assigned.get(id)?.ready?.color ?? lib.get(assigned.get(id)?.glassId ?? '')?.color ?? null, plan.wider)
  }, [pieces, assigned, library, plan])

  // the flat drawing's mirror lines, where they fall on the object
  const symmetry = useStore((s) => (s.mode === 'draw' || s.mode === 'accessories' ? s.symmetry : null))
  const netW = useStore((s) => s.project.width)
  const netH = useStore((s) => s.project.height)
  const mirrors = useMemo(() => (symmetry ? symmetryGuides(symmetry, netW, netH).mirrors : undefined), [symmetry, netW, netH])

  // the problem being looked at, and its fix, on the object; turned to face you
  const { problem, change } = useReview()
  const marks = useMemo(() => {
    if (!problem) return undefined
    const s = problem.show
    const lines = [...(s.lines ?? []), ...(s.measure ? [{ p0: s.measure[0], p1: s.measure[1] }] : []), ...(s.corner ? [{ p0: s.corner[0], p1: s.corner[1] }, { p0: s.corner[1], p1: s.corner[2] }] : []), ...(s.area ? s.area.outer.map((p0, i, o) => ({ p0, p1: o[(i + 1) % o.length] })) : [])]
    // what is wrong goes over the fix, so both show where a line only grows
    return [...(problem.like ?? []).map((line) => ({ line, color: '#2f6fbf' })), ...(change?.come ?? []).map((line) => ({ line, color: '#1f9d4d' })), ...lines.map((line) => ({ line, color: '#c62f3e' }))]
  }, [problem, change])
  const problemFace = object && problem ? faceOfPoint(object, problem.at) : -1
  const shownKey = problem?.key
  useEffect(() => {
    if (problemFace >= 0) setView((v) => ({ face: problemFace, n: (v?.n ?? 0) + 1 }))
  }, [problemFace, shownKey])

  // glass is painted in the other steps, hardware added in this one
  useEffect(() => setMode((m) => (designModes().includes(m) ? m : 'orbit')), [accessories])

  // play: lay it flat, then fold it up
  const raf = useRef(0)
  useEffect(() => {
    if (!playing) return
    const start = performance.now()
    const run = (now: number) => {
      const s = (now - start) / 2600
      // 0→0.15 s: open to flat, hold, then fold up
      const f = s < 0.25 ? 1 - s / 0.25 : s < 0.4 ? 0 : Math.min(1, (s - 0.4) / 0.6)
      setFold(f * f * (3 - 2 * f))
      if (s < 1) raf.current = requestAnimationFrame(run)
      else setPlaying(false)
    }
    raf.current = requestAnimationFrame(run)
    return () => cancelAnimationFrame(raf.current)
  }, [playing])

  // a new object starts folded with nothing picked
  useEffect(() => {
    if (pickedFace !== null && (!object || pickedFace >= object.faces.length)) set({ pickedFace: null })
  }, [object, pickedFace, set])

  if (!object || !open || inModel) return null
  const face = pickedFace !== null ? object.faces[pickedFace] : null
  const faceJoints = face ? objectJoints(object).filter((j) => j.a === pickedFace || j.b === pickedFace) : []
  const seamCount = objectJoints(object).filter((j) => j.kind === 'seam').length
  return (
    <div className={`object-view ${big && !docked ? 'big' : ''} ${docked ? 'docked' : ''}`} role="region" aria-label="3D view">
      <div className="object-view-head">
        <span>3D view</span>
        <span className="head-actions">
          {!docked && (
            <button className="link" onClick={() => setBig(!big)}>
              {big ? 'Smaller' : 'Bigger'}
            </button>
          )}
          <button className="link" title={docked ? 'Float the 3D view over the layout' : 'Put the 3D view beside the layout'} onClick={() => {
              set({ dock3d: !docked })
              // the layout gets wider or narrower: fit it again once it has
              setTimeout(() => window.dispatchEvent(new Event('gs-fit')), 80)
            }}>
            {docked ? 'Float' : 'Side by side'}
          </button>
          <button className="link" aria-label="Close 3D view" onClick={() => set({ show3d: false })}>
            ✕
          </button>
        </span>
      </div>
      <div className="view-bar" role="toolbar" aria-label="Views">
        {VIEW_BUTTONS.map((b) => (
          <button key={b.name} title={`${b.label} view (${b.key} with the view focused)`} onClick={() => setView({ name: b.name, n: (view?.n ?? 0) + 1 })}>
            {b.label}
          </button>
        ))}
      </div>
      <DesignToolbar mode={mode} setMode={setMode} />
      <DesignOptions mode={mode} />
      <div className="viewer-holder" ref={holder} onKeyDown={(e) => designKey(e, setMode)}>
      <Viewer3D
        object={object}
        pieces={vp}
        lines={lines}
        copper={copper}
        fittings={fittings}
        mirrors={mirrors}
        marks={marks}
        metal={metal}
        tool={tool}
        spin={mode === 'orbit'}
        size={docked ? paneSize : big ? 440 : 260}
        fold={fold}
        seamLabels={labels && seamCount > 0}
        highlight={hoverFace}
        picked={pickedFace}
        onPick={(f) => set({ pickedFace: f })}
        onHover={(f) => set({ hoverFace: f })}
        view={view}
      />
      </div>
      <div className="fold-bar">
        <button className="icon-btn" aria-label={playing ? 'Stop' : 'Play: unfold and fold up'} title="Unfold and fold up" onClick={() => setPlaying(!playing)}>
          {playing ? '■' : '▶'}
        </button>
        <label className="fold-slider">
          <span>Flat</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={fold}
            aria-label="Fold: flat to folded up"
            onChange={(e) => {
              setPlaying(false)
              setFold(+e.target.value)
            }}
          />
          <span>Folded</span>
        </label>
      </div>
      {seamCount > 0 && (
        <label className="row small">
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />
          <span>Seam letters ({seamCount} {seamCount === 1 ? 'pair' : 'pairs'})</span>
        </label>
      )}
      {face ? (
        <div className="face-info">
          <div className="face-info-head">
            <strong>{face.name}</strong>
            <span className="head-actions">
              <button className="link" title="Look straight at this face (. with the view focused)" onClick={() => setView({ face: pickedFace!, n: (view?.n ?? 0) + 1 })}>
                Face on
              </button>
              <button className="link" onClick={() => set({ pickedFace: null })}>
                Clear
              </button>
            </span>
          </div>
          <ul>
            {faceJoints.map((j, k) => {
              const other = j.b === null ? null : object.faces[j.a === pickedFace ? j.b : j.a]
              return (
                <li key={k}>
                  {j.label && <span className="seam-chip">{j.label}</span>}
                  {other ? other.name : 'Open edge'} · {fmtIn(j.length, 16)}
                  {j.angle !== null && <> · {j.angle}°</>}
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <p className="hint">
          {designHint(mode)}
        </p>
      )}
    </div>
  )
}
