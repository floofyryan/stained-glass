import { outlinePath, panelOf } from '../geometry/outline'
import { lineToSvgPath } from '../geometry/bezier'
import { shapeToSvgPath } from '../geometry/polygon'
import { useId, useMemo, type ReactNode } from 'react'
import { inSmallTape, seamPlan } from '../geometry/seams'
import type { Piece } from '../geometry/regions'
import { grainAngleOf, litColor } from '../model/glass'
import { beadColors, DEFAULT_SOLDER } from '../model/solder'
import type { GlassSheet } from '../model/types'
import { usePieces } from '../store/analysis'
import { useStore } from '../store/store'
import { PieceNumbers } from './layers'
import { useView } from './viewContext'

export function useLibraryMap() {
  const library = useStore((s) => s.library)
  return new Map(library.map((g) => [g.id, g]))
}

export function GrainArrow({ at, angle, size }: { at: { x: number; y: number }; angle: number; size: number }) {
  const h = size / 2
  const a = size * 0.18
  return (
    <g transform={`translate(${at.x} ${at.y}) rotate(${angle})`} className="grain-arrow">
      <path d={`M${-h} 0H${h}M${-h + a} ${-a}L${-h} 0L${-h + a} ${a}M${h - a} ${-a}L${h} 0L${h - a} ${a}`} />
    </g>
  )
}

/**
 * Draws seams at the width their tape gives. Where some pieces have narrower
 * tape, the wide seams are drawn over the narrow ones everywhere but inside
 * those pieces.
 */
function Seams({ draw }: { draw: (w: number) => ReactNode }) {
  const seams = useStore((s) => s.project.seams)
  const { pieces, assigned } = usePieces()
  const id = useId()
  const { width, wider } = useMemo(() => seamPlan(pieces, assigned, seams), [pieces, assigned, seams])
  if (!wider) return draw(width)
  const narrow = pieces.filter((p) => !wider.ids.has(p.id))
  return (
    <>
      <clipPath id={id}>
        <path clipRule="evenodd" d={'M-1000 -1000H2000V2000H-1000Z' + narrow.map((p) => shapeToSvgPath(p.outer, p.holes)).join('')} />
      </clipPath>
      {draw(width)}
      <g clipPath={`url(#${id})`}>{draw(wider.width)}</g>
    </>
  )
}

export function LeadLines({ lit }: { lit?: boolean }) {
  const project = useStore((s) => s.project)
  const panel = panelOf(project.width, project.height, project.shape)
  return (
    <g className={lit ? 'leads lit' : 'leads'} style={{ pointerEvents: 'none' }}>
      <Seams
        draw={(w) => (
          <>
            {[...panel.folds, ...project.lines].map((l) => (
              <path key={l.id} d={lineToSvgPath(l)} strokeWidth={w} />
            ))}
            <path d={outlinePath(panel.lines)} strokeWidth={w * 2} fill="none" />
            {lit && (
              <g className="lead-shine">
                {project.lines.map((l) => (
                  <path key={l.id} d={lineToSvgPath(l)} strokeWidth={w * 0.25} />
                ))}
              </g>
            )}
          </>
        )}
      />
    </g>
  )
}

/** Every seam as a rounded bead of solder. Drawn a layer at a time, so beads run into each other where they meet. */
export function SolderLines({ lit }: { lit?: boolean }) {
  const project = useStore((s) => s.project)
  const panel = panelOf(project.width, project.height, project.shape)
  const c = beadColors(project.solder ?? DEFAULT_SOLDER, lit)
  const seams = [...panel.folds, ...project.lines].map(lineToSvgPath).join('')
  const edge = outlinePath(panel.lines)
  return (
    <g className="solder" style={{ pointerEvents: 'none' }}>
      <Seams
        draw={(w) =>
          // the light comes from the top left
          ([[c.edge, 1, 0], [c.body, 0.74, 0], [c.sheen, 0.24, -w * 0.13]] as const).map(([stroke, k, d]) => (
            <g key={k} stroke={stroke} transform={d ? `translate(${d} ${d})` : undefined}>
              <path d={edge} strokeWidth={w * 2 * k} />
              <path d={seams} strokeWidth={w * k} />
            </g>
          ))
        }
      />
    </g>
  )
}

/** While choosing pieces for the second tape: which have it, and every piece's number. */
export function TapePicks() {
  const picking = useStore((s) => s.pickTape)
  const seams = useStore((s) => s.project.seams)
  const { pieces, assigned } = usePieces()
  if (!picking) return null
  return (
    <g style={{ pointerEvents: 'none' }}>
      {inSmallTape(pieces, assigned, seams).map((p) => (
        <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fillRule="evenodd" className="tape-pick" />
      ))}
      <PieceNumbers pieces={pieces} />
    </g>
  )
}

