import type { LayoutPlan } from '../store/analysis'
import { planner } from '../store/layoutPlanner'

/** How far along the sheet layout is, while it's being worked out in the background. */
export function LayoutProgress({ plan }: { plan: LayoutPlan }) {
  if (plan.pending.length) {
    const percent = Math.round(plan.progress * 100)
    const colours = plan.pending.length
    return (
      <div className="layout-progress" role="status">
        <span>
          Working out the layout… {colours} colour{colours === 1 ? '' : 's'} to go
        </span>
        <progress max={100} value={percent} aria-label="Layout progress" />
      </div>
    )
  }
  if (plan.failed.length)
    return (
      <div className="layout-progress bad" role="alert">
        <span>
          The layout for {plan.failed.length} colour{plan.failed.length === 1 ? '' : 's'} couldn't be worked out.{' '}
          <button className="link" onClick={() => planner.retry()}>
            Try again
          </button>
        </span>
      </div>
    )
  return null
}
