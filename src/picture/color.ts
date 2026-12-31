/** Colours as the eye compares them (CIE Lab), for grouping a picture and finding the closest glass. */
export type Lab = [number, number, number]

const LIN = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const f = (t: number) => (t > 0.008856451679 ? Math.cbrt(t) : 7.787037037 * t + 16 / 116)

export function labOf(r: number, g: number, b: number): Lab {
  const [R, G, B] = [LIN[r & 255], LIN[g & 255], LIN[b & 255]]
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047)
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B)
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

export function labOfHex(hex: string): Lab {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16) || 0
  return labOf((n >> 16) & 255, (n >> 8) & 255, n & 255)
}

export function hexOfLab([L, a, b]: Lab): string {
  const y = (L + 16) / 116
  const inv = (t: number) => (t > 6 / 29 ? t ** 3 : (t - 16 / 116) / 7.787037037)
  const [X, Y, Z] = [inv(y + a / 500) * 0.95047, inv(y), inv(y - b / 200) * 1.08883]
  const ch = [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z]
  return '#' + ch.map((v) => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055))).toString(16).padStart(2, '0')).join('')
}

/** How different two colours look (CIEDE2000): under 5 is close, over 25 is a different colour. */
export function deltaE([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const rad = Math.PI / 180
  const c7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7
  const g = 0.5 * (1 - Math.sqrt(c7 / (c7 + 25 ** 7)))
  const [A1, A2] = [a1 * (1 + g), a2 * (1 + g)]
  const [C1, C2] = [Math.hypot(A1, b1), Math.hypot(A2, b2)]
  const hue = (a: number, b: number) => (a || b ? (Math.atan2(b, a) / rad + 360) % 360 : 0)
  const [h1, h2] = [hue(A1, b1), hue(A2, b2)]
  let dh = C1 * C2 ? h2 - h1 : 0
  if (dh > 180) dh -= 360
  if (dh < -180) dh += 360
  const dL = L2 - L1
  const dC = C2 - C1
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad)
  const L = (L1 + L2) / 2
  const C = (C1 + C2) / 2
  let h = C1 * C2 ? (h1 + h2) / 2 : h1 + h2
  if (C1 * C2 && Math.abs(h1 - h2) > 180) h += h < 180 ? 180 : -180
  const T = 1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad)
  const Sl = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2)
  const Sc = 1 + 0.045 * C
  const Sh = 1 + 0.015 * C * T
  const C7 = C ** 7
  const Rt = -2 * Math.sqrt(C7 / (C7 + 25 ** 7)) * Math.sin(60 * rad * Math.exp(-(((h - 275) / 25) ** 2)))
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh))
}
