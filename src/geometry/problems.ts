/**
 * Everything wrong with a design, one problem at a time: where it is, what is
 * wrong, and the fixes to choose from. Nothing is changed until a fix is taken.
 */
import type { LeadLine, Pt } from '../model/types'
import { fmtIn } from '../model/units'
import { lineLength } from './bezier'
import { ISSUE_LABEL, type Issue, type IssueKind, type Show } from './checks'
import { closeGaps, fixLooseEnd, sticksOut, symmetricPoints } from './fixes'
import type { HangingLine } from './hanging'
import { repeatCopies } from './object3d'
import type { Panel } from './outline'
import { bbox, distToPolyBoundary, pointInShape } from './polygon'
import { detectPieces, type DetectResult, type Gap, type Piece } from './regions'
import { dedupeLines, pointAt, sameLine, type Symmetry } from './shapes'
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

/** Take out the line that joins a small piece to its neighbour over the longest run, if that leaves nothing hanging. */
function mergeFix(piece: Piece, d: Design): Fix | null {
  const look = (ls: LeadLine[]) => detectPieces(d.panel.width, d.panel.height, [...d.panel.folds, ...ls], d.panel.rect ? {} : { outline: d.panel.lines })
  const open = d.found.looseEnds.length + d.found.gaps.length
  /** the part of each line that runs along the piece, and how long that is */
  const beside = d.lines
    .map((l) => ({ l, part: [0.1, 0.3, 0.5, 0.7, 0.9].filter((t) => distToPolyBoundary(pointAt(l, t), piece.outer) < 0.03).length / 5 }))
    .filter((c) => c.part > 0)
    .map((c) => ({ ...c, run: c.part * lineLength(c.l) }))
    .sort((a, b) => b.run - a.run)
  for (const { l } of beside.slice(0, 8)) {
    const copies = on(d.symmetry) ? repeatCopies([l], d.symmetry, d.panel, [], d.id) : []
    const gone = new Set(d.lines.filter((x) => x.id === l.id || copies.some((c) => sameLine(x, c, 1e-3))).map((x) => x.id))
    const after = look(d.lines.filter((x) => !gone.has(x.id)))
    if (after.pieces.length !== d.found.pieces.length - gone.size || after.looseEnds.length + after.gaps.length > open) continue
    const next = d.found.pieces.find((x) => x.id !== piece.id && distToPolyBoundary(middleOf(l), x.outer) < 0.03)
    return {
      name: next ? `Join it to piece ${next.number}` : 'Join it to its neighbour',
      does: `Take out the line between them, so they are cut as one piece.${others(gone.size)}`,
      step: 'Joined a small piece to its neighbour',
      apply: (ls) => ls.filter((x) => !gone.has(x.id)),
    }
  }
  // a small piece on its own inside another: every line round it goes
  const round = new Set(beside.filter((c) => c.part === 1).map((c) => c.l.id))
  const after = round.size > 1 ? look(d.lines.filter((x) => !round.has(x.id))) : null
  if (!after || after.pieces.length !== d.found.pieces.length - 1 || after.looseEnds.length + after.gaps.length > open) return null
  return { name: 'Take it out', does: 'Remove the lines round it, so it becomes part of the piece it sits in.', step: 'Took out a small piece', apply: (ls) => ls.filter((x) => !round.has(x.id)) }
}

export function cutProblems(d: Design, issues: Issue[]): Problem[] {
  return issues.map((i): Problem => {
    const mates = on(d.symmetry)
      ? issues.filter((x) => x !== i && x.kind === i.kind && symmetricPoints(i.at, d.symmetry, d.panel).some((q) => dist(q, x.at) < 0.02)).map(cutKey)
      : []
    return {
      key: cutKey(i),
      group: 'cut',
      kind: i.kind,
      severity: i.severity,
      at: i.at,
      title: ISSUE_LABEL[i.kind],
      text: i.message,
      where: i.number ? `Piece ${i.number}` : 'Panel',
      show: i.show,
      ...(i.number ? { pieceId: i.pieceId } : {}),
      mates,
      fixes: () => {
        if (i.split) {
          const [p0, p1] = i.split
          return [{ name: 'Add a line here', does: `Split the piece along the green line.${others(mates.length + 1)}`, step: `Split piece ${i.number}`, apply: (ls) => withCopies(ls, [{ id: d.id(), p0, p1 }], d) }]
        }
        const piece = i.kind === 'tiny' || i.kind === 'narrow' ? d.found.pieces.find((p) => p.id === i.pieceId) : undefined
        const join = piece && mergeFix(piece, d)
        return join ? [join] : []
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
