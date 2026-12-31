/** What counts as too small to cut: larger limits offered for larger panels. */
import { useState } from 'react'
import { sameLimits, suggestedLimits, usualLimits, type SizeLimits } from '../geometry/limits'
import { panelOf } from '../geometry/outline'
import { fmtIn } from '../model/units'
import { useStore } from '../store/store'

const inWords = (l: SizeLimits) => `${+l.minArea.toFixed(2)} sq in and ${fmtIn(l.minWidth)} wide`
const applyLimits = (l: SizeLimits) => useStore.getState().update((p) => ({ ...p, checks: { ...p.checks, minArea: l.minArea, minWidth: l.minWidth } }), { label: 'Check limits', kind: 'settings' })
const keptKey = (id: string) => `gs-limits-kept-${id}`

/** A big panel still on the usual limits: suggest larger ones, once. */
export function LimitsOffer() {
  const project = useStore((s) => s.project)
  const [kept, setKept] = useState<string | null>(null)
  const want = suggestedLimits(panelOf(project.width, project.height, project.shape))
  if (kept === project.id || localStorage.getItem(keptKey(project.id)) || !usualLimits(project.checks) || sameLimits(want, project.checks)) return null
  return (
    <div className="limits-offer">
      <p>
        This is a large {project.shape?.object ? 'object' : 'panel'}, so small pieces are fiddly to cut and get lost at a distance. Flag anything under {inWords(want)}, instead of {inWords(project.checks)}?
      </p>
      <div className="fix-all-row">
        <button className="small-btn" onClick={() => applyLimits(want)}>
          Use larger limits
        </button>
        <button
          className="link"
          onClick={() => {
            setKept(project.id)
            localStorage.setItem(keptKey(project.id), '1')
          }}
        >
          Keep as they are
        </button>
      </div>
    </div>
  )
}

/** In the Limits section: what suits this size of panel, whenever that isn't what's set. */
export function LimitsHint() {
  const project = useStore((s) => s.project)
  const want = suggestedLimits(panelOf(project.width, project.height, project.shape))
  if (sameLimits(want, project.checks)) return null
  return (
    <p className="hint">
      Suggested for this size: at least {inWords(want)}.{' '}
      <button className="link" onClick={() => applyLimits(want)}>
        Use these
      </button>
    </p>
  )
}
