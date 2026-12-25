/** Where the design stands, step by step, for the tab badges and the Next step footer. */
import { usePieces, useIssues } from '../store/analysis'
import type { Mode } from '../store/store'

export type StepStatus = { count: number; tone: 'todo' | 'warn' | 'ok'; text: string }

/** Open lead (gaps and loose ends) and pieces without glass: cheap, kept live. */
export function useQuickStatus() {
  const { pieces, gaps, looseEnds, dangling, assigned } = usePieces()
  const open = gaps.length + looseEnds.length + dangling.length
  const unassigned = pieces.filter((p) => !assigned.get(p.id)?.glassId).length
  return { pieces: pieces.length, open, unassigned }
}

/** Check problems now (use inside the Check tab or the footer, where they are wanted). */
export function useCheckSummary() {
  const issues = useIssues()
  return { errors: issues.filter((i) => i.severity === 'error').length, warnings: issues.filter((i) => i.severity !== 'error').length }
}

export const STEP_ORDER: Mode[] = ['draw', 'glass', 'check', 'seams', 'layout', 'print']
export const STEP_LABELS: Record<Mode, string> = { draw: 'Draw', glass: 'Glass', check: 'Check', seams: 'Seams', layout: 'Sheets', print: 'Print' }
