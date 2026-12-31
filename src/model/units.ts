const UNITS: [RegExp, number][] = [[/\s*(millimet(er|re)s?|mm)$/, 1 / 25.4], [/\s*(centimet(er|re)s?|cm)$/, 1 / 2.54], [/\s*(feet|foot|ft|')$/, 12], [/\s*(inches|inch|in|"|”)$/, 1]]

/** Parse a length in inches. Accepts "1.25", "3/16", "6/2", "1 1/2", "1-1/2", "-3/8", and other units: 10mm, 2.5 cm, 1ft. */
export function parseInches(input: string): number | null {
  let s = input.trim().toLowerCase()
  let k = 1
  for (const [re, f] of UNITS)
    if (re.test(s)) {
      s = s.replace(re, '').trim()
      k = f
      break
    }
  const neg = /^[-−]/.test(s)
  if (neg) s = s.slice(1).trim()
  if (!s) return null
  s = s.replace(/(\d)-(\d+\/)/, '$1 $2')
  const parts = s.split(/\s+/)
  if (parts.length > 2 || (parts.length === 2 && !parts[1].includes('/'))) return null
  let total = 0
  for (const part of parts) {
    const m = /^(\d*\.?\d+|\d+\.)(?:\/(\d*\.?\d+))?$/.exec(part)
    if (!m) return null
    const den = m[2] === undefined ? 1 : Number(m[2])
    if (!den) return null
    total += Number(m[1]) / den
  }
  return total === 0 ? 0 : (neg ? -total : total) * k
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/** Format inches as a mixed fraction, rounded to the nearest 1/denominator. */
export function formatFraction(value: number, denominator = 16): string {
  const neg = value < 0
  const v = Math.abs(value)
  let whole = Math.floor(v)
  let num = Math.round((v - whole) * denominator)
  if (num === denominator) {
    whole += 1
    num = 0
  }
  let out: string
  if (num === 0) out = `${whole}`
  else {
    const g = gcd(num, denominator)
    const frac = `${num / g}/${denominator / g}`
    out = whole ? `${whole} ${frac}` : frac
  }
  return (neg && out !== '0' ? '-' : '') + out
}

/** e.g. 1.5 → `1 1/2"` */
export function fmtIn(value: number, denominator = 16): string {
  return `${formatFraction(value, denominator)}"`
}

/** A length to buy or measure off a roll: e.g. 40.5 → `3 ft 4 1/2"`, and plain inches under two feet. */
export function fmtFeet(inches: number): string {
  const v = Math.round(inches * 8) / 8
  if (v < 24) return fmtIn(v, 8)
  const ft = Math.floor(v / 12)
  return v - ft * 12 ? `${ft} ft ${fmtIn(v - ft * 12, 8)}` : `${ft} ft`
}

export function fmtArea(sqIn: number): string {
  return `${sqIn < 10 ? sqIn.toFixed(2) : sqIn.toFixed(1)} sq in`
}
