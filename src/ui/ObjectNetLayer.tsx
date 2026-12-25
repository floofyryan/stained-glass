import { seamTags } from '../geometry/assembly'
import type { Object3D } from '../model/types'
import { useStore } from '../store/store'

/**
 * On the flat layout of a 3D object: the face picked (or hovered) in the 3D
 * view, and letters on the edges that are apart here but solder together.
 */
export function ObjectNetLayer({ object, px }: { object: Object3D; px: number }) {
  const hover = useStore((s) => s.hoverFace)
  const picked = useStore((s) => s.pickedFace)
  const letters = useStore((s) => s.seamLetters)
  const tags = letters ? seamTags(object, 14 * px) : []
  const poly = (i: number) => object.faces[i]?.net.map((q) => `${q.x},${q.y}`).join(' ')
  const h = 8 * px
  return (
    <g className="object-net" pointerEvents="none">
      {hover !== null && hover !== picked && object.faces[hover] && <polygon points={poly(hover)} className="net-face hover" />}
      {picked !== null && object.faces[picked] && <polygon points={poly(picked)} className="net-face picked" />}
      {tags.map((t, k) => {
        const w = (t.label.length * 7 + 8) * px
        return (
          <g key={k} className="seam-tag">
            <rect x={t.at.x - w / 2} y={t.at.y - h} width={w} height={h * 2} rx={4 * px} strokeWidth={px} />
            <text x={t.at.x} y={t.at.y} fontSize={11 * px} dy="0.35em" textAnchor="middle">
              {t.label}
            </text>
          </g>
        )
      })}
    </g>
  )
}
