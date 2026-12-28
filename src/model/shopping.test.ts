import { describe, expect, it } from 'vitest'
import { planLayout, type NestPiece } from '../geometry/nesting'
import { checkPieces } from '../geometry/checks'
import { detectPieces } from '../geometry/regions'
import { libraryAfterCut } from './cut'
import { defaultChecks, newProject } from './defaults'
import { exportBackup, exportProject, parseImport, readGlass, readProject } from './fileFormat'
import { addSheetSize, withLargestSizes } from './glass'
import { ownedText, shoppingCsv, shoppingList, shoppingText } from './shopping'
import type { GlassSheet } from './types'

const opts = { cuttingRoom: 1 / 8, edgeTrim: 1 / 16, minScrap: 1.5, allowRotation: true }
const ruby: GlassSheet = { id: 'r', name: 'Ruby', color: '#bb1111', type: 'cathedral', width: 4, height: 6, quantity: 1, grain: 'none' }
const rects = (n: number, w: number, h: number): NestPiece[] =>
  Array.from({ length: n }, (_, i) => ({ pieceId: `p${i}`, number: i + 1, outline: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }] }))
const list = (pieces: NestPiece[], lib: GlassSheet[], spare = 0) => shoppingList(planLayout(new Map([['r', pieces]]), lib, opts), lib, spare, opts.edgeTrim)

describe('shopping list', () => {
  it('counts sheets needed, owned and to buy, and adds up only the prices entered', () => {
    const [row] = list(rects(3, 3.5, 5.5), [ruby]).rows
    expect(row).toMatchObject({ needed: 3, buy: 2, spare: 0, pieces: 3, price: undefined, cost: undefined })
    expect(ownedText(row)).toBe('1')
    expect(list(rects(3, 3.5, 5.5), [ruby])).toMatchObject({ total: 0, unpriced: 1 })
    expect(list(rects(3, 3.5, 5.5), [{ ...ruby, price: 7.25 }])).toMatchObject({ buy: 2, total: 14.5, unpriced: 0 })
  })

  it('spare glass comes from leftovers and untouched sheets first', () => {
    // three full sheets with nothing usable left over: any spare means another sheet
    expect(list(rects(3, 3.5, 5.5), [ruby], 10).rows[0]).toMatchObject({ needed: 4, buy: 3, spare: 1 })
    expect(list(rects(3, 3.5, 5.5), [ruby], 100).rows[0].spare).toBe(3)
    // an untouched sheet covers it
    expect(list(rects(3, 3.5, 5.5), [{ ...ruby, quantity: 4 }], 10).rows[0]).toMatchObject({ needed: 3, buy: 0, spare: 0 })
    // and so does a big leftover
    expect(list(rects(1, 1, 1), [ruby], 50).rows[0]).toMatchObject({ needed: 1, buy: 0 })
  })

  it('says which pieces it cannot count', () => {
    const l = list(rects(1, 9, 9), [ruby])
    expect(l.rows[0]).toMatchObject({ tooBig: 1, buy: 0 })
    expect(shoppingText(l, 'Window')).toContain('Not counted: Ruby, 1 piece too big')
  })

  it('writes CSV that opens safely in a spreadsheet', () => {
    const csv = shoppingCsv(list(rects(3, 3.5, 5.5), [{ ...ruby, name: '=Ruby "deep", old', price: 7 }]))
    const lines = csv.trimEnd().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe(`"'=Ruby ""deep"", old",Cathedral (transparent),4,6,3,3,1,2,0,7.00,14.00,`)
    expect(lines[2]).toBe('Total,,,,,,,2,,,14.00,')
  })

  it('copies as plain text', () => {
    expect(shoppingText(list(rects(3, 3.5, 5.5), [{ ...ruby, price: 7 }]), 'Window')).toBe('Glass for Window\n2 × Ruby, 4 × 6 in @ 7.00 = 14.00\nTotal: 14.00')
  })
})

