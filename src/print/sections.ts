/**
 * Printing a panel section by section: each section becomes a drawing of its
 * own, with its own pattern, templates and a build sheet. Also draws
 * reinforcing bars and section breaks onto a pattern.
 */
import { leadInside, type Section } from '../geometry/sections'
import { BAR_WIDTH, barInside, estimateWeight, type Edge } from '../geometry/structure'
import { closestOnPoly, pointInShape } from '../geometry/polygon'
import { eachCopper } from '../geometry/copper'
import type { Panel } from '../geometry/outline'
import { clipLinesToPanel } from '../geometry/shapes'
import { cross, dist, lerp, norm, perp, scale, sub } from '../geometry/vec'
import type { Bar, LeadLine, Pt, SeamMethod } from '../model/types'
import { fmtIn } from '../model/units'
import { contentBox, patternDrawing, templatePages, tiledPages, type Drawing, type DrawOptions, type PackedTemplates, type Page, type PageSpec, type Prim, type PrintSource } from './layout'

export type SectionSource = { section: Section; src: PrintSource; bars: Bar[] }
export const BUILD_SHEET = 'build sheet'

const partOf = (s: Section): Panel => {
  const lines = [s.outer, ...s.holes].flatMap((r, i) => ringLines(`part${i}-`, r))
  return { width: s.bbox.maxX, height: s.bbox.maxY, shape: { kind: 'custom' }, rect: false, lines, poly: s.outer, polys: [s.outer, ...s.holes], folds: [] }
}
const touches = (s: Section, p: Pt) => pointInShape(p, s.outer, s.holes) || closestOnPoly(p, s.outer).d < 0.05

const ringLines = (id: string, r: Pt[]): LeadLine[] => r.map((p, i) => ({ id: `${id}${i}`, p0: p, p1: r[(i + 1) % r.length] }))

/** One section as a panel of its own, moved to the top left corner. Pieces keep their numbers from the whole panel. */
export function sectionSource(whole: PrintSource, section: Section, bars: Bar[]): SectionSource {
  const { minX, minY, maxX, maxY } = section.bbox
  const mv = (p: Pt): Pt => ({ x: p.x - minX, y: p.y - minY })
  const line = (l: LeadLine): LeadLine => ({ id: l.id, p0: mv(l.p0), p1: mv(l.p1), ...(l.c1 && l.c2 ? { c1: mv(l.c1), c2: mv(l.c2) } : {}) })
  const cuts = new Map(whole.cutting.map((c) => [c.pieceId, c]))
  const pieces = section.pieces.filter((p) => cuts.has(p.id))
  return {
    section,
    bars: bars.flatMap((b) => barInside(b, section.outer, section.holes).map(([p, q], i) => ({ id: `${b.id}/${i}`, a: mv(p), b: mv(q) }))),
    src: {
      ...whole,
      width: maxX - minX,
      height: maxY - minY,
      outline: ringLines('edge', section.outer).map(line),
      lines: [...leadInside(section, whole.lines), ...section.holes.flatMap((h, i) => ringLines(`hole${i}-`, h))].map(line),
      pieces: pieces.map((p) => ({ ...p, outer: p.outer.map(mv), holes: p.holes.map((h) => h.map(mv)), label: mv(p.label) })),
      cutting: pieces.map((p) => {
        const c = cuts.get(p.id)!
        return { ...c, outline: c.outline.map(mv), holes: c.holes.map((h) => h.map(mv)) }
      }),
      seamTags: undefined,
      // each hanger goes on the section whose edge it sits on
      hangers: whole.hangers?.filter((h) => closestOnPoly(h, section.outer).d < 0.02).map(mv),
      paint: whole.paint?.map((s) => ({ ...s, pts: s.pts.map(mv) })),
      copper: whole.copper && eachCopper(whole.copper, (ls) => clipLinesToPanel(ls, partOf(section), 'inside', () => '')).map((c) => ({ ...c, ...line(c) })),
      fittings: whole.fittings?.filter((f) => touches(section, f.of.at)).map((f) => ({ ...f, pts: f.pts.map(mv) })),
    },
  }
}

const SHOW = '#b0402a'

/** Add reinforcing bars (dashed outlines with their length) and section breaks (white dashes in the lead) to a pattern. */
export function markStructure(d: Drawing, bars: Bar[], cuts: Edge[] = []): Drawing {
  if (!bars.length && !cuts.length) return d
  const prims: Prim[] = cuts.map(([p, q]) => ({ kind: 'poly', pts: [p, q], closed: false, stroke: '#ffffff', width: 0.03, dash: [0.12, 0.1] }))
  for (const b of bars) {
    const n = scale(perp(norm(sub(b.b, b.a))), BAR_WIDTH / 2)
    const pts = [
      { x: b.a.x + n.x, y: b.a.y + n.y },
      { x: b.b.x + n.x, y: b.b.y + n.y },
      { x: b.b.x - n.x, y: b.b.y - n.y },
      { x: b.a.x - n.x, y: b.a.y - n.y },
    ]
    prims.push({ kind: 'poly', pts, closed: true, stroke: SHOW, width: 0.02, dash: [0.1, 0.07] })
    // the label sits clear of the bar, often enough that most pages show one
    const flat = Math.abs(cross(norm(sub(b.b, b.a)), { x: 1, y: 0 })) < 0.7
    const times = Math.max(1, Math.floor(dist(b.a, b.b) / 8))
    for (let i = 0; i < times; i++) {
      const at = lerp(b.a, b.b, (i + 0.4) / times)
      prims.push({ kind: 'text', x: at.x + (flat ? 0 : 0.28), y: at.y - (flat ? 0.28 : 0), size: 0.13, text: `Bar ${fmtIn(dist(b.a, b.b))}`, anchor: flat ? 'middle' : 'start', bold: true, color: SHOW })
    }
  }
  return { ...d, prims: [...d.prims, ...prims] }
}

