import type { GlassPlan } from '../geometry/nesting'
import { uid } from './defaults'
import type { GlassSheet } from './types'

/** Work out the library after cutting: used sheets come off, scraps go back in. */
export function libraryAfterCut(library: GlassSheet[], plans: GlassPlan[], minScrap: number): { library: GlassSheet[]; usedSheets: number; scraps: number } {
  const next = library.map((g) => ({ ...g }))
  const byId = new Map(next.map((g) => [g.id, g]))
  let usedSheets = 0
  const added: GlassSheet[] = []
  for (const plan of plans) {
    const shown = plan.withExtra ?? plan.result
    for (const lay of shown.sheets) {
      if (lay.sheet.virtual) continue
      const entry = byId.get(lay.sheet.glassId)
      if (!entry || entry.quantity <= 0) continue
      entry.quantity -= 1
      usedSheets++
      const { price: _price, ...parent } = byId.get(plan.family) ?? entry // a scrap isn't bought
      for (const r of lay.scraps) {
        if (Math.min(r.w, r.h) < minScrap) continue
        const w = Math.floor(r.w * 16) / 16
        const h = Math.floor(r.h * 16) / 16
        added.push({
          ...parent,
          id: uid('scrap_'),
          name: `${parent.name} scrap`,
          width: w,
          height: h,
          quantity: 1,
          isScrap: true,
          parentId: plan.family,
          notes: `Left over ${new Date().toLocaleDateString()}`,
        })
      }
    }
  }
  // used-up scraps leave the library; full sheets stay listed at 0 so you remember to restock
  const kept = next.filter((g) => !(g.isScrap && g.quantity <= 0))
  return { library: [...kept, ...added], usedSheets, scraps: added.length }
}
