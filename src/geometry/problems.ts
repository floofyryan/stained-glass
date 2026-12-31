/**
 * Everything wrong with a design, one problem at a time: where it is, what is
 * wrong, and the fixes to choose from. Nothing is changed until a fix is taken.
 */
import type { LeadLine, PieceAssignment, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { lineLength } from './bezier'
import { ISSUE_LABEL, REDESIGN, type Issue, type IssueKind, type Show } from './checks'
import { closeGaps, fixLooseEnd, sticksOut, symmetricPoints } from './fixes'
import type { HangingLine } from './hanging'
import { repeatCopies } from './object3d'
import type { Panel } from './outline'
import { bbox, distToPolyBoundary, pointInShape } from './polygon'
import type { FixContext, Inspection } from './recheck'
import type { DetectResult, Gap, Piece } from './regions'
import { canStar, hasFixes, reliefFix, starFixes } from './relief'
import { dedupeLines, pointAt, sameLine, type Symmetry } from './shapes'
import { isSliver, sliverFixes, type Fix as PieceFix } from './slivers'
import { evenOut, middleOf, replaceLine, type SymmetryBreak } from './symmetryBreaks'
import { dist } from './vec'

export type ProblemGroup = 'gap' | 'hanging' | 'symmetry' | 'cut'

export type Fix = {
  /** the choice, as a short command: “Extend it” */
  name: string
  /** what it will do, in full */
  does: string
  /** its name in the timeline */
  step: string
  apply: (lines: LeadLine[]) => LeadLine[]
  /** the glass of every piece afterwards, where the fix has a say in it */
  glass?: PieceAssignment[]
  /** the pieces it changes, as they would be */
  pieces?: { outer: Pt[]; holes: Pt[][]; glassId?: string }[]
}

export type Problem = {
  /** the same from one look to the next, while the problem is there */
  key: string
  group: ProblemGroup
  kind: IssueKind | ProblemGroup
  /** errors stop the glass being cut or held; warnings are worth a look */
  severity: 'error' | 'warning'
  at: Pt
  title: string
  text: string
  /** “Between pieces 4 and 5” */
  where: string
  show: Show
  /** lines this one should match */
  like?: LeadLine[]
  /** where lead is missing */
  missing?: LeadLine[]
  pieceId?: string
  /** the check it comes from */
  issue?: Issue
  /** how to redraw it, where no simple fix will do */
  tip?: string
  /** the same problem in the matching places, put right by the same fix */
  mates: string[]
  fixes: () => Fix[]
}

export type Design = { lines: LeadLine[]; panel: Panel; symmetry: Symmetry; found: DetectResult; id: () => string }

const near = (p: Pt) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`
const gapKey = (p: Pt) => `gap:${near(p)}`
/** Two hinge lines can cross at their middles, so a line's ends go into its name too. */
function cutKey(i: Issue): string {
  const ends = i.number || !i.show.lines?.length ? null : bbox(i.show.lines.flatMap((l) => [l.p0, l.p1]))
  return `${i.kind}:${near(i.at)}${ends ? `:${near({ x: ends.minX, y: ends.minY })}:${near({ x: ends.maxX, y: ends.maxY })}` : ''}`
}
const list = (xs: (string | number)[]) => (xs.length < 2 ? String(xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const on = (s: Symmetry) => s.mode !== 'off'
const others = (n: number) => (n > 1 ? ` The same is done in the ${n - 1 === 1 ? 'matching place' : `${n - 1} matching places`}.` : '')

/** The pieces at a point (all those within reach of it). */
function piecesAt(pieces: Piece[], p: Pt, reach = 0.06): number[] {
  return pieces.filter((x) => pointInShape(p, x.outer, x.holes) || distToPolyBoundary(p, x.outer) < reach).map((x) => x.number)
}

const byPieces = (ns: number[]) => {
  const u = [...new Set(ns)].sort((a, b) => a - b)
  if (!u.length) return ''
  if (u.length === 1) return `In piece ${u[0]}`
  return u.length === 2 ? `Between pieces ${u[0]} and ${u[1]}` : `Between pieces ${list(u.slice(0, 4))}`
}

/** Lines, and their copies by symmetry, added to the design. */
function withCopies(lines: LeadLine[], add: LeadLine[], d: Design): LeadLine[] {
  const fresh = dedupeLines(add, lines)
  return [...lines, ...fresh, ...(on(d.symmetry) ? repeatCopies(add, d.symmetry, d.panel, lines, d.id) : [])]
}

// ---------------------------------------------------------------------------

export function gapProblems(d: Design): Problem[] {
  return d.found.gaps.map((g: Gap) => {
    const mates = on(d.symmetry) ? symmetricPoints(g.at, d.symmetry, d.panel).filter((q) => d.found.gaps.some((x) => dist(x.at, q) < 0.01)) : [g.at]
    const size = fmtIn(g.distance, 32)
    return {
      key: gapKey(g.at),
      group: 'gap',
      kind: 'gap',
      severity: 'error',
      at: { x: (g.at.x + g.to.x) / 2, y: (g.at.y + g.to.y) / 2 },
      title: `Gap of ${size}`,
      text: 'This line stops just short of the next one, so the pieces either side of it run together.',
      where: byPieces(piecesAt(d.found.pieces, g.at)),
      show: { lines: d.lines.filter((l) => dist(l.p0, g.at) < 1e-6 || dist(l.p1, g.at) < 1e-6), measure: [g.at, g.to], note: `${size} gap` },
      mates: mates.slice(1).map((q) => gapKey(d.found.gaps.find((x) => dist(x.at, q) < 0.01)!.at)),
      fixes: () => [{ name: 'Close the gap', does: `Move the end ${size} to meet the line.${others(mates.length)}`, step: 'Closed a gap', apply: (ls) => closeGaps(ls, d.found.gaps, g.at, on(d.symmetry) ? d.symmetry : null, d.panel) }],
    }
  })
}

const total = (ls: LeadLine[]) => ls.reduce((t, l) => t + lineLength(l), 0)

export function hangingProblems(d: Design, hanging: HangingLine[]): Problem[] {
  const sym = on(d.symmetry) ? d.symmetry : null
  return hanging.map(({ line, ends }) => {
    const out = ends.map((e) => sticksOut(line, e, d.lines, d.panel))
    // a line that crosses nothing has no part worth keeping
    const whole = out.includes(null)
    const both = ends.length > 1
    const at = both ? middleOf(line) : line[ends[0]]
    const mates = sym
      ? hanging.filter((h) => h.line.id !== line.id && h.ends.some((e) => ends.some((x) => symmetricPoints(line[x], sym, d.panel).some((q) => dist(q, h.line[e]) < 0.01)))).map((h) => `hanging:${h.line.id}`)
      : []
    const go = (how: 'extend' | 'trim') => (ls: LeadLine[]) => ends.reduce((acc, e) => fixLooseEnd(acc, d.found.looseEnds, line[e], how, sym, d.panel, d.id), ls)
    return {
      key: `hanging:${line.id}`,
      group: 'hanging',
      kind: 'hanging',
      severity: 'error',
      at,
      title: whole ? (both ? 'Neither end is joined' : 'One end isn’t joined') : both ? 'Both ends stick out' : `One end sticks out ${fmtIn(out[0]!)}`,
      text: 'Every line has to join another line or the edge at both ends. This one closes no piece, so there is nothing for it to hold.',
      where: byPieces(piecesAt(d.found.pieces, line[ends[0]])),
      show: { lines: [line], note: whole ? (both ? 'Joins nothing' : 'Not joined') : `${fmtIn(out[0]!)} too long` },
      mates,
      fixes: () => {
        const n = mates.length + 1
        const extend: Fix = { name: 'Extend it', does: `Carry the line straight on to the next line or the edge.${others(n)}`, step: 'Extended a hanging line', apply: go('extend') }
        const trim: Fix = whole
          ? { name: 'Remove it', does: `Take this line out.${others(n)}`, step: 'Removed a hanging line', apply: go('trim') }
          : { name: 'Trim it', does: `Cut the line back to where it last joins.${others(n)}`, step: 'Trimmed a hanging line', apply: go('trim') }
        // whichever changes less comes first; carrying on to nowhere is no fix
        const before = total(d.lines)
        const grown = total(extend.apply(d.lines)) - before
        if (grown < 1e-6) return [trim]
        return grown <= before - total(trim.apply(d.lines)) ? [extend, trim] : [trim, extend]
      },
    }
  })
}

/** Which side of the panel a line is on, where that means something. */
function sideOf(l: LeadLine, s: Symmetry, panel: Panel): string {
  const m = middleOf(l)
  if (s.mode === 'mirror-x') return m.x > panel.width / 2 ? 'on the right' : 'on the left'
  if (s.mode === 'mirror-y') return m.y > panel.height / 2 ? 'at the bottom' : 'at the top'
  return ''
}

export function symmetryProblems(d: Design, breaks: SymmetryBreak[]): Problem[] {
  const s = d.symmetry
  const pieces = d.found.pieces
  const whereIs = (l: LeadLine) => byPieces(piecesAt(pieces, pointAt(l, 0.47)))
  return breaks.map((b): Problem => {
    const base = { group: 'symmetry' as const, kind: 'symmetry' as const, severity: 'warning' as const, mates: [] }
    if (b.kind === 'off') {
      const by = fmtIn(b.by, 32)
      const [here, there] = [sideOf(b.other, s, d.panel), sideOf(b.line, s, d.panel)]
      return {
        ...base,
        key: `symmetry:${b.line.id}:${b.other.id}`,
        at: middleOf(b.other),
        title: s.mode === 'mirror-x' ? 'Left and right don’t match' : s.mode === 'mirror-y' ? 'Top and bottom don’t match' : 'Two copies don’t match',
        text: `This line${here && ` ${here}`} is up to ${by} away from matching its partner${there && ` ${there}`}.`,
        where: whereIs(b.other),
        show: { lines: [b.other], measure: [b.from, b.to], note: `${by} out` },
        like: [b.line],
        fixes: () => {
          const back = repeatCopies([b.other], s, d.panel, [], d.id).sort((x, y) => dist(middleOf(x), middleOf(b.line)) - dist(middleOf(y), middleOf(b.line)))[0]
          const move = (from: LeadLine, to: LeadLine, side: string): Fix => ({
            name: side ? `Move the one ${side}` : from === b.other ? 'Move this one' : 'Move the other one',
            does: `Move the line${side && ` ${side}`} to ${s.mode.startsWith('mirror') ? 'mirror' : 'match'} its partner. Lines joined to it come along.`,
            step: 'Matched a line to its partner',
            apply: (ls) => replaceLine(ls, from, to),
          })
          return [move(b.other, b.copy, here), ...(back ? [move(b.line, back, there)] : [])]
        },
      }
    }
    if (b.kind === 'uneven') {
      const by = fmtIn(b.by, 32)
      return {
        ...base,
        key: `symmetry:${b.line.id}:self`,
        at: middleOf(b.line),
        title: 'Not the same on both sides',
        text: `This line lies on the mirror line, but it is up to ${by} different from one side to the other.`,
        where: whereIs(b.line),
        show: { lines: [b.line], measure: [b.from, b.to], note: `${by} out` },
        fixes: () => [{ name: 'Even it out', does: 'Move the line halfway, so both sides are the same. Lines joined to it come along.', step: 'Evened out a line', apply: (ls) => replaceLine(ls, b.line, evenOut(b.line, b.copy)) }],
      }
    }
    const n = b.copies.length
    const side = n === 1 ? sideOf(b.copies[0], s, d.panel) : ''
    const alone = n >= b.of
    return {
      ...base,
      key: `symmetry:${b.line.id}:missing`,
      at: middleOf(b.line),
      title: n === 1 ? `No copy${side && ` ${side}`}` : `${n} copies missing`,
      text: s.mode === 'faces' ? `This line isn’t on ${n === 1 ? 'the matching face' : `${n} matching faces`}.` : n === 1 ? `Nothing${side && ` ${side}`} matches this line.` : `This line should be repeated ${b.of} times, but ${alone ? 'none of the copies are' : `${n} of the copies aren’t`} there.`,
      where: whereIs(b.line),
      show: { lines: [b.line], note: n === 1 ? 'No copy' : `${n} copies missing` },
      missing: b.copies,
      fixes: () => [
        {
          name: n === 1 ? 'Add the copy' : `Add the ${n} copies`,
          does: n === 1 ? `Draw the matching line${side && ` ${side}`}.` : 'Draw the line in each place it is missing.',
          step: 'Added a matching line',
          // copies cut off by the panel edge have copies of their own, so repeat until nothing new appears
          apply: (ls) => {
            let [all, add] = [[...ls, ...b.copies], b.copies]
            for (let round = 0; round < 4 && add.length; round++) all = [...all, ...(add = repeatCopies(add, s, d.panel, all, d.id))]
            return all
          },
        },
        ...(alone ? [{ name: 'Remove this line', does: 'Take this line out, so there is nothing to match.', step: 'Removed an unmatched line', apply: (ls: LeadLine[]) => ls.filter((l) => l.id !== b.line.id) }] : []),
      ],
    }
  })
}

// ---------------------------------------------------------------------------

/** What the glass fixes are tried on: worked out only when a fix is asked for. */
export type Look = () => { ctx: FixContext; ins: Inspection }

const STEP: Record<PieceFix['kind'], string> = { merge: 'Merged a small piece', nudge: 'Widened a small piece', relief: 'Added a relief line', star: 'Split into points' }
const DOES: Record<PieceFix['kind'], string> = {
  merge: 'Take out the lead between them, so they are cut as one piece.',
  nudge: 'Move a line a little to make the piece wide enough.',
  relief: 'Run a line from the corner, so neither part has an inside corner there.',
  star: 'Cut the shape into pieces with no inside corners.',
}
const sentence = (s?: string) => (s ? ` ${s}${/[.!?]$/.test(s) ? '' : '.'}` : '')

/** A fix that was tried on the whole design first, lines and glass together. */
const tried = (f: PieceFix): Fix => ({
  name: f.label,
  does: `${DOES[f.kind]}${sentence(f.note)}${others(f.copies)}`,
  step: STEP[f.kind],
  apply: () => f.after.design.lines,
  glass: f.after.design.assignments,
  pieces: f.pieces.map((p) => ({ outer: p.outer, holes: p.holes, glassId: f.after.assigned.get(p.id)?.glassId })),
})

export function cutProblems(d: Design, issues: Issue[], look?: Look): Problem[] {
  // two pieces can have the same thing wrong at the same spot, such as a sharp point each side of a line
  const seen = new Map<string, number>()
  const keys = new Map(issues.map((i) => {
    const k = cutKey(i), n = (seen.get(k) ?? 0) + 1
    seen.set(k, n)
    return [i, n > 1 ? `${k}#${n}` : k]
  }))
  return issues.map((i): Problem => {
    const mates = on(d.symmetry)
      ? issues.filter((x) => x !== i && x.kind === i.kind && symmetricPoints(i.at, d.symmetry, d.panel).some((q) => dist(q, x.at) < 0.02)).map((x) => keys.get(x)!)
      : []
    return {
      key: keys.get(i)!,
      group: 'cut',
      kind: i.kind,
      severity: i.severity,
      at: i.at,
      title: ISSUE_LABEL[i.kind],
      text: i.message,
      where: i.number ? `Piece ${i.number}` : 'Panel',
      show: i.show,
      issue: i,
      tip: REDESIGN[i.kind],
      ...(i.number ? { pieceId: i.pieceId } : {}),
      mates,
      fixes: () => {
        if (i.split && !hasFixes(i)) {
          const [p0, p1] = i.split
          return [{ name: 'Add a line here', does: `Split the piece along the green line.${others(mates.length + 1)}`, step: `Split piece ${i.number}`, apply: (ls) => withCopies(ls, [{ id: d.id(), p0, p1 }], d) }]
        }
        if (!look || !hasFixes(i)) return []
        const { ctx, ins } = look()
        const found = isSliver(i) ? sliverFixes(ctx, ins, i.pieceId) : canStar(i) ? starFixes(ctx, ins, i) : [reliefFix(ctx, ins, i)]
        return found.flatMap((f) => (f ? [tried(f)] : []))
      },
    }
  })
}

/** What a fix changes: the lead it takes away and the lead it puts there. */
export function changesOf(before: LeadLine[], after: LeadLine[]): { gone: LeadLine[]; come: LeadLine[] } {
  const was = new Map(before.map((l) => [l.id, l]))
  const now = new Map(after.map((l) => [l.id, l]))
  const moved = (a: LeadLine, b: LeadLine | undefined) => !b || (a !== b && !sameLine(a, b))
  return { gone: before.filter((l) => moved(l, now.get(l.id))), come: after.filter((l) => moved(l, was.get(l.id))) }
}
