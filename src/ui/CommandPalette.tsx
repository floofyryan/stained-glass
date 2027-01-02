/**
 * Ctrl+K: one search box for the whole app. Go to a step, pick a tool, open a
 * recent project, or (in Model) run any modelling command.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { FITTING_KINDS, FITTINGS } from '../geometry/fittings'
import type { Project } from '../model/types'
import { listProjects, openProject } from '../store/persist'
import { useModel } from '../store/model'
import { useStore, type AccessoryTool, type Mode, type SettingsPart, type Tool } from '../store/store'
import { OPERATORS } from './model/operators'
import { STEP_LABELS, stepsFor } from './workflow'

type Cmd = { id: string; label: string; group: string; key?: string; words?: string; run: () => void }

const TOOL_NAMES: [Tool, string, string][] = [
  ['select', 'Select & edit', 'V'],
  ['line', 'Straight line', 'L'],
  ['curve', 'Quick curve', 'C'],
  ['shape', 'Shapes', 'S'],
  ['text', 'Text', 'T'],
  ['image', 'Pictures', 'I'],
  ['pan', 'Pan', 'H'],
]

const ACCESSORY_NAMES: [AccessoryTool, string, string][] = [
  ['pen', 'Pen', 'P'],
  ['line', 'Straight line', 'L'],
  ['curve', 'Quick curve', 'C'],
  ['shape', 'Shapes', 'S'],
  ['text', 'Text', 'T'],
  ['fitting', 'Hardware', 'A'],
]

const SETTINGS: [SettingsPart, string, string][] = [
  ['top', 'Settings…', 'my workshop options preferences tools'],
  ['jigs', 'Settings: angle jigs', 'soldering joint degrees'],
  ['sizes', 'Settings: glass size limits', 'biggest smallest piece maximum minimum'],
  ['tools', 'Settings: cutting, soldering and bench', 'ring saw iron tools panel'],
  ['copper', 'Settings: copper wire and tape', 'gauge sizes'],
  ['print', 'Settings: printing', 'paper overlap labels'],
  ['seams', 'Settings: seams for new projects', 'foil came default'],
  ['sheets', 'Settings: laying out sheets for new projects', 'cutting room scrap default'],
]

const STEP_WORDS: Record<Mode, string> = {
  model: 'shape 3d mesh blender',
  draw: 'lines lead pieces',
  glass: 'colour color fill',
  accessories: 'copper wire tape overlay decoration pen hinges hooks rings hanging clasp feet knobs gems hardware fittings',
  check: 'cuttability problems issues',
  seams: 'foil lead width',
  layout: 'sheets nest cut',
  print: 'pdf pattern templates',
}

export function CommandPalette({ onClose, onLibrary }: { onClose: () => void; onLibrary: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const [projects, setProjects] = useState<Project[]>([])
  const input = useRef<HTMLInputElement>(null)
  const st = useStore()
  const md = useModel()
  useEffect(() => {
    input.current?.focus()
    void listProjects().then((ps) => setProjects(ps.sort((a, b) => b.updatedAt - a.updatedAt)))
  }, [])

  const cmds = useMemo<Cmd[]>(() => {
    const set = useStore.getState().set
    const is3d = !!st.project.shape?.object
    const out: Cmd[] = []
    stepsFor(is3d).forEach((m, k) => out.push({ id: `step-${m}`, label: `Go to ${STEP_LABELS[m]}`, group: 'Step', key: String(k + 1), words: STEP_WORDS[m], run: () => set({ mode: m, selectedPiece: null }) }))
    for (const [t, name, key] of TOOL_NAMES) out.push({ id: `tool-${t}`, label: `${name} tool`, group: 'Draw', key, words: t === 'text' ? 'letters numbers name date write' : undefined, run: () => set({ mode: 'draw', tool: t }) })
    for (const [t, name, key] of ACCESSORY_NAMES) out.push({ id: `accessory-${t}`, label: `${name} tool`, group: 'Accessories', key, words: t === 'fitting' ? 'fittings' : `copper wire tape ${t === 'text' ? 'letters numbers name date write' : 'bézier bezier'}`, run: () => set({ mode: 'accessories', accessoryTool: t }) })
    for (const k of FITTING_KINDS) out.push({ id: `fitting-${k}`, label: `Add a ${FITTINGS[k].label.toLowerCase()}`, group: 'Accessories', words: `hardware ${FITTINGS[k].many}`, run: () => set({ mode: 'accessories', accessoryTool: 'fitting', selection: [], fitting: { ...useStore.getState().fitting, kind: k } }) })
    out.push(
      { id: 'projects', label: 'Projects…', group: 'App', words: 'new open sample backup import', run: () => set({ projectsOpen: true }) },
      { id: 'library', label: 'My glass…', group: 'App', words: 'library sheets colours', run: onLibrary },
      ...SETTINGS.map(([id, label, words]) => ({ id: `settings-${id}`, label, group: 'App', words, run: () => set({ settingsAt: id }) })),
      { id: 'undo', label: 'Undo', group: 'App', key: 'Ctrl Z', run: () => useStore.getState().undo() },
      { id: 'redo', label: 'Redo', group: 'App', key: 'Ctrl Shift Z', run: () => useStore.getState().redo() },
      { id: 'fit', label: 'Fit to screen', group: 'View', key: 'F', run: () => window.dispatchEvent(new Event('gs-fit')) },
    )
    if (is3d) out.push({ id: '3d', label: st.show3d ? 'Hide the 3D view' : 'Show the 3D view', group: 'View', run: () => set({ show3d: !useStore.getState().show3d }) })
    if (st.mode === 'model' && !st.settingsAt) for (const o of OPERATORS) if (md.edit || !o.edit) out.push({ id: `op-${o.id}`, label: o.label, group: `Model · ${o.group}`, key: o.key, words: o.hint, run: o.run })
    for (const p of projects.slice(0, 12))
      if (p.id !== st.project.id)
        out.push({
          id: `prj-${p.id}`,
          label: `Open “${p.name}”`,
          group: 'Project',
          run: () => void openProject(p),
        })
    return out
  }, [st.project, st.mode, st.show3d, st.settingsAt, md.edit, projects, onLibrary])

  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return cmds.filter((c) => c.group === 'Step' || c.group === 'Project').slice(0, 14)
    const hay = (c: Cmd) => `${c.label} ${c.group} ${c.words ?? ''}`.toLowerCase()
    const score = (c: Cmd) => (c.label.toLowerCase().startsWith(words[0]) ? 0 : c.label.toLowerCase().includes(words[0]) ? 1 : 2)
    return cmds.filter((c) => words.every((w) => hay(c).includes(w))).sort((a, b) => score(a) - score(b)).slice(0, 14)
  }, [q, cmds])

  const run = (k: number) => {
    const c = list[k]
    if (!c) return
    onClose()
    c.run()
  }
  return (
    <div className="cmdk-backdrop" onMouseDown={onClose}>
      <div className="cmdk" role="dialog" aria-label="Search everything" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          value={q}
          placeholder="Go to a step, pick a tool, open a project, run a command…"
          aria-label="Search everything"
          onChange={(e) => {
            setQ(e.target.value)
            setI(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') setI(Math.min(list.length - 1, i + 1))
            else if (e.key === 'ArrowUp') setI(Math.max(0, i - 1))
            else if (e.key === 'Enter') run(i)
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        <ul role="listbox">
          {list.map((c, k) => (
            <li key={c.id} role="option" aria-selected={k === i} className={k === i ? 'active' : ''} onMouseEnter={() => setI(k)} onClick={() => run(k)}>
              <span>{c.label}</span>
              <span className="muted">
                {c.group}
                {c.key && <kbd>{c.key}</kbd>}
              </span>
            </li>
          ))}
          {!list.length && <li className="muted">Nothing matches “{q}”.</li>}
        </ul>
        <div className="cmdk-foot muted">↑↓ to choose · Enter to go · Esc to close</div>
      </div>
    </div>
  )
}
