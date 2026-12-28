/** Glass for very large windows: 12 × 12 in sheets, and how many a design takes. */
import { area } from '../geometry/polygon'
import type { GlassSheet, Project, Pt } from './types'

const SIDE = 12

/** The colours, one sheet of each. */
export function bigSheets(): GlassSheet[] {
  const s = (key: string, name: string, color: string, type: GlassSheet['type']): GlassSheet => ({ id: `g12_${key}`, name: `${name} 12 × 12`, color, type, width: SIDE, height: SIDE, quantity: 1, grain: 'none' })
  return [
    s('sun', 'Sunflower', '#f4c430', 'opalescent'),
    s('amber', 'Amber', '#e8982a', 'cathedral'),
    s('peach', 'Peach', '#f2a98a', 'opalescent'),
    s('rose', 'Rose', '#d98aa8', 'wispy'),
    s('lilac', 'Lilac', '#a78cc9', 'wispy'),
    s('sky', 'Evening Blue', '#6f9bd1', 'wispy'),
    s('snow', 'Snow White', '#f3f3ee', 'opalescent'),
    s('slate', 'Slate Blue', '#7a8fb5', 'streaky'),
    s('cobalt', 'Deep Cobalt', '#2f4a8a', 'cathedral'),
    s('violet', 'Dusk Violet', '#6b5596', 'cathedral'),
    s('teal', 'Lake Teal', '#2f8a99', 'streaky'),
    s('leaf', 'Meadow Green', '#6f9a3c', 'streaky'),
    s('moss', 'Moss', '#4a6b2a', 'opalescent'),
    s('pine', 'Pine Green', '#1f5a41', 'cathedral'),
    s('bark', 'Bark Brown', '#6b4226', 'streaky'),
  ]
}

/** How much of a sheet ends up as pieces when these large, odd shapes are laid out (less than it looks). The spare sheet covers colours that lay out worse. */
const USED = 0.55

/** The glass a design is cut from: enough of each colour for all of it, and one spare. */
export function glassFor(design: { pieces: { outer: Pt[]; glassId: string }[] }): GlassSheet[] {
  const need = new Map<string, number>()
  for (const p of design.pieces) need.set(p.glassId, (need.get(p.glassId) ?? 0) + area(p.outer))
  return bigSheets()
    .filter((g) => need.has(g.id))
    .map((g) => ({ ...g, quantity: Math.ceil(need.get(g.id)! / (SIDE * SIDE * USED)) + 1 }))
}

/**
 * What to add to a library so a design can be cut from it. Glass already there
 * is never changed: if there's too little of a colour, the rest is added beside
 * it; if it has been edited so the design wouldn't fit it, the design uses a
 * new entry instead.
 */
export function stockGlass(project: Project, glass: GlassSheet[], library: GlassSheet[]): { project: Project; add: GlassSheet[] } {
  const taken = new Map(library.map((g) => [g.id, g]))
  const free = (id: string) => {
    let k = 2
    while (taken.has(`${id}_${k}`)) k++
    return `${id}_${k}`
  }
  const fits = (g: GlassSheet) => g.width >= SIDE && g.height >= SIDE && g.grain === 'none'
  const add: GlassSheet[] = []
  const swap = new Map<string, string>()
  for (const g of glass) {
    const own = taken.get(g.id)
    if (!own) {
      add.push(g)
      continue
    }
    // the sheet as we would add it, perhaps from an earlier window
    const base = fits(own) ? own : library.find((x) => x.id.startsWith(`${g.id}_`) && !x.parentId && fits(x))
    if (!base) {
      const id = free(g.id)
      swap.set(g.id, id)
      add.push({ ...g, id })
      continue
    }
    if (base.id !== g.id) swap.set(g.id, base.id)
    const have = library.filter((x) => (x.parentId ?? x.id) === base.id && !x.isScrap && fits(x)).reduce((t, x) => t + x.quantity, 0)
    if (have < g.quantity) add.push({ ...g, id: free(g.id), name: `${g.name} (more)`, parentId: base.id, quantity: g.quantity - have })
  }
  if (!swap.size) return { project, add }
  return { project: { ...project, assignments: project.assignments.map((a) => ({ ...a, glassId: a.glassId && (swap.get(a.glassId) ?? a.glassId) })) }, add }
}
