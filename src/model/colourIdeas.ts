/** Colour schemes made from the glass you own. */
import { familyOf } from '../geometry/nesting'
import type { Piece } from '../geometry/regions'
import { dist, mid } from '../geometry/vec'
import type { GlassSheet, PieceAssignment } from './types'

type Tone = { h: number; s: number; l: number; lab: [number, number, number] }

export function toneOf(hex: string): Tone {
  const n = parseInt(hex.replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3'), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255)
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)]
  const l = (hi + lo) / 2
  const d = hi - lo
  const h = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4
  const [R, G, B] = [r, g, b].map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const [L, M, S] = [0.4122 * R + 0.5363 * G + 0.0515 * B, 0.2119 * R + 0.6807 * G + 0.1074 * B, 0.0883 * R + 0.2817 * G + 0.63 * B].map(Math.cbrt)
  return { h: h * 60, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l, lab: [0.2105 * L + 0.7936 * M - 0.0041 * S, 1.978 * L - 2.4286 * M + 0.4506 * S, 0.0259 * L + 0.7828 * M - 0.8087 * S] }
}
/** 0 for the same colour, about 1 for black against white. */
export const apart = (a: Tone, b: Tone) => Math.hypot(a.lab[0] - b.lab[0], (a.lab[1] - b.lab[1]) * 2, (a.lab[2] - b.lab[2]) * 2)

const hueNear = (h: number, to: number, within: number) => Math.max(0, 1 - Math.abs(((h - to + 540) % 360) - 180) / within)
/** white, clear and grey go with anything */
const plain = (t: Tone) => t.s < 0.22 || t.l > 0.88
const SCHEMES: { id: string; name: string; fit: (t: Tone, key: number) => number }[] = [
  { id: 'warm', name: 'Warm', fit: (t) => (plain(t) ? 0.35 : hueNear(t.h, 28, 75)) },
  { id: 'cool', name: 'Cool', fit: (t) => (plain(t) ? 0.45 : hueNear(t.h, 215, 85)) },
  { id: 'soft', name: 'Soft and pale', fit: (t) => Math.max(0, (t.l - 0.45) * 2) },
  { id: 'rich', name: 'Rich and deep', fit: (t) => (plain(t) ? 0.05 : t.s * Math.max(0, 1.25 - t.l * 1.3)) },
  { id: 'garden', name: 'Garden', fit: (t) => (plain(t) ? 0.4 : Math.max(hueNear(t.h, 105, 45), hueNear(t.h, 45, 35) * 0.8, hueNear(t.h, 340, 30) * 0.8)) },
  { id: 'pair', name: 'Opposites', fit: (t, key) => (plain(t) ? 0.35 : Math.max(hueNear(t.h, key, 35), hueNear(t.h, key + 180, 45))) },
  { id: 'one', name: 'One main colour', fit: (t, key) => (plain(t) ? 0.6 : hueNear(t.h, key, 50)) },
]

type Group = { pieces: Piece[]; area: number; edge: boolean }

/** Pieces to colour alike: those that share a glass now, or (nothing chosen yet) the same size of piece. */
export function colourGroups(pieces: Piece[], assigned: Map<string, PieceAssignment>): Group[] {
  const free = pieces.filter((p) => !assigned.get(p.id)?.ready)
  const now = new Map<string, Piece[]>()
  for (const p of free) {
    const k = assigned.get(p.id)?.glassId ?? ''
    now.set(k, [...(now.get(k) ?? []), p])
  }
  const make = (ps: Piece[]): Group => ({ pieces: ps, area: ps.reduce((t, p) => t + p.area, 0), edge: ps.some((p) => p.edgeKinds.includes('border')) })
  if (now.size > 1 && (now.get('')?.length ?? 0) <= free.length * 0.2) return [...now.values()].map(make)
  const rim = free.filter((p) => p.edgeKinds.includes('border'))
  const rest = free.filter((p) => !rim.includes(p)).sort((a, b) => a.area - b.area)
  for (let tol = 1.05; ; tol *= 1.2) {
    const sizes = (list: Piece[]) => {
      const out: Piece[][] = []
      for (const p of list) {
        const g = out[out.length - 1]
        if (g && p.area <= g[0].area * tol) g.push(p)
        else out.push([p])
      }
      return out
    }
    const groups = [...sizes(rest), ...sizes([...rim].sort((a, b) => a.area - b.area))]
    if (groups.length <= 9 || tol > 50) return groups.map(make)
  }
}

