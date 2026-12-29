/** Where the design stands, step by step, for the tab badges and the Next step footer. */
import { redesigns } from '../geometry/checks'
import { needsGlass } from '../model/glass'
import { usePieces, useIssues } from '../store/analysis'
import type { Mode } from '../store/store'

export type StepStatus = { count: number; tone: 'todo' | 'warn' | 'ok'; text: string }

/** Open lead (gaps and loose ends) and pieces without glass: cheap, kept live. */
export function useQuickStatus() {
  const { pieces, gaps, looseEnds, dangling, assigned } = usePieces()
  // loose lead nearly always shows as a loose end; its length in little pieces is not a count of problems
  const open = gaps.length + looseEnds.length || (dangling.length ? 1 : 0)
  const unassigned = pieces.filter((p) => needsGlass(assigned.get(p.id))).length
  return { pieces: pieces.length, open, unassigned }
}

/** Check problems now (use inside the Check tab or the footer, where they are wanted). */
export function useCheckSummary() {
  const issues = useIssues()
  return { errors: issues.filter((i) => i.severity === 'error').length, warnings: issues.filter((i) => i.severity !== 'error').length, redesign: redesigns(issues).length }
}

export const STEP_ORDER: Mode[] = ['model', 'draw', 'glass', 'check', 'seams', 'layout', 'print', 'build']
/** The steps for a project: Model comes first for 3D objects and isn't there for flat panels. */
export const stepsFor = (is3d: boolean): Mode[] => (is3d ? STEP_ORDER : STEP_ORDER.slice(1))
export const STEP_LABELS: Record<Mode, string> = { model: 'Model', draw: 'Draw', glass: 'Glass', check: 'Check', seams: 'Seams', layout: 'Sheets', print: 'Print', build: 'Build' }
