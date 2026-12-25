import type { GlassSheet, GlassType, PieceAssignment } from './types'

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
