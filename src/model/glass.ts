import { uid } from './defaults'
import type { GlassSheet, GlassType, PieceAssignment } from './types'
import { formatFraction } from './units'

export const TYPE_LABEL: Record<GlassType, string> = {
  cathedral: 'Cathedral (transparent)',
  opalescent: 'Opalescent',
  streaky: 'Streaky',
  wispy: 'Wispy',
  textured: 'Textured clear',
  iridescent: 'Iridescent',
  mirror: 'Mirror',
  other: 'Other',
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const rgbToHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')

export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a)
  const [r2, g2, b2] = hexToRgb(b)
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t)
}

/** How a glass reads with light shining through it. */
export function litColor(g: GlassSheet): { fill: string; glow: number } {
  switch (g.type) {
    case 'cathedral':
      return { fill: mix(g.color, '#ffffff', 0.08), glow: 1 }
    case 'textured':
      return { fill: mix(g.color, '#ffffff', 0.15), glow: 0.9 }
    case 'opalescent':
      return { fill: mix(mix(g.color, '#ffffff', 0.18), '#000000', 0.12), glow: 0.3 }
    case 'streaky':
    case 'wispy':
      return { fill: mix(g.color, '#ffffff', 0.05), glow: 0.6 }
    case 'iridescent':
      return { fill: mix(g.color, '#ffffff', 0.12), glow: 0.8 }
    case 'mirror':
      return { fill: '#1d1d22', glow: 0 }
    default:
      return { fill: g.color, glow: 0.6 }
  }
}

export function defaultGrainAngle(g: GlassSheet | undefined): number {
  return g?.grain === 'vertical' ? 90 : 0
}

export function grainAngleOf(a: PieceAssignment | undefined, g: GlassSheet | undefined): number {
  return a?.grainAngle ?? defaultGrainAngle(g)
}

/** Sheet sizes glass is commonly sold in, smallest first. */
export const SHEET_SIZES: { width: number; height: number }[] = [
  [4, 6],
  [6, 6],
  [6, 12],
  [8, 10],
  [8, 12],
  [12, 12],
  [12, 16],
  [16, 16],
  [12, 24],
  [24, 24],
].map(([width, height]) => ({ width, height }))

/**
 * The library with every entry as big as the largest sheet listed for the same
 * glass, so a piece counts as too big only when no size of its glass can hold it.
 */
export function withLargestSizes(library: GlassSheet[]): GlassSheet[] {
  const largest = new Map<string, GlassSheet>()
  for (const g of library) {
    const key = g.parentId ?? g.id
    const best = largest.get(key)
    if (!g.isScrap && (!best || g.width * g.height > best.width * best.height)) largest.set(key, g)
  }
  return library.map((g) => {
    const big = largest.get(g.parentId ?? g.id)
    return big && big !== g && big.width * big.height > g.width * g.height ? { ...g, width: big.width, height: big.height } : g
  })
}

/**
 * Add a bigger sheet of glass you already have. The entries you recorded stay
 * as they are; the new size is listed beside them as the same glass.
 */
export function addSheetSize(library: GlassSheet[], family: string, size: { width: number; height: number }, quantity: number): GlassSheet[] {
  const same = library.filter((g) => (g.parentId ?? g.id) === family)
  const have = same.find((g) => !g.isScrap && g.width === size.width && g.height === size.height)
  if (have) return quantity ? library.map((g) => (g === have ? { ...g, quantity: g.quantity + quantity } : g)) : library
  const base = same.find((g) => g.id === family) ?? same[0]
  if (!base) return library
  const { price: _price, notes: _notes, isScrap: _isScrap, ...glass } = base
  // "Amber 12 × 12" becomes "Amber 24 × 24", not "Amber 12 × 12 24 × 24"
  const name = base.name.replace(/ scrap$/, '').replace(/ [\d./ ]+ × [\d./ ]+$/, '')
  const added: GlassSheet = { ...glass, ...size, id: uid('g_'), name: `${name} ${formatFraction(size.width)} × ${formatFraction(size.height)}`, quantity, parentId: family }
  const at = library.lastIndexOf(same[same.length - 1])
  return [...library.slice(0, at + 1), added, ...library.slice(at + 1)]
}

/** Read an image file, downscale it and return a JPEG data URL plus its average colour. */
export function loadPhoto(file: File, maxSize = 480): Promise<{ dataUrl: string; avg: string; aspect: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Could not read image'))
      img.onload = () => {
        const s = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight))
        const w = Math.max(1, Math.round(img.naturalWidth * s))
        const h = Math.max(1, Math.round(img.naturalHeight * s))
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')!
        ctx.drawImage(img, 0, 0, w, h)
        const data = ctx.getImageData(0, 0, w, h).data
        let r = 0
        let gg = 0
        let b = 0
        const n = data.length / 4
        for (let i = 0; i < data.length; i += 4) {
          r += data[i]
          gg += data[i + 1]
          b += data[i + 2]
        }
        resolve({ dataUrl: c.toDataURL('image/jpeg', 0.82), avg: rgbToHex(r / n, gg / n, b / n), aspect: h / w })
      }
      img.src = reader.result as string
    }
    reader.readAsDataURL(file)
  })
}

/** Still to be given glass (or to be a bought piece). */
export const needsGlass = (a: PieceAssignment | undefined) => !a?.glassId && !a?.ready
