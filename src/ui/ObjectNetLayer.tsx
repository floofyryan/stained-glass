import { useMemo } from 'react'
import { placeTags, seamTags } from '../geometry/assembly'
import type { Object3D } from '../model/types'
import { usePieces } from '../store/analysis'
import { useStore } from '../store/store'

/**
 * On the flat layout of a 3D object: the face picked (or hovered) in the 3D
 * view, and letters on the edges that are apart here but solder together.
 */
export function ObjectNetLayer({ object, px }: { object: Object3D; px: number }) {
  const hover = useStore((s) => s.hoverFace)
  const picked = useStore((s) => s.pickedFace)
  const letters = useStore((s) => s.seamLetters)
  const { pieces } = usePieces()
  const wide = (t: { label: string }) => (t.label.length * 7 + 8) * px
  const tags = useMemo(() => {
    if (!letters) return []
    const numbers = pieces.map((p) => {
      const fs = Math.min(13 * px, Math.sqrt(p.area) * 0.45)
      return { x: p.label.x, y: p.label.y, w: String(p.number).length * fs * 0.62, h: fs * 0.8, weight: 20 }
    })
    return placeTags(seamTags(object, 14 * px), numbers, wide, 16 * px)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letters, pieces, object, px])
  const poly = (i: number) => object.faces[i]?.net.map((q) => `${q.x},${q.y}`).join(' ')
  const h = 8 * px
  return (
    <g className="object-net" pointerEvents="none">
      {hover !== null && hover !== picked && object.faces[hover] && <polygon points={poly(hover)} className="net-face hover" />}
      {picked !== null && object.faces[picked] && <polygon points={poly(picked)} className="net-face picked" />}
      {tags.map((t, k) => {
        const w = wide(t) * t.scale, y = h * t.scale
        return (
          <g key={k} className="seam-tag">
            <rect x={t.at.x - w / 2} y={t.at.y - y} width={w} height={y * 2} rx={4 * px * t.scale} strokeWidth={px} />
            <text x={t.at.x} y={t.at.y} fontSize={11 * px * t.scale} dy="0.35em" textAnchor="middle">
              {t.label}
            </text>
          </g>
        )
      })}
    </g>
  )
}
