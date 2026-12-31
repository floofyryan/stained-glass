import type { GlassPlan } from '../geometry/nesting'
import type { BoughtCount } from './bought'
import { TYPE_LABEL } from './glass'
import type { GlassSheet } from './types'
import { formatFraction } from './units'

export const DEFAULT_SPARE = 10

export type ShoppingRow = {
  family: string
  glass: GlassSheet | undefined
  name: string
  /** pieces to cut from this glass */
  pieces: number
  /** the sheet size to buy */
  size: { width: number; height: number }
  /** full sheets needed: yours that get used, plus the ones to buy */
  needed: number
  /** full sheets you have, by size */
  owned: { width: number; height: number; quantity: number }[]
  /** scraps of yours that get used up */
  scraps: number
  /** how many of the sheets to buy are only there as spare */
  spare: number
  buy: number
  /** pieces that don't fit any size of this glass you've listed */
  tooBig: number
  /** pieces no number of new sheets has room for */
  stuck: number
  /** the library entry a sheet of this size belongs to; its price is used */
  priceOf?: string
  price?: number
  cost?: number
}

export type ShoppingList = { rows: ShoppingRow[]; buy: number; total: number; /** colours to buy that have no price yet */ unpriced: number }

/**
 * What to buy for a layout. The spare allowance is a share of the glass in the
 * pieces: usable leftovers and whole sheets you won't touch count towards it
 * first, then extra sheets are added.
 */
export function shoppingList(plans: GlassPlan[], library: GlassSheet[], sparePercent: number, edgeTrim: number): ShoppingList {
  const byId = new Map(library.map((g) => [g.id, g]))
  const rows = plans.map((plan): ShoppingRow => {
    const shown = plan.withExtra ?? plan.result
    const entries = library.filter((g) => (g.parentId ?? g.id) === plan.family && !g.isScrap)
    const size = plan.standard ?? { width: 4, height: 6 }
    const extra = Number.isFinite(plan.extraSheets) ? plan.extraSheets : 0
    const usedOwn = shown.sheets.filter((s) => !s.sheet.virtual && !s.sheet.isScrap)
    const pieceArea = shown.sheets.reduce((t, s) => t + s.usedArea, 0)
    const leftovers = shown.sheets.reduce((t, s) => t + s.scraps.reduce((u, r) => u + r.w * r.h, 0), 0)
    // untouched sheets count when they're big enough to have been useful
    const untouched = entries.reduce((t, g) => {
      const used = usedOwn.filter((s) => s.sheet.glassId === g.id).length
      const useful = used > 0 || (g.width >= size.width && g.height >= size.height)
      return t + (useful ? (g.quantity - used) * g.width * g.height : 0)
    }, 0)
    const usable = Math.max(0.01, (size.width - 2 * edgeTrim) * (size.height - 2 * edgeTrim))
    const spare = Math.max(0, Math.ceil(((pieceArea * sparePercent) / 100 - leftovers - untouched) / usable - 1e-9))
    const buy = extra + spare
    const priceOf = plan.standard?.glassId
    const price = priceOf ? byId.get(priceOf)?.price : undefined
    const glass = byId.get(plan.family) ?? entries[0]
    return {
      family: plan.family,
      glass,
      name: glass?.name ?? 'Unknown glass',
      pieces: shown.sheets.reduce((t, s) => t + s.placements.length, 0) + shown.unplaced.length + shown.oversize.length,
      size: { width: size.width, height: size.height },
      needed: usedOwn.length + buy,
      owned: entries.filter((g) => g.quantity > 0).map((g) => ({ width: g.width, height: g.height, quantity: g.quantity })),
      scraps: shown.sheets.filter((s) => s.sheet.isScrap).length,
      spare,
      buy,
      tooBig: shown.oversize.length,
      stuck: shown.unplaced.length,
      priceOf,
      price,
      cost: price === undefined ? undefined : price * buy,
    }
  })
  rows.sort((a, b) => a.name.localeCompare(b.name))
  return {
    rows,
    buy: rows.reduce((t, r) => t + r.buy, 0),
    total: rows.reduce((t, r) => t + (r.cost ?? 0), 0),
    unpriced: rows.filter((r) => r.buy > 0 && r.price === undefined).length,
  }
}

