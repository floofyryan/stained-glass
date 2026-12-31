import { describe, expect, it } from 'vitest'
import { detectPieces } from '../geometry/regions'
import { assignmentsByPiece } from '../geometry/regions'
import { glassShowing, inSmallTape, seamPlan, seamWidth, TAPES, widerBand } from '../geometry/seams'
import { patternDrawing, templateDrawings, templatePageSpec, type PrintSource } from '../print/layout'
import { cuttingPieces } from '../geometry/seams'
import { averageWidth, edgeDepth, narrowestWidth, shapedRings, TAPE_EDGES } from '../geometry/tapeEdge'
import { distToPolyBoundary } from '../geometry/polygon'
import { assignMany, assignPiece, matchingPieces, setSmallTape } from '../store/assign'
import { useStore } from '../store/store'
import { newProject } from './defaults'
import { exportProject, parseImport } from './fileFormat'
import { beadColors, SOLDER_FINISHES } from './solder'

const back = (solder: unknown) => {
  const r = parseImport(JSON.stringify(exportProject({ ...newProject(), solder: solder as string }, [])))
  if (r.kind !== 'project') throw new Error()
  return r.project
}
const light = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5), 16)

describe('solder colour', () => {
  it('is saved with the project, and only a real colour is read back', () => {
    expect(back('#a8613a').solder).toBe('#a8613a')
    expect('solder' in back(undefined)).toBe(false)
    expect('solder' in back('url(http://evil)')).toBe(false)
  })

  it('shades every finish from a dark edge to a light top, darker with light behind it', () => {
    for (const { color } of SOLDER_FINISHES) {
      const b = beadColors(color)
      expect(light(b.edge)).toBeLessThan(light(b.body))
      expect(light(b.body)).toBeLessThan(light(b.sheen))
      expect(light(beadColors(color, true).body)).toBeLessThan(light(b.body))
    }
  })
})

describe('copper tape', () => {
  const seams = newProject().seams
  it('sets the solder line: what folds onto both pieces, and the gap', () => {
    expect(seamWidth({ ...seams, tape: 7 / 32 })).toBeCloseTo(1 / 8)
    expect(seamWidth({ ...seams, tape: 1 / 4 })).toBeCloseTo(5 / 32)
    expect(seamWidth({ ...seams, tape: 1 / 4, foilGap: 1 / 16 })).toBeCloseTo(3 / 16)
    expect(seamWidth(seams)).toBe(seamWidth({ ...seams, tape: 7 / 32 }))
    expect(seamWidth({ ...seams, method: 'came', tape: 5 / 16 })).toBe(seamWidth({ ...seams, method: 'came' }))
  })

  it('hides more of a small piece the wider it is', () => {
    const line = { id: 'l', p0: { x: 1, y: 0 }, p1: { x: 1, y: 1 } }
    const [piece] = detectPieces(2, 1, [line]).pieces
    const shows = TAPES.map((tape) => glassShowing(piece, { ...seams, tape }))
    // 7/32: a 1 in square loses 1/16 to the seam and 1/8 at each of three outside edges
    expect(shows[1]).toBeCloseTo((1 - 3 / 16) * (1 - 1 / 4), 3)
    for (let i = 1; i < shows.length; i++) expect(shows[i]).toBeLessThan(shows[i - 1])
  })

  it('is saved with the project, and only a workable width is read back', () => {
    const read = (tape: unknown) => {
      const p = newProject()
      const r = parseImport(JSON.stringify(exportProject({ ...p, seams: { ...p.seams, tape: tape as number } }, [])))
      return r.kind === 'project' ? r.project.seams.tape : null
    }
    expect(read(1 / 4)).toBe(1 / 4)
    for (const bad of [undefined, 0, -1, 9, '1/4']) expect(read(bad)).toBeUndefined()
  })
})

