/** Opening a saved file (a project or a backup), from the Projects dialog or dropped anywhere on the window. */
import { uid } from '../model/defaults'
import { claimProjectId, ImportError, mergeGlass, parseImport } from '../model/fileFormat'
import { defaultWorkshop } from '../model/workshop'
import { flush, listProjects, openProject, saveLibrary, saveProject, saveWorkshop } from '../store/persist'
import { useStore } from '../store/store'

export const isProjectFile = (f: File) => f.type === 'application/json' || /\.json$/i.test(f.name)

const n = (k: number, one: string, many = one + 's') => `${k} ${k === 1 ? one : many}`

export type OpenResult = { text: string; bad?: boolean; opened?: boolean }

export async function openFile(file: File): Promise<OpenResult> {
  try {
    const res = parseImport(await file.text())
    await flush()
    const { library, setLibrary, project: current } = useStore.getState()
    const saved = new Map((await listProjects()).map((p) => [p.id, p]))
    if (res.kind === 'project') {
      const p = claimProjectId(res.project, new Set(saved.keys()))
      const lib = mergeGlass(library, res.glass)
      const added = lib.length - library.length
      setLibrary(() => lib)
      await saveLibrary(lib)
      await saveProject(p)
      await openProject(p)
      return { text: `Opened “${p.name}”${added ? ` and added its glass (${n(added, 'kind')}) to yours` : ''}.`, opened: true }
    }
    // restoring a backup: glass is merged (the backup wins); a project changed since the backup is kept, and the backup's one comes in as a copy
    let copies = 0
    for (const p of res.projects) {
      const mine = saved.get(p.id)
      if (mine && mine.updatedAt > p.updatedAt) {
        copies++
        await saveProject({ ...p, id: uid('prj_'), name: `${p.name} (from backup)` })
      } else await saveProject(p)
    }
    const byId = new Map(library.map((g) => [g.id, g]))
    for (const g of res.library) byId.set(g.id, g)
    const lib = [...byId.values()]
    setLibrary(() => lib)
    await saveLibrary(lib)
    // settings come in only where there are none yet: the ones here are for the tools at hand
    const mine = JSON.stringify(useStore.getState().workshop)
    const theirs = res.workshop && JSON.stringify(res.workshop)
    const fresh = mine === JSON.stringify(defaultWorkshop())
    if (res.workshop && fresh) {
      useStore.getState().setWorkshop(res.workshop)
      await saveWorkshop(res.workshop)
    }
    const cur = res.projects.find((p) => p.id === current.id)
    if (cur && cur.updatedAt > current.updatedAt) await openProject(cur)
    return {
      text: `Restored ${n(res.projects.length, 'project')} and ${n(res.library.length, 'kind')} of glass.${copies ? ` You had newer versions of ${copies}, so ${copies === 1 ? 'the older one is' : 'the older ones are'} marked “from backup”.` : ''}${theirs && theirs !== mine ? (fresh ? ' Your workshop settings came back too.' : ' Your workshop settings here were kept.') : ''}`,
    }
  } catch (e) {
    return { text: e instanceof ImportError ? e.message : `Couldn’t read that file: ${(e as Error).message}`, bad: true }
  }
}