export const sizeText = (s: { width: number; height: number }) => `${formatFraction(s.width)} × ${formatFraction(s.height)}`
export const money = (v: number) => v.toFixed(2)

/** "2", or with sizes when they aren't all the size to buy: "2 (4 × 6), 1 (12 × 12)". */
export function ownedText(r: ShoppingRow): string {
  if (!r.owned.length) return '0'
  if (r.owned.every((o) => o.width === r.size.width && o.height === r.size.height)) return String(r.owned.reduce((t, o) => t + o.quantity, 0))
  return r.owned.map((o) => `${o.quantity} (${sizeText(o)})`).join(', ')
}

export function rowNote(r: ShoppingRow): string {
  const n = (k: number) => `${k} piece${k === 1 ? '' : 's'}`
  return [
    r.tooBig && `${n(r.tooBig)} too big for any size of this glass, not counted`,
    r.stuck && `${n(r.stuck)} won't fit on new ${sizeText(r.size)} sheets, not counted`,
    r.scraps && `also uses ${r.scraps} scrap${r.scraps === 1 ? '' : 's'}`,
  ]
    .filter(Boolean)
    .join('; ')
}

/** A spreadsheet cell: quoted when needed, and never read as a formula. */
function cell(v: string | number | undefined): string {
  if (v === undefined) return ''
  if (typeof v === 'number') return String(v)
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function shoppingCsv(list: ShoppingList, bought: BoughtCount[] = []): string {
  const head = ['Glass', 'Type', 'Sheet width (in)', 'Sheet height (in)', 'Pieces', 'Sheets needed', 'Sheets you have', 'Sheets to buy', 'Of those, spare', 'Price per sheet', 'Cost', 'Note']
  const rows = list.rows.map((r) => [
    r.name,
    r.glass ? TYPE_LABEL[r.glass.type] : '',
    r.size.width,
    r.size.height,
    r.pieces,
    r.needed,
    ownedText(r),
    r.buy,
    r.spare,
    r.price === undefined ? undefined : money(r.price),
    r.cost === undefined ? undefined : money(r.cost),
    rowNote(r),
  ])
  const total = ['Total', '', undefined, undefined, undefined, undefined, undefined, list.buy, undefined, undefined, list.total || !list.unpriced ? money(list.total) : undefined, list.unpriced ? `${list.unpriced} without a price` : '']
  const ready = bought.map((b) => [b.name, 'Bought piece', undefined, undefined, b.count, undefined, undefined, undefined, undefined, undefined, undefined, `Colour ${b.color}`])
  return [head, ...rows, ...ready, total].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** Plain text to paste into a message: only what there is to buy. */
export function shoppingText(list: ShoppingList, project: string, bought: BoughtCount[] = []): string {
  const lines = list.rows
    .filter((r) => r.buy > 0)
    .map((r) => `${r.buy} × ${r.name}, ${sizeText(r.size)} in${r.cost === undefined ? '' : ` @ ${money(r.price!)} = ${money(r.cost)}`}${r.spare ? ` (${r.spare} spare)` : ''}`)
  if (!lines.length) lines.push('Nothing to buy: you have enough glass.')
  const left = list.rows.filter((r) => r.tooBig || r.stuck).map((r) => `Not counted: ${r.name}, ${r.tooBig + r.stuck} piece${r.tooBig + r.stuck === 1 ? '' : 's'} too big`)
  const total = list.total > 0 ? [`Total: ${money(list.total)}${list.unpriced ? ` (${list.unpriced} without a price)` : ''}`] : []
  return [`Glass for ${project}`, ...lines, ...bought.map((b) => `${b.count} × ${b.name}`), ...left, ...total].join('\n')
}
