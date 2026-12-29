import { outlinePath, panelOf } from '../geometry/outline'
import { useEffect, useRef, useState } from 'react'
import { lineToSvgPath } from '../geometry/bezier'
import { newProject, uid } from '../model/defaults'
import { claimProjectId, exportBackup, exportProject, ImportError, mergeGlass, parseImport } from '../model/fileFormat'
import { SAMPLES, type Sample } from '../model/samples'
import type { GlassSheet, Project } from '../model/types'
import { formatFraction } from '../model/units'
import { stockGlass } from '../model/windowGlass'
import { deleteProject, flush, listProjects, loadTimeline, saveLibrary, saveProject, saveShapes } from '../store/persist'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { Modal } from './Modal'
import { ObjectDialog } from './ObjectDialog'
import { saveFileOrWarn } from './save'
import { WindowDialog } from './WindowDialog'

/** Common panel sizes: a suncatcher fits on one 6 × 4 sheet. */
const PRESETS: [string, number, number][] = [
  ['Suncatcher', 6, 6],
  ['Small panel', 8, 10],
  ['Window', 12, 16],
  ['Large', 18, 24],
]

/** The samples' pictures, drawn up once: a big design takes a moment. */
let previews: { sample: Sample; p: Project }[] | null = null
const samplePreviews = () => (previews ??= SAMPLES.map((sample) => ({ sample, p: sample.make() })))

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'glass-project'

const downloadJson = (name: string, data: unknown) => saveFileOrWarn(name, new Blob([JSON.stringify(data)], { type: 'application/json' }))

function Thumb({ p, size = 96 }: { p: Project; size?: number }) {
  const s = size / Math.max(p.width, p.height)
  return (
    <svg className="proj-thumb" width={size} height={size} viewBox={`${-(size / s - p.width) / 2} ${-(size / s - p.height) / 2} ${size / s} ${size / s}`}>
      <path d={outlinePath(panelOf(p.width, p.height, p.shape).lines)} fill="#f7f3ea" stroke="#2c2a28" strokeWidth={2 / s} />
      {p.lines.map((l) => (
        <path key={l.id} d={lineToSvgPath(l)} fill="none" stroke="#2c2a28" strokeWidth={1.2 / s} />
      ))}
    </svg>
  )
}