describe('bigger sheets', () => {
  it('adds a size of the same glass and leaves recorded glass alone', () => {
    const scrap: GlassSheet = { ...ruby, id: 's', isScrap: true, parentId: 'r', width: 2, height: 2 }
    const priced = { ...ruby, price: 4, notes: 'from the fair' }
    const lib = addSheetSize([priced, scrap], 'r', { width: 12, height: 12 }, 0)
    expect(lib.slice(0, 2)).toEqual([priced, scrap])
    expect(lib[2]).toMatchObject({ name: 'Ruby 12 × 12', width: 12, height: 12, quantity: 0, parentId: 'r', color: ruby.color })
    expect(lib[2]).not.toHaveProperty('price')
    expect(lib[2]).not.toHaveProperty('notes')
    // the same size again isn't listed twice
    const again = addSheetSize(lib, 'r', { width: 12, height: 12 }, 2)
    expect(again).toHaveLength(3)
    expect(again[2].quantity).toBe(2)
    // names don't pile up sizes
    expect(addSheetSize([{ ...ruby, name: 'Amber 12 × 12', width: 12, height: 12 }], 'r', { width: 24, height: 24 }, 0)[1].name).toBe('Amber 24 × 24')
    const l = list(rects(1, 9, 9), lib)
    expect(l.rows[0]).toMatchObject({ name: 'Ruby', buy: 1, tooBig: 0, size: { width: 12, height: 12 } })
    expect(ownedText(l.rows[0])).toBe('1 (4 × 6)')
  })

  it('the Check step stops calling pieces too big once a bigger size is listed', () => {
    const { pieces } = detectPieces(9, 9, [])
    const run = (library: GlassSheet[]) =>
      checkPieces({ pieces, assigned: new Map([[pieces[0].id, { id: 'x', seed: { x: 1, y: 1 }, glassId: 'r' }]]), library: withLargestSizes(library), settings: defaultChecks(), layout: opts }).map((i) => i.kind)
    expect(run([ruby])).toContain('too-big')
    expect(run(addSheetSize([ruby], 'r', { width: 12, height: 12 }, 0))).not.toContain('too-big')
  })

  it('scraps saved from a cut carry no price', () => {
    const lib = [{ ...ruby, price: 9 }]
    const after = libraryAfterCut(lib, planLayout(new Map([['r', rects(1, 1, 1)]]), lib, opts), 1.5).library
    expect(after[0].price).toBe(9)
    expect(after.filter((g) => g.isScrap).length).toBeGreaterThan(0)
    for (const g of after.filter((x) => x.isScrap)) expect(g).not.toHaveProperty('price')
  })
})

describe('saved data', () => {
  it('older glass and projects load unchanged; prices and spare come back; bad ones are dropped', () => {
    expect(readGlass(JSON.parse(JSON.stringify(ruby)))).toEqual(ruby)
    const p = newProject()
    expect(readProject(JSON.parse(JSON.stringify(p))).layout).toEqual(p.layout)
    const withSpare = { ...p, layout: { ...p.layout, spare: 25 } }
    const back = parseImport(JSON.stringify(exportBackup([withSpare], [{ ...ruby, price: 7.5 }])))
    expect(back).toEqual({ kind: 'backup', projects: [withSpare], library: [{ ...ruby, price: 7.5 }] })
    for (const price of [-1, '5', null]) expect(readGlass({ ...ruby, price })).not.toHaveProperty('price')
  })

  it('a project file takes the other sheet sizes of its glass along', () => {
    const lib = addSheetSize([ruby, { ...ruby, id: 'z' }], 'r', { width: 12, height: 12 }, 0)
    const p = { ...newProject(), assignments: [{ id: 'a', seed: { x: 1, y: 1 }, glassId: 'r' }] }
    expect(exportProject(p, lib).glass.map((g) => g.width)).toEqual([4, 12])
  })
})