/** The bench sheet for one section: its size, and which pieces to cut from which glass. */
export function buildSheet(s: SectionSource, project: string, method: SeamMethod, spec: PageSpec): Page[] {
  const b = contentBox(spec)
  const { section, src } = s
  const w = estimateWeight(section, section.pieces, s.bars.map((x) => ({ ...x, a: back(x.a, section), b: back(x.b, section) })), method)
  const lib = new Map(src.library.map((g) => [g.id, g]))
  const groups = new Map<string, number[]>()
  for (const p of section.pieces) {
    const name = src.assigned.get(p.id)?.ready?.name ?? lib.get(src.assigned.get(p.id)?.glassId ?? '')?.name ?? 'No glass chosen'
    groups.set(name, [...(groups.get(name) ?? []), p.number])
  }
  const title = `${section.name} – ${BUILD_SHEET}`
  const pages: Page[] = []
  let prims: Prim[] = []
  let y = b.y
  const flush = () => {
    pages.push({ width: spec.width, height: spec.height, prims, title })
    prims = []
    y = b.y
  }
  const row = (text: string, size: number, step: number, bold = false, color?: string) => {
    if (y + step > b.y + b.h) flush()
    y += step
    prims.push({ kind: 'text', x: b.x, y, size, text, bold, color })
  }
  row(`${project}: ${section.name}`, 0.22, 0.3, true)
  row(`${fmtIn(src.width)} × ${fmtIn(src.height)} · ${section.pieces.length} pieces · about ${Math.max(1, Math.round(w.total))} lb (a rough estimate)`, 0.13, 0.32, false, '#333333')
  if (s.bars.length) row(`Reinforcing bars: ${s.bars.map((x) => fmtIn(dist(x.a, x.b))).join(', ')}`, 0.13, 0.26)
  row('Pieces to cut', 0.15, 0.45, true)
  const perLine = Math.max(4, Math.floor(b.w / 0.36))
  for (const [name, nums] of [...groups].sort((p, q) => p[0].localeCompare(q[0]))) {
    row(`${name} · ${nums.length} piece${nums.length === 1 ? '' : 's'}`, 0.13, 0.3, true)
    const sorted = [...nums].sort((p, q) => p - q)
    for (let i = 0; i < sorted.length; i += perLine) row(sorted.slice(i, i + perLine).join(', '), 0.13, 0.21)
  }
  row('Numbers are the same as on the whole pattern.', 0.11, 0.35, false, '#555555')
  flush()
  return pages
}
const back = (p: Pt, s: Section): Pt => ({ x: p.x + s.bbox.minX, y: p.y + s.bbox.minY })

export type SectionPrint = { build: Page[]; pattern: Page[]; templates: Page[] }
/** How to lay a section out, where it differs from plain pages of `spec`. */
export type SectionPaper = { pattern?: (d: Drawing, name: string) => Page[]; templates?: PageSpec; packed?: PackedTemplates; /** what the templates are drawn from, when they are reversed */ cut?: PrintSource }

/** One section's pages. The build sheet is always on plain pages of `spec`. */
export function sectionPrint(s: SectionSource, o: DrawOptions, spec: PageSpec, project: string, method: SeamMethod, include: { pattern: boolean; templates: boolean }, paper: SectionPaper = {}): SectionPrint {
  const name = s.section.name
  const lay = paper.pattern ?? ((d: Drawing, n: string) => tiledPages(d, spec, n))
  return {
    build: include.pattern || include.templates ? buildSheet(s, project, method, spec) : [],
    pattern: include.pattern ? lay(markStructure(patternDrawing(s.src, o), s.bars), `${project} – ${name} – pattern`) : [],
    templates: include.templates
      ? templatePages(paper.cut ?? s.src, o, paper.templates ?? spec, paper.packed).map((p) => ({
          ...p,
          title: `${name}: ${p.title}`,
          prims: p.prims.map((x) => (x.kind === 'text' && /^(Cutting templates|Large template) \d/.test(x.text) ? { ...x, text: `${name}: ${x.text}` } : x)),
        }))
      : [],
  }
}

/** Every page for the chosen sections, one section after another. */
export const inTurn = (list: SectionPrint[]): Page[] => list.flatMap((s) => [...s.build, ...s.pattern, ...s.templates])
