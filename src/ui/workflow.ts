/** Where the design stands, step by step, for the tab badges and the Next step footer. */
import { usePieces } from '../store/analysis'
import { problemsOf, redesignsOf } from '../store/problems'
import { useStore, type Mode } from '../store/store'

export type StepStatus = { count: number; tone: 'todo' | 'warn' | 'ok'; text: string }

/** Open lead (gaps and hanging lines) and pieces without glass: cheap, kept live. */
export function useQuickStatus() {
  const { pieces, gaps, hanging, assigned } = usePieces()
  const library = useStore((s) => s.library)
  const open = gaps.length + hanging.length
  const have = new Set(library.map((g) => g.id))
  // glass that has been deleted from the library no longer counts, and bought pieces need none
  const unassigned = pieces.filter((p) => !assigned.get(p.id)?.ready && !have.has(assigned.get(p.id)?.glassId ?? '')).length
  return { pieces: pieces.length, open, gaps: gaps.length, hanging: hanging.length, unassigned }
}

/** What is left to fix, in words: “2 hanging lines, 1 gap and 3 problems”. */
export const openText = (q: { gaps: number; hanging: number }, problems = 0) =>
  [
    [q.hanging, 'hanging line'] as const,
    [q.gaps, 'gap'] as const,
    [problems, 'problem'] as const,
  ]
    .filter(([n]) => n)
    .map(([n, what]) => `${n} ${what}${n === 1 ? '' : 's'}`)
    .join(', ')
    .replace(/, (?=[^,]*$)/, ' and ')

/** Check problems now (use inside the Check tab or the footer, where they are wanted). */
export function useCheckSummary() {
  const project = useStore((s) => s.project)
  const symmetry = useStore((s) => s.symmetry)
  const library = useStore((s) => s.library)
  const { all, left } = problemsOf({ project, symmetry, library }, 'check')
  const count = (ps: typeof all, severity: 'error' | 'warning') => ps.filter((p) => p.group === 'cut' && p.severity === severity).length
  // what can't be cut stays on the list; a warning you've chosen to live with doesn't
  return { errors: count(all, 'error'), warnings: count(left, 'warning'), redesign: redesignsOf(all, left) }
}

export const STEP_ORDER: Mode[] = ['model', 'draw', 'glass', 'accessories', 'check', 'seams', 'layout', 'print', 'build']
/** The steps for a project: Model comes first for 3D objects and isn't there for flat panels. */
export const stepsFor = (is3d: boolean): Mode[] => (is3d ? STEP_ORDER : STEP_ORDER.slice(1))
export const STEP_LABELS: Record<Mode, string> = { model: 'Model', draw: 'Draw', glass: 'Glass', accessories: 'Accessories', check: 'Check', seams: 'Seams', layout: 'Sheets', print: 'Print', build: 'Build' }
