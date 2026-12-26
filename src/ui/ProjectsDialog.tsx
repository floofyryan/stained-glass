import { outlinePath, panelOf } from '../geometry/outline'
import { useEffect, useRef, useState } from 'react'
import { lineToSvgPath } from '../geometry/bezier'
import { newProject, uid } from '../model/defaults'
import { claimProjectId, exportBackup, exportProject, ImportError, mergeGlass, parseImport } from '../model/fileFormat'
import { SAMPLES } from '../model/samples'
import type { Project } from '../model/types'
import { formatFraction } from '../model/units'
import { deleteProject, flush, listProjects, loadTimeline, saveLibrary, saveProject } from '../store/persist'
import { useStore } from '../store/store'
import { InchInput } from './InchInput'
import { Modal } from './Modal'
import { ObjectDialog } from './ObjectDialog'
import { saveFileOrWarn } from './save'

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
  const [newKind, setNewKind] = useState<'flat' | '3d'>('flat')
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [newW, setNewW] = useState(12)
  const [newH, setNewH] = useState(16)
  const [newName, setNewName] = useState('')
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = async () => {
    await flush()
    setProjects(await listProjects())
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
  return (
    <Modal title="Projects" onClose={onClose} wide>
      <div className="proj-layout">
        <div className="proj-col">
          <h3>Your projects</h3>
          {projects === null && <div className="muted">Loading…</div>}
          {projects?.length === 0 && <div className="muted">Nothing saved yet.</div>}
          <ul className="proj-list">
            {projects?.map((p) => (
              <li key={p.id} className={p.id === current.id ? 'current' : ''}>
                <button className="proj-open" onClick={() => open(p)} title="Open">
                  <Thumb p={p} />
                </button>
                <div className="proj-info">
                  <strong>{p.name}</strong>
                  <span className="muted">
                    {formatFraction(p.width)} × {formatFraction(p.height)} in · {p.lines.length} lines · {when(p.updatedAt)}
                    {p.id === current.id ? ' · open now' : ''}
                  </span>
                  <div className="proj-actions">
                    <button onClick={() => open(p)}>Open</button>
                    <button onClick={() => duplicate(p)}>Duplicate</button>
                    <button onClick={() => downloadJson(`${safeName(p.name)}.glass.json`, exportProject(p, library))}>Export</button>
                    <button className="link danger" onClick={() => setConfirmDelete(p)}>
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="proj-col side">
          <h3>Start something new</h3>
          <div className="start-choice" role="radiogroup" aria-label="What to make">
            <button role="radio" aria-checked={newKind === 'flat'} className={newKind === 'flat' ? 'active' : ''} onClick={() => setNewKind('flat')}>
              <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M6 4h20v24H6zM6 14h20M16 4v10M11 14l5 14M21 14l-5 14" />
              </svg>
              <span>
                <strong>Flat panel</strong>
                <span>A window, suncatcher or panel of any shape</span>
              </span>
            </button>
            <button role="radio" aria-checked={newKind === '3d'} className={newKind === '3d' ? 'active' : ''} onClick={() => setNewKind('3d')}>
              <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                <path d="M16 3l11 6v14l-11 6-11-6V9zM16 15l11-6M16 15v14M16 15L5 9" />
              </svg>
              <span>
                <strong>3D object</strong>
                <span>Box, lantern, lampshade, terrarium, or your own shape</span>
              </span>
            </button>
          </div>
          {newKind === '3d' ? (
            <button className="primary wide gap-top-s" onClick={() => setObjOpen(true)}>
              Design the 3D object…
            </button>
          ) : (
          <>
          <label className="row">
            <span>Name</span>
            <input value={newName} placeholder="Untitled panel" onChange={(e) => setNewName(e.target.value)} />
          </label>
          <label className="row">
            <span>Width</span>
            <InchInput value={newW} min={1} max={120} onChange={setNewW} />
          </label>
          <label className="row">
            <span>Height</span>
            <InchInput value={newH} min={1} max={120} onChange={setNewH} />
          </label>
          <button className="primary wide" onClick={() => start(newProject(newName.trim() || 'Untitled panel', newW, newH))}>
            Create blank panel
          </button>
          <p className="hint">You can change its shape (arches, circles, your own outline) and size at any time.</p>
          </>
          )}

          <h3 className="gap-top">Start from a sample</h3>
          {SAMPLES.map((s) => {
            const p = s.make()
            return (
              <button key={p.name} className="sample-card" onClick={() => start(s.make())}>
                <Thumb p={p} size={56} />
                <span>
                  <strong>
                    {p.name.replace(/ \(.*\)$/, '')} <span className="level">{s.level}</span>
                  </strong>
                  <span className="muted">{s.blurb}</span>
                </span>
              </button>
            )
          })}

          <h3 className="gap-top">Backup</h3>
          <p className="hint">Projects and glass are saved in this browser automatically. Export a backup now and then, or to move to another computer.</p>
          <div className="btn-pair">
            <button onClick={async () => downloadJson(`glass-studio-backup-${new Date().toISOString().slice(0, 10)}.json`, exportBackup(await listProjects(), library))}>Export backup</button>
            <button onClick={() => fileRef.current?.click()}>Import file…</button>
          </div>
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
