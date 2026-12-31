import { hangerSpots } from '../hardware/panel'
import { useStore } from '../store/store'

/** The rings or chain along the top that a flat panel hangs by. */
export function HangerShapes({ faint }: { /** just a reminder that they're there */ faint?: boolean }) {
  const project = useStore((s) => s.project)
  if (!project.hangers) return null
  const { size, kind } = project.hangers
  return (
    <g className={faint ? 'fittings faint' : ''} pointerEvents="none">
      {hangerSpots(project).map((h, i) => (
        <g key={i} className="hanger">
          <rect x={h.x - size * 0.3} y={h.y - 0.09} width={size * 0.6} height={0.12} rx={0.05} />
          {Array.from({ length: kind === 'chain' ? 4 : 1 }, (_, k) => (
            <ellipse key={k} cx={h.x} cy={h.y - 0.06 - size / 2 - k * size * 0.8} rx={k % 2 ? size * 0.12 : size * (kind === 'chain' ? 0.32 : 0.5)} ry={size / 2} />
          ))}
        </g>
      ))}
    </g>
  )
}
