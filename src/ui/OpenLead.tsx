import type { ProblemGroup } from '../geometry/problems'
import { showProblem, useProblems, useShown } from '../store/problems'
import { useStore } from '../store/store'

const HEAD: Partial<Record<ProblemGroup, { tone: 'bad' | 'warn'; head: (n: number) => string; hint: string }>> = {
  gap: { tone: 'bad', head: (n) => `${n} gap${n > 1 ? 's' : ''}`, hint: 'A line that stops just short of another leaves the piece open.' },
  hanging: { tone: 'warn', head: (n) => `${n} hanging line${n > 1 ? 's' : ''}`, hint: 'Every line needs to join another line or the edge at both ends.' },
  symmetry: { tone: 'warn', head: (n) => `Symmetry broken in ${n} place${n > 1 ? 's' : ''}`, hint: 'The lines that glow don’t match across the design. Dashes show where a copy is missing.' },
}

/** Rows shown before “more”: the review goes through the rest. */
const ROWS = 12

/** Gaps, hanging lines and lines that break the symmetry. Click one to see where it is and what would fix it. */
export function OpenLead() {
  const drawn = useStore((s) => s.project.lines.length > 0)
  const { all, left } = useProblems()
  if (!drawn) return null
  const groups = (['gap', 'hanging', 'symmetry'] as const).filter((g) => all.some((p) => p.group === g))
  const closed = !all.some((p) => p.group === 'gap' || p.group === 'hanging')
  return (
    <>
      {groups.map((g) => (
        <Group key={g} group={g} />
      ))}
      {closed && !left.some((p) => p.group === 'symmetry') && <p className="ok">Every line joins up at both ends. No gaps.</p>}
    </>
  )
}

function Group({ group }: { group: 'gap' | 'hanging' | 'symmetry' }) {
  const { all, left } = useProblems()
  const { problem } = useShown()
  const h = HEAD[group]!
  const total = all.filter((p) => p.group === group).length
  const rows = left.filter((p) => p.group === group)
  // open lead still counts when you leave it: the piece can't be cut. Symmetry is up to you.
  const n = group === 'symmetry' ? rows.length : total
  return (
    <div className="issue-group">
      {n > 0 && (
        <div className={`issue-head ${h.tone}`}>
          {h.head(n)}
          {rows.length > 0 && (
            <button className="link" onClick={() => showProblem(rows[0], left, { yes: 0, no: 0 })} title="Go through them one at a time, and accept or decline each fix">
              {rows.length > 1 ? 'Review' : 'Show me'}
            </button>
          )}
        </div>
      )}
      {rows.length > 0 && <p className="hint">{h.hint}</p>}
      {rows.slice(0, ROWS).map((p) => (
        <button key={p.key} className={`issue row-btn ${p.key === problem?.key ? 'picked' : ''}`} onClick={() => showProblem(p, left)} title="Show this one on the drawing">
          <span>{p.title}</span>
          <span className="issue-where">{p.where.replace('Between pieces', 'Pieces').replace(' and ', ', ')}</span>
        </button>
      ))}
      {rows.length > ROWS && <p className="hint">And {rows.length - ROWS} more. “Review” goes through every one.</p>}
      <LeftAsIs of={[group]} />
    </div>
  )
}

/** How many you chose to leave, and a way to see them again. */
export function LeftAsIs({ of }: { of: ProblemGroup[] }) {
  const { declined } = useProblems()
  const mine = declined.filter((p) => of.includes(p.group))
  if (!mine.length) return null
  return (
    <p className="hint">
      {mine.length} left as {mine.length === 1 ? 'it is' : 'they are'}.{' '}
      <button className="link" onClick={() => {
          const { decline, review, set } = useStore.getState()
          decline(mine.map((p) => p.key), false)
          if (review) set({ review: { ...review, no: 0 } })
        }}>
        Ask me again
      </button>
    </p>
  )
}