function PhotoPatterns({ library }: { library: GlassSheet[] }) {
  return (
    <>
      {library
        .filter((g) => g.photo)
        .map((g) => (
          <pattern key={g.id} id={`photo-${g.id}`} patternUnits="userSpaceOnUse" width={g.width} height={g.height}>
            <image href={g.photo} width={g.width} height={g.height} preserveAspectRatio="xMidYMid slice" />
          </pattern>
        ))}
    </>
  )
}

export function GlassFills({ highlight, dimUnassigned }: { highlight?: string | null; dimUnassigned?: boolean }) {
  const { pieces, assigned } = usePieces()
  const library = useStore((s) => s.library)
  const lit = useStore((s) => s.litPreview)
  const solder = useStore((s) => s.showSolder)
  const project = useStore((s) => s.project)
  const showNumbers = useStore((s) => s.showNumbers)
  const lib = new Map(library.map((g) => [g.id, g]))
  const { px } = useView()
  const W = project.width
  const H = project.height

  const glassOf = (p: Piece) => {
    const a = assigned.get(p.id)
    return a?.glassId ? lib.get(a.glassId) : undefined
  }

  if (lit) {
    return (
      <g>
        <defs>
          <filter id="lit-tex" x="0" y="0" width={W} height={H} filterUnits="userSpaceOnUse">
            <feTurbulence type="fractalNoise" baseFrequency="1.1 0.7" numOctaves="3" seed="7" result="n" />
            <feColorMatrix in="n" type="saturate" values="0" result="g" />
            <feComponentTransfer in="g" result="g2">
              <feFuncR type="linear" slope="0.7" intercept="0.62" />
              <feFuncG type="linear" slope="0.7" intercept="0.62" />
              <feFuncB type="linear" slope="0.7" intercept="0.62" />
            </feComponentTransfer>
            <feBlend in="SourceGraphic" in2="g2" mode="multiply" result="m" />
            <feComposite in="m" in2="SourceGraphic" operator="in" />
          </filter>
          <filter id="bloom" x={-1} y={-1} width={W + 2} height={H + 2} filterUnits="userSpaceOnUse">
            <feGaussianBlur stdDeviation={Math.max(W, H) * 0.012} />
          </filter>
          <radialGradient id="backlight" cx="50%" cy="42%" r="75%">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.6" stopColor="#d9d6d0" />
            <stop offset="1" stopColor="#77736c" />
          </radialGradient>
          <PhotoPatterns library={library} />
        </defs>
        <rect x={-1000} y={-1000} width={W + 2000} height={H + 2000} fill="#141416" />
        <g filter="url(#lit-tex)">
          {pieces.map((p) => {
            const g = glassOf(p)
            const fill = g ? (g.photo ? `url(#photo-${g.id})` : litColor(g).fill) : '#e9e6df'
            return <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fill={fill} fillRule="evenodd" />
          })}
        </g>
        <g filter="url(#bloom)" style={{ mixBlendMode: 'screen' }} opacity={0.55}>
          {pieces.map((p) => {
            const g = glassOf(p)
            const c = g ? litColor(g) : { fill: '#ffffff', glow: 0.5 }
            return <path key={p.id} d={shapeToSvgPath(p.outer, p.holes)} fill={c.fill} fillOpacity={c.glow} />
          })}
        </g>
        <rect x={0} y={0} width={W} height={H} fill="url(#backlight)" style={{ mixBlendMode: 'multiply' }} pointerEvents="none" />
        {solder ? <SolderLines lit /> : <LeadLines lit />}
        <TapePicks />
      </g>
    )
  }

  return (
    <g>
      <defs>
        <PhotoPatterns library={library} />
      </defs>
      {pieces.map((p) => {
        const g = glassOf(p)
        const fill = g ? (g.photo ? `url(#photo-${g.id})` : g.color) : 'url(#unassigned)'
        return (
          <path
            key={p.id}
            d={shapeToSvgPath(p.outer, p.holes)}
            fill={fill}
            fillRule="evenodd"
            opacity={dimUnassigned && !g ? 0.6 : 1}
          />
        )
      })}
      {solder ? <SolderLines /> : <LeadLines />}
      {!solder && pieces.map((p) => {
        const g = glassOf(p)
        if (!g || g.grain === 'none') return null
        const size = Math.min(28 * px, Math.sqrt(p.area) * 0.6)
        return <GrainArrow key={p.id} at={{ x: p.label.x, y: p.label.y + size * 0.55 }} angle={grainAngleOf(assigned.get(p.id), g)} size={size} />
      })}
      <TapePicks />
      {highlight && pieces.find((p) => p.id === highlight) && (
        <path d={shapeToSvgPath(pieces.find((p) => p.id === highlight)!.outer)} className="piece-highlight" />
      )}
      {showNumbers && !solder && <PieceNumbers pieces={pieces} highlight={highlight} />}
    </g>
  )
}