const when = (t: number) => {
  const d = new Date(t)
  const today = new Date()
  return d.toDateString() === today.toDateString() ? `today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : d.toLocaleDateString()
}

export function ProjectsDialog({ onClose }: { onClose: () => void }) {
  const current = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const { loadProject, setLibrary, set } = useStore.getState()
  const [objOpen, setObjOpen] = useState(false)
  const [fitOpen, setFitOpen] = useState(false)
  const [newKind, setNewKind] = useState<'flat' | null>(null)
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [newW, setNewW] = useState(12)
  const [newH, setNewH] = useState(16)
  const [newName, setNewName] = useState('')
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')

  const refresh = async () => {
    await flush()
    const ps = await listProjects()
    setProjects(ps)
    // a first visit opens the new-panel form; with projects saved, they come first
    if (!ps.length) setNewKind('flat')
  }
  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const open = async (p: Project) => {
    await flush()
    loadProject(p)
    await loadTimeline()
    set({ mode: p.shape?.object ? 'model' : 'draw', tool: 'select' })
    onClose()
  }
  const start = async (p: Project) => {
    await flush()
    await saveProject(p)
    loadProject(p)
    set({ mode: p.shape?.object ? 'model' : 'draw', tool: p.lines.length ? 'select' : 'line' })
    onClose()
  }
  /** open a new design with the glass it needs, leaving glass already in the library alone */
  const startWithGlass = async (p: Project, glass: GlassSheet[]) => {
    const { project, add } = stockGlass(p, glass, library)
    if (add.length) {
      const lib = mergeGlass(library, add)
      setLibrary(() => lib)
      await saveLibrary(lib)
    }
    await start(project)
  }
  const startSample = ({ make, glass, resizable }: Sample) => {
    if (resizable) setFitOpen(true)
    else void startWithGlass(make(), glass?.() ?? [])
  }
  const duplicate = async (p: Project) => {
    const now = Date.now()
    await saveProject({ ...structuredClone(p), id: uid('prj_'), name: `${p.name} copy`, createdAt: now, updatedAt: now })
    await refresh()
  }
  const remove = async (p: Project) => {
    await deleteProject(p.id)
    setConfirmDelete(null)
    if (p.id === current.id) {
      const rest = (await listProjects()).filter((q) => q.id !== p.id)
      loadProject(rest[0] ?? newProject())
    }
    setProjects(await listProjects())
  }

  const onFile = async (file: File) => {
    try {
      const res = parseImport(await file.text())
      const existing = new Set((await listProjects()).map((p) => p.id))
      if (res.kind === 'project') {
        const p = claimProjectId(res.project, existing)
        const lib = mergeGlass(library, res.glass)
        setLibrary(() => lib)
        await saveLibrary(lib)
        await saveProject(p)
        setMessage({ text: `Imported “${p.name}”${res.glass.length ? ` with ${res.glass.length} glass type(s)` : ''}.` })
      } else {
        // restoring a backup: projects with the same id are replaced, glass merged (backup wins)
        for (const p of res.projects) await saveProject(p)
        const shapes = new Map([...useStore.getState().motifs, ...(res.shapes ?? [])].map((m) => [m.id, m]))
        useStore.getState().set({ motifs: [...shapes.values()] })
        await saveShapes([...shapes.values()])
        const byId = new Map(library.map((g) => [g.id, g]))
        for (const g of res.library) byId.set(g.id, g)
        const lib = [...byId.values()]
        setLibrary(() => lib)
        await saveLibrary(lib)
        const cur = res.projects.find((p) => p.id === current.id)
        if (cur) loadProject(cur)
        setMessage({ text: `Restored ${res.projects.length} project(s) and ${res.library.length} glass entries.` })
      }
      setProjects(await listProjects())
    } catch (e) {
      setMessage({ text: e instanceof ImportError ? e.message : `Couldn't read that file: ${(e as Error).message}`, bad: true })
    }
  }

  if (objOpen)
    return (
      <ObjectDialog
        onClose={() => setObjOpen(false)}
        onCreate={(p) => {
          // new objects start with lines repeating on matching faces, and the 3D view open
          set({ symmetry: { ...useStore.getState().symmetry, mode: 'faces' }, show3d: true })
          void start(p)
        }}
      />
    )
  if (fitOpen) return <WindowDialog onClose={() => setFitOpen(false)} onCreate={(p, glass) => void startWithGlass(p, glass)} />
  const shown = (projects ?? []).filter((p) => !query.trim() || p.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => b.updatedAt - a.updatedAt)
  const yours = (
        <section>
          <div className="home-head">
            <h3>Your projects {projects && projects.length > 0 && <span className="muted">({projects.length})</span>}</h3>
            {projects && projects.length > 5 && <input className="home-search" type="search" placeholder="Find a project…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a project" />}
          </div>
          {projects === null && <div className="muted">Loading…</div>}
          {projects?.length === 0 && <div className="muted">Nothing saved yet. What you make is saved in this browser as you go.</div>}
          <ul className="home-projects">
            {shown.map((p) => (
              <li key={p.id} className={p.id === current.id ? 'current' : ''}>
                <button className="home-proj-open" onClick={() => (p.id === current.id ? onClose() : open(p))} title={p.id === current.id ? 'Back to it' : 'Open'}>
                  <Thumb p={p} size={110} />
                  {p.shape?.object && <span className="home-badge">3D</span>}
                  {p.id === current.id && <span className="home-badge now">Open now</span>}
                </button>
                <strong title={p.name}>{p.name}</strong>
                <span className="muted small">
                  {formatFraction(p.width)} × {formatFraction(p.height)} in · {when(p.updatedAt)}
                </span>
                <div className="home-proj-actions">
                  <button className="link" onClick={() => duplicate(p)}>
                    Duplicate
                  </button>
                  <button className="link" onClick={() => downloadJson(`${safeName(p.name)}.glass.json`, exportProject(p, library))}>
                    Export
                  </button>
                  <button className="link danger" onClick={() => setConfirmDelete(p)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
  )
  return (
    <Modal title="Projects" onClose={onClose} wide>
      <div className="home">
        {!!projects?.length && yours}
        <section>
          <h3>Start something new</h3>
          <div className="home-start">
            <button className={`home-tile ${newKind === 'flat' ? 'active' : ''}`} aria-pressed={newKind === 'flat'} onClick={() => setNewKind('flat')}>
              <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M6 4h20v24H6zM6 14h20M16 4v10M11 14l5 14M21 14l-5 14" />
              </svg>
              <strong>Flat panel</strong>
              <span>A window, suncatcher or panel of any shape</span>
            </button>
            <button className="home-tile" onClick={() => setObjOpen(true)}>
              <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                <path d="M16 3l11 6v14l-11 6-11-6V9zM16 15l11-6M16 15v14M16 15L5 9" />
              </svg>
              <strong>3D object</strong>
              <span>Box, lantern, lampshade, terrarium, or your own shape</span>
            </button>
            <button className="home-tile" onClick={() => fileRef.current?.click()}>
              <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                <path d="M8 4h11l6 6v18H8zM19 4v6h6M16 14v9M12 19l4 4 4-4" />
              </svg>
              <strong>Open a file</strong>
              <span>A project or backup you exported</span>
            </button>
          </div>
          {newKind === 'flat' && (
            <div className="home-flat">
              <div className="home-presets" role="group" aria-label="Common sizes">
                {PRESETS.map(([label, w, h]) => (
                  <button key={label} className={newW === w && newH === h ? 'active' : ''} onClick={() => (setNewW(w), setNewH(h))}>
                    <span className="preset-box" style={{ width: 22 * (w / Math.max(w, h)), height: 22 * (h / Math.max(w, h)) }} />
                    <span>
                      {label}
                      <small>
                        {w} × {h} in
                      </small>
                    </span>
                  </button>
                ))}
              </div>
              <div className="home-flat-form">
                <label>
                  <span>Name</span>
                  <input value={newName} placeholder="Untitled panel" onChange={(e) => setNewName(e.target.value)} />
                </label>
                <label>
                  <span>Width</span>
                  <InchInput value={newW} min={1} max={120} onChange={setNewW} />
                </label>
                <label>
                  <span>Height</span>
                  <InchInput value={newH} min={1} max={120} onChange={setNewH} />
                </label>
                <button className="primary" onClick={() => start(newProject(newName.trim() || 'Untitled panel', newW, newH))}>
                  Create panel →
                </button>
              </div>
              <p className="hint">Arches, circles and your own outlines are in Draw › Panel shape. You can change the size at any time.</p>
            </div>
          )}
        </section>

        <section>
          <h3>Or start from a sample</h3>
          <div className="home-samples">
            {samplePreviews().map(({ sample, p }) => (
              <button key={p.name} className="home-sample" onClick={() => startSample(sample)}>
                <Thumb p={p} size={84} />
                <span>
                  <strong>{p.name.replace(/ \(.*\)$/, '')}</strong>
                  <span className="level">{sample.level}</span>
                  <span className="muted">{sample.blurb}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        {!projects?.length && yours}
        <section className="home-backup">
          <span className="hint">Everything is saved in this browser automatically. Export a backup now and then, or to move to another computer.</span>
          <button onClick={async () => downloadJson(`glass-studio-backup-${new Date().toISOString().slice(0, 10)}.json`, exportBackup(await listProjects(), library, useStore.getState().motifs))}>Export backup</button>
        </section>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onFile(f)
          }}
        />
        {message && <p className={message.bad ? 'warn-text' : 'ok-note'}>{message.text}</p>}
      </div>
      {confirmDelete && (
        <Modal title="Delete project?" onClose={() => setConfirmDelete(null)}>
          <p>
            Delete “{confirmDelete.name}” from this browser? This can't be undone unless you have exported it.
          </p>
          <div className="form-actions">
            <button onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="primary danger-btn" onClick={() => remove(confirmDelete)}>
              Delete
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
