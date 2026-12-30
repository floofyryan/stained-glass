/** Where the design stands, step by step, for the tab badges and the Next step footer. */
import { usePieces, useIssues } from '../store/analysis'
import { useStore, type Mode } from '../store/store'

export type StepStatus = { count: number; tone: 'todo' | 'warn' | 'ok'; text: string }

/** Open lead (gaps and loose ends) and pieces without glass: cheap, kept live. */
export function useQuickStatus() {
  const { pieces, gaps, looseEnds, assigned } = usePieces()
  const library = useStore((s) => s.library)
  // each open place counts once (the line leading to it isn't another)
  const open = gaps.length + looseEnds.length
  const have = new Set(library.map((g) => g.id))
  // glass that has been deleted from the library no longer counts
  const unassigned = pieces.filter((p) => !have.has(assigned.get(p.id)?.glassId ?? '')).length
  return { pieces: pieces.length, open, unassigned }
}

/** Check problems now (use inside the Check tab or the footer, where they are wanted). */
export function useCheckSummary() {
  const issues = useIssues()
  return { errors: issues.filter((i) => i.severity === 'error').length, warnings: issues.filter((i) => i.severity !== 'error').length }
}

export const STEP_ORDER: Mode[] = ['model', 'draw', 'glass', 'check', 'seams', 'layout', 'print']
/** The steps for a project: Model comes first for 3D objects and isn't there for flat panels. */
export const stepsFor = (is3d: boolean): Mode[] => (is3d ? STEP_ORDER : STEP_ORDER.slice(1))
export const STEP_LABELS: Record<Mode, string> = { model: 'Model', draw: 'Draw', glass: 'Glass', check: 'Check', seams: 'Seams', layout: 'Sheets', print: 'Print' }