/** How much lead each pair of groups shares. */
function touching(groups: Group[]): number[][] {
  const sides = new Map<string, { g: number; len: number }[]>()
  groups.forEach((gr, g) => {
    for (const p of gr.pieces)
      for (const ring of [p.outer, ...p.holes])
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]
          const m = mid(a, b)
          const k = `${m.x.toFixed(3)} ${m.y.toFixed(3)}`
          sides.set(k, [...(sides.get(k) ?? []), { g, len: dist(a, b) }])
        })
  })
  const out = groups.map(() => groups.map(() => 0))
  for (const s of sides.values())
    if (s.length === 2 && s[0].g !== s[1].g) {
      out[s[0].g][s[1].g] += s[0].len
      out[s[1].g][s[0].g] += s[0].len
    }
  return out
}

export type ColourIdea = { id: string; name: string; /** piece id to glass id */ glass: Map<string, string>; uses: GlassSheet[]; /** glass there isn't enough of */ short: GlassSheet[] }

/** Different `turn`s give different ideas from the same glass. */
export function colourIdeas(pieces: Piece[], assigned: Map<string, PieceAssignment>, library: GlassSheet[], turn = 0): ColourIdea[] {
  const groups = colourGroups(pieces, assigned).sort((a, b) => b.area - a.area)
  if (!groups.length) return []
  const owned = library.filter((g) => !g.isScrap && !g.parentId && g.type !== 'mirror' && stockOf(library, g) > 0)
  const glass = owned.length > 1 ? owned : library.filter((g) => !g.isScrap && !g.parentId)
  const tones = new Map(glass.map((g) => [g.id, toneOf(g.color)]))
  const near = touching(groups)
  const vivid = glass.filter((g) => !plain(tones.get(g.id)!)).sort((a, b) => tones.get(b.id)!.s - tones.get(a.id)!.s)
  const ideas: ColourIdea[] = []
  SCHEMES.forEach((sc, si) => {
    const key = vivid.length ? tones.get(vivid[(turn + (sc.id === 'one' ? 1 : 0)) % vivid.length].id)!.h : 0
    const fits = glass.map((g) => ({ g, fit: sc.fit(tones.get(g.id)!, key) })).filter((x) => x.fit > 0.15)
    if (fits.length < 2) return
    const left = new Map(fits.map(({ g }) => [g.id, stockOf(library, g)]))
    const picked: GlassSheet[] = []
    groups.forEach((gr, i) => {
      const rate = ({ g, fit }: (typeof fits)[0], n: number) => {
        const t = tones.get(g.id)!
        const len = near[i].reduce((a, b, j) => a + (j < i ? b : 0), 0)
        const contrast = len ? near[i].reduce((a, b, j) => a + (j < i ? (Math.min(0.45, apart(t, tones.get(picked[j].id)!)) / 0.45) * b : 0), 0) / len : 0.5
        const used = picked.filter((p) => p.id === g.id).length
        // the background sits back: paler and calmer than what is in front
        const calm = gr.edge && i < 2 ? (t.l - 0.5) * 0.5 - t.s * 0.15 : 0
        const chance = turn ? (((Math.sin((turn * 7 + si * 13 + i * 31 + n * 17) * 12.9898) * 43758.5453) % 1) + 1) % 1 * 0.55 : 0
        return fit * 0.8 + contrast * 0.9 + calm - used * 0.22 - (left.get(g.id)! < gr.area ? 0.35 : 0) + chance
      }
      const best = fits.map((f, n) => ({ g: f.g, r: rate(f, n) })).sort((a, b) => b.r - a.r)[0].g
      picked.push(best)
      left.set(best.id, left.get(best.id)! - gr.area)
    })
    const uses = [...new Set(picked)]
    // one flat colour isn't an idea
    if (uses.length < 2 && groups.length > 1) return
    const map = new Map(groups.flatMap((gr, i) => gr.pieces.map((p) => [p.id, picked[i].id] as const)))
    const same = (x: ColourIdea) => [...map].every(([p, g]) => x.glass.get(p) === g)
    if (ideas.some(same)) return
    ideas.push({ id: `${sc.id}${turn}`, name: sc.name, glass: map, uses, short: uses.filter((g) => left.get(g.id)! < 0) })
  })
  return ideas
}

/** Area of all the sheets of a glass, sq in. */
const stockOf = (library: GlassSheet[], g: GlassSheet) => library.reduce((t, x) => (familyOf(x) === familyOf(g) ? t + x.width * x.height * x.quantity : t), 0)
