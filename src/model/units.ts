/** Parse a length in inches. Accepts "1.25", "3/16", "1 1/2", "1-1/2", with optional `in` or `"`. */
export function parseInches(input: string): number | null {
  let s = input.trim().toLowerCase().replace(/(inches|inch|in|["”″])$/, '').trim()
  // the sign is for the whole length: -1 1/2 is minus one and a half
  const sign = /^[-−]/.test(s) ? -1 : 1
  s = s.replace(/^[-−]\s*/, '')
  if (!s || /^[-−+]/.test(s)) return null
  s = s.replace(/(\d)-(\d+\/)/, '$1 $2')
  const parts = s.split(/\s+/)
  let total = 0
  for (const part of parts) {
    if (/[-−+]/.test(part)) return null
    let v: number
    if (part.includes('/')) {
      const [n, d] = part.split('/')
      const num = Number(n)
      const den = Number(d)
      if (!isFinite(num) || !isFinite(den) || den === 0) return null
      v = num / den
    } else {
      v = Number(part)
      if (!isFinite(v)) return null
    }
    total += v
  }
  if (parts.length > 2 || (parts.length === 2 && !parts[1].includes('/'))) return null
  return total === 0 ? 0 : sign * total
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
