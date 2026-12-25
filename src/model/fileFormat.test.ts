import { describe, expect, it } from 'vitest'
import { starterLibrary } from './defaults'
import { claimProjectId, exportBackup, exportProject, ImportError, mergeGlass, parseImport } from './fileFormat'
import { SAMPLES } from './samples'

describe('project files', () => {
  it('round-trips a project with the glass it uses', () => {
    const lib = starterLibrary()
    const p = SAMPLES[1].make()
    const file = exportProject(p, lib)
    const used = new Set(p.assignments.map((a) => a.glassId))
    expect(file.glass.map((g) => g.id).sort()).toEqual(lib.filter((g) => used.has(g.id)).map((g) => g.id).sort())
    const back = parseImport(JSON.stringify(file))
    expect(back.kind).toBe('project')
    if (back.kind !== 'project') return
    expect(back.project).toEqual(p)
    expect(back.glass).toEqual(file.glass)
  })

  it('round-trips a full backup', () => {
    const lib = starterLibrary()
    lib.push({ ...lib[1], id: 'scrap1', isScrap: true, parentId: lib[1].id, width: 2, height: 3.5, quantity: 1, notes: 'n' })
    const projects = SAMPLES.map((s) => s.make())
    const back = parseImport(JSON.stringify(exportBackup(projects, lib)))
    expect(back).toEqual({ kind: 'backup', projects, library: lib })
  })

  it('fills in missing settings and drops broken entries', () => {
    const back = parseImport(JSON.stringify({ width: 10, height: 8, lines: [{ p0: { x: 0, y: 1 }, p1: { x: 10, y: 1 } }, { p0: { x: 'a' } }, null], assignments: [{ seed: { x: 1, y: 1 }, glassId: 'g' }, {}] }))
    if (back.kind !== 'project') throw new Error()
    expect(back.project.lines).toHaveLength(1)
    expect(back.project.assignments).toHaveLength(1)
    expect(back.project.seams.method).toBe('foil')
    expect(back.project.layout.cuttingRoom).toBeCloseTo(1 / 8)
    expect(back.project.name).toBe('Imported panel')
  })

  it('clamps nonsense values and rejects non-image data URLs', () => {
    const back = parseImport(
      JSON.stringify({ kind: 'project', app: 'glass-studio', version: 1, project: { width: 1e9, height: 8, lines: [], seams: { foilGap: -3 }, trace: { dataUrl: 'javascript:alert(1)' } }, glass: [{ id: 'x', color: 'red', photo: 'http://evil', quantity: -4 }] }),
    )
    if (back.kind !== 'project') throw new Error()
    expect(back.project.width).toBe(240)
    expect(back.project.seams.foilGap).toBe(0)
    expect(back.project.traces).toBeUndefined()
    expect(back.glass[0].color).toBe('#cccccc')
    expect(back.glass[0].photo).toBeUndefined()
    expect(back.glass[0].quantity).toBe(0)
  })

  it('upgrades an old single trace image to the picture list', () => {
    const back = parseImport(JSON.stringify({ width: 10, height: 8, lines: [], trace: { dataUrl: 'data:image/png;base64,AAAA', x: 1, y: 2, width: 5, aspect: 0.5, opacity: 0.4, visible: true, locked: false } }))
    if (back.kind !== 'project') throw new Error()
    expect(back.project.traces).toHaveLength(1)
    expect(back.project.traces![0]).toMatchObject({ x: 1, y: 2, width: 5, aspect: 0.5, opacity: 0.4, name: 'Picture 1' })
    expect(back.project.traces![0].id).toBeTruthy()
  })

  it('refuses files that are not ours', () => {
    expect(() => parseImport('not json')).toThrow(ImportError)
    expect(() => parseImport('[1,2]')).toThrow(ImportError)
    expect(() => parseImport('{"hello":1}')).toThrow(ImportError)
    expect(() => parseImport('{"app":"glass-studio","version":99,"kind":"project"}')).toThrow(/newer/)
    expect(() => parseImport('{"kind":"project","project":{"lines":[]}}')).toThrow(/size/)
  })

  it('merges glass by id and copies a project whose id is taken', () => {
    const lib = starterLibrary()
    const extra = { ...lib[0], id: 'new', name: 'New' }
    expect(mergeGlass(lib, [lib[0], extra])).toHaveLength(lib.length + 1)
    const p = SAMPLES[0].make()
    expect(claimProjectId(p, new Set())).toBe(p)
    const c = claimProjectId(p, new Set([p.id]))
    expect(c.id).not.toBe(p.id)
    expect(c.name).toContain('imported')
  })
})