describe('a smaller tape on chosen pieces', () => {
  const line = { id: 'l', p0: { x: 1, y: 0 }, p1: { x: 1, y: 2 } }
  const pieces = detectPieces(4, 2, [line]).pieces
  const [little, big] = [...pieces].sort((a, b) => a.area - b.area)
  const seams = { ...newProject().seams, tape: 1 / 4, smallTape: 3 / 16 }
  const start = () => useStore.getState().loadProject({ ...newProject(), width: 4, height: 2, lines: [line], seams })
  const now = () => useStore.getState().project
  const taped = () => inSmallTape(pieces, assignmentsByPiece(pieces, now().assignments), now().seams).map((p) => p.id)

  it('goes on the pieces chosen, and stays there when the glass changes', () => {
    start()
    expect(taped()).toEqual([])
    setSmallTape([little], true)
    expect(taped()).toEqual([little.id])
    assignPiece(little, { glassId: 'g_ruby' })
    assignMany(pieces, 'g_sun')
    assignMany(pieces, undefined)
    expect(taped()).toEqual([little.id])
    useStore.getState().undo()
    setSmallTape([little], false)
    expect(taped()).toEqual([])
    expect(now().assignments.map((a) => a.glassId)).toEqual(['g_sun', 'g_sun'])
    // without the second tape or in lead came the choice has no effect
    const chosen = new Map([[little.id, { id: 'a', seed: little.label, smallTape: true as const }]])
    expect(inSmallTape(pieces, chosen, { ...seams, method: 'came' })).toEqual([])
    expect(seamPlan(pieces, chosen, { ...seams, smallTape: undefined })).toEqual({ width: 5 / 32 })
  })

  it('is saved with the project', () => {
    start()
    setSmallTape([little], true)
    const r = parseImport(JSON.stringify(exportProject(now(), [])))
    if (r.kind !== 'project') throw new Error()
    expect(r.project.seams.smallTape).toBe(3 / 16)
    expect(r.project.assignments.map((a) => a.smallTape)).toEqual([true])
  })

  it('thickens only the other side of a shared seam, whichever tape is wider', () => {
    const chosen = new Map([[little.id, { id: 'a', seed: little.label, smallTape: true as const }]])
    const plan = seamPlan(pieces, chosen, seams)
    expect(plan.width).toBeCloseTo(3 / 32)
    expect(plan.wider!.width).toBeCloseTo(5 / 32)
    expect([...plan.wider!.ids]).toEqual([big.id])
    // the band, stroked half as wide as the seam, covers from the line to half the seam's width
    const [ring] = widerBand(big, plan.wider!.width)
    expect(Math.min(...ring.map((p) => p.x)) - 1).toBeCloseTo(plan.wider!.width / 4)
    expect([...seamPlan(pieces, chosen, { ...seams, smallTape: 5 / 16 }).wider!.ids]).toEqual([little.id])
  })

  it('is printed: thicker lines beside the others, and the pieces named on the templates', () => {
    const chosen = new Map([[little.id, { id: 'a', seed: little.label, smallTape: true as const }]])
    const plan = seamPlan(pieces, chosen, seams)
    const src: PrintSource = { width: 4, height: 2, lines: [line], pieces, cutting: cuttingPieces(pieces, seams), assigned: chosen, library: [], leadWidth: plan.width, wider: plan.wider, smallTape: { width: 3 / 16, ids: new Set([little.id]) } }
    const o = { tint: false, glassNames: true, grain: true }
    const bands = patternDrawing(src, o).prims.filter((p) => p.kind === 'poly' && Math.abs(p.width! - 5 / 64) < 1e-9)
    expect(bands).toHaveLength(1)
    expect(templateDrawings(src, o, templatePageSpec()).pages[0].note).toBe(`Use 3/16" tape on ${little.number}.`)
  })
})

describe('tape with a shaped edge', () => {
  const [piece] = detectPieces(3, 2, []).pieces
  const seams = { ...newProject().seams, tape: 1 / 4 }

  it.each(TAPE_EDGES.map((e) => e.id))('%s: runs between the narrowest and full width all the way round', (edge) => {
    const s = { ...seams, edge }
    const [ring] = shapedRings(piece, s)
    // the outside edge shows a full seam's width of metal
    const far = ring.map((p) => distToPolyBoundary(p, piece.outer))
    expect(Math.max(...far)).toBeLessThan(seamWidth(s) + 1e-6)
    expect(Math.max(...far)).toBeGreaterThan(seamWidth(s) - 0.2 * edgeDepth(s))
    expect(Math.min(...far)).toBeGreaterThan(seamWidth(s) - edgeDepth(s) - 1e-6)
    expect(Math.min(...far)).toBeLessThan(seamWidth(s) - 0.7 * edgeDepth(s))
    expect(narrowestWidth(s)).toBeGreaterThan(s.foilGap)
    expect(averageWidth(s)).toBeGreaterThan(narrowestWidth(s))
    expect(averageWidth(s)).toBeLessThan(seamWidth(s))
  })

  it('leaves straight tape and lead came alone', () => {
    expect(shapedRings(piece, seams)).toEqual([])
    expect(shapedRings(piece, { ...seams, edge: 'wave', method: 'came' })).toEqual([])
    expect(narrowestWidth(seams)).toBe(seamWidth(seams))
  })

  it('is saved with the project, and an unknown edge is dropped', () => {
    const p = newProject()
    const r = parseImport(JSON.stringify(exportProject({ ...p, seams: { ...seams, edge: 'scallop', smallEdge: 'lace' as never } }, [])))
    if (r.kind !== 'project') throw new Error()
    expect(r.project.seams.edge).toBe('scallop')
    expect('smallEdge' in r.project.seams).toBe(false)
  })
})

describe('symmetry when choosing pieces for the smaller tape', () => {
  const v = (id: string, x: number) => ({ id, p0: { x, y: 0 }, p1: { x, y: 2 } })
  it('takes the matching pieces too, but not a different piece in the same place', () => {
    const at = (lines: ReturnType<typeof v>[]) => {
      useStore.getState().loadProject({ ...newProject(), width: 6, height: 2, lines })
      return detectPieces(6, 2, lines).pieces.sort((a, b) => a.label.x - b.label.x)
    }
    const even = at([v('a', 1), v('b', 5)])
    useStore.setState({ symmetry: { mode: 'off', count: 8, mirror: false } })
    expect(matchingPieces(even[0], even)).toEqual([even[0]])
    useStore.setState({ symmetry: { mode: 'mirror-x', count: 8, mirror: false } })
    expect(matchingPieces(even[0], even)).toEqual([even[0], even[2]])
    expect(matchingPieces(even[1], even)).toEqual([even[1]])
    const uneven = at([v('a', 1), v('b', 4)])
    expect(matchingPieces(uneven[0], uneven)).toEqual([uneven[0]])
    useStore.setState({ symmetry: { mode: 'off', count: 8, mirror: false } })
  })
})
