import { Section } from './Section'
import { NextStep } from './NextStep'
import { PieceLinks } from './PieceLinks'
import { useMemo, useState, type ReactNode } from 'react'
import { assemblyPages, defaultPageSpec, PAPERS, patternDrawing, withOverhang, templatePages, tiledPages, tilePages, type Drawing, type Page, type PrintSource } from '../print/layout'
import { makePdf, toSvg } from '../print/render'
import { useCutting, usePieces } from '../store/analysis'
import { reviewIn } from '../store/problems'
import { useStore } from '../store/store'
import { leadWidth } from './glassLayers'
import { InchInput } from './InchInput'
import { panelOf } from '../geometry/outline'
import { hosted, saveFileOrWarn } from './save'
import { angleGroups, jointTotals, objectJoints, seamTags } from '../geometry/assembly'
import { copperSize, copperTotals, eachCopper, onGlass } from '../geometry/copper'
import { countText, fittingTotals, placedShapes } from '../geometry/fittings'
import { fmtFeet, fmtIn } from '../model/units'
import { hasJigs, jigFor, jigText, type PrintSettings } from '../model/workshop'

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'glass-pattern'

const download = saveFileOrWarn

function PageThumb({ page, index }: { page: Page; index: number }) {
  const svg = useMemo(() => toSvg(page, { background: true }), [page])
  return (
    <figure className="page-thumb">
      <div className="paper" style={{ aspectRatio: `${page.width} / ${page.height}` }} dangerouslySetInnerHTML={{ __html: svg }} />
      <figcaption>
        {index + 1}. {page.title}
      </figcaption>
    </figure>
  )
}

export function PrintMode() {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const { pieces, assigned, gaps, dangling } = usePieces()
  const cutting = useCutting()
  const workshop = useStore((s) => s.workshop)
  const { paper: paperId, overlap, tint, glassNames, grain } = workshop.print
  const setPrint = (patch: Partial<PrintSettings>) => useStore.getState().setWorkshop({ print: { ...workshop.print, ...patch } })
  const [withPattern, setWithPattern] = useState(true)
  const [withTemplates, setWithTemplates] = useState(true)
  const [busy, setBusy] = useState(false)
  const seamLetters = useStore((s) => s.seamLetters)
  const object = project.shape?.object
  const [withAssembly, setWithAssembly] = useState(true)
  const [withCopper, setWithCopper] = useState(true)
  const copper = useMemo(() => {
    const panel = panelOf(project.width, project.height, project.shape)
    const cu = project.copper ?? []
    return { lines: eachCopper(cu, (ls) => onGlass(ls, panel, () => '')), totals: copperTotals(cu, panel) }
  }, [project.copper, project.width, project.height, project.shape])
  const fittings = useMemo(() => {
    const fs = project.fittings ?? []
    return { shapes: placedShapes(fs, project.shape?.object), counts: fittingTotals(fs) }
  }, [project.fittings, project.shape])
  const needs = [...copper.totals.map((t) => `${fmtFeet(t.length)} of ${copperSize(t.kind, t.width)} ${t.kind}`), ...fittings.counts.map(countText)]

  const paper = PAPERS.find((p) => p.id === paperId) ?? PAPERS[0]
  const spec = useMemo(() => ({ ...defaultPageSpec(paper), overlap }), [paper, overlap])
  const src: PrintSource = useMemo(
    () => ({ width: project.width, height: project.height, outline: project.shape && project.shape.kind !== 'rect' ? panelOf(project.width, project.height, project.shape).lines : undefined, lines: [...panelOf(project.width, project.height, project.shape).folds, ...project.lines], copper: withCopper ? copper.lines : [], fittings: withCopper ? fittings.shapes : [], pieces, cutting, assigned, library, leadWidth: leadWidth(project.seams.method), seamTags: project.shape?.object && seamLetters ? seamTags(project.shape.object, 0.3) : undefined }),
    [project.width, project.height, project.shape, project.lines, copper, fittings, withCopper, project.seams.method, pieces, cutting, assigned, library, seamLetters],
  )
  const o = useMemo(() => ({ tint, glassNames, grain }), [tint, glassNames, grain])
  const pattern: Drawing = useMemo(() => patternDrawing(src, o), [src, o])
  const pages: Page[] = useMemo(() => {
    const out: Page[] = []
    if (withPattern) out.push(...tiledPages(pattern, spec, `${project.name} – pattern`))
    if (withTemplates) out.push(...templatePages(src, o, spec))
    if (object && withAssembly) {
      const tot = jointTotals(object)
      const seams = objectJoints(object)
        .filter((j) => j.kind === 'seam')
        .map((j) => ({ label: j.label!, a: object.faces[j.a].name, b: object.faces[j.b!].name, length: j.length, angle: j.angle }))
      out.push(...assemblyPages({ name: project.name, panels: object.faces.length, joints: tot.joints, jointLength: tot.jointLength, angles: angleGroups(object).map((g) => (hasJigs(workshop) ? { ...g, jig: jigText(jigFor(g.angle, workshop)) } : g)), seams }, spec, (v) => fmtIn(v, 16)))
    }
    return out
  }, [pattern, src, o, spec, withPattern, withTemplates, project.name, object, withAssembly, workshop])
  const patternPages = withPattern ? tiledPages(pattern, spec, '').length : 0
  const skipped = withPattern ? tilePages(pattern.width, pattern.height, spec).length - patternPages : 0

  const print = () => {
    // anything left from a print that never reported back
    document.querySelectorAll('.print-root, .print-style').forEach((x) => x.remove())
    const root = document.createElement('div')
    root.className = 'print-root'
    root.innerHTML = pages.map((p) => `<div class="print-page">${toSvg(p)}</div>`).join('')
    const style = document.createElement('style')
    style.className = 'print-style'
    style.textContent = `@page { size: ${paper.width}in ${paper.height}in; margin: 0 }`
    document.body.append(root, style)
    document.body.classList.add('printing')
    const done = () => {
      root.remove()
      style.remove()
      document.body.classList.remove('printing')
      window.removeEventListener('afterprint', done)
    }
    // some browsers carry on at once and print later, so the pages stay until the print is over
    window.addEventListener('afterprint', done)
    window.print()
  }
  const pdf = async () => {
    setBusy(true)
    try {
      const doc = await makePdf(pages)
      download(`${safeName(project.name)}.pdf`, doc.output('blob'))
    } catch (e) {
      window.dispatchEvent(new CustomEvent('gs-toast', { detail: `The PDF couldn’t be made: ${(e as Error).message}` }))
    } finally {
      setBusy(false)
    }
  }
  const svgPattern = () => download(`${safeName(project.name)}-pattern.svg`, new Blob([toSvg(withOverhang(pattern, src.fittings), { background: true })], { type: 'image/svg+xml' }))
  const svgTemplates = () => {
    const tp = templatePages(src, o, spec)
    const gap = 0.5
    const h = tp.reduce((t, p) => t + p.height, 0) + gap * Math.max(0, tp.length - 1)
    let y = 0
    const body = tp
      .map((p) => {
        const s = toSvg(p).replace(/^<svg[^>]*>/, `<svg x="0" y="${y}" width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}">`)
        y += p.height + gap
        return s
      })
      .join('')
    const w = Math.max(...tp.map((p) => p.width), 1)
    download(`${safeName(project.name)}-templates.svg`, new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${w}in" height="${h}in" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`], { type: 'image/svg+xml' }))
  }

  const warnings: [string, ReactNode][] = []
  if (gaps.length || dangling.length)
    warnings.push([
      'open',
      <>
        The design has gaps or hanging lines, so some pieces aren’t closed.{' '}
        <button className="link" onClick={() => reviewIn('draw')}>
          Show me
        </button>
      </>,
    ])
  const have = new Set(library.map((g) => g.id))
  const bare = pieces.filter((p) => !have.has(assigned.get(p.id)?.glassId ?? ''))
  if (bare.length) warnings.push(['glass', <>{bare.length} piece{bare.length === 1 ? ' has' : 's have'} no glass, so {bare.length === 1 ? 'its label shows' : 'their labels show'} only the number: <PieceLinks pieces={bare} mode="glass" /></>])
  const lost = pieces.filter((p) => cutting.some((c) => c.collapsed && c.pieceId === p.id))
  if (lost.length) warnings.push(['small', <>{lost.length} piece{lost.length === 1 ? ' is' : 's are'} too small to cut after the seam allowance and {lost.length === 1 ? 'is' : 'are'} left off the templates: <PieceLinks pieces={lost} mode="seams" /></>])

  return (
    <>
      <div className="print-main">
        {pages.length === 0 ? (
          <div className="placeholder">Choose what to print.</div>
        ) : (
          <div className="page-grid">
            {pages.map((p, i) => (
              <PageThumb key={i} page={p} index={i} />
            ))}
          </div>
        )}
      </div>
      <div className="side-panel">
        <section>
          <h3>Print</h3>
          <div className="row">
            <span>
              {pages.length} page{pages.length === 1 ? '' : 's'}
              {(() => {
                const asm = pages.filter((p) => p.title.startsWith('Assembly')).length
                const parts = [withPattern && `${patternPages} pattern`, withTemplates && `${pages.length - patternPages - asm} templates`, asm > 0 && `${asm} assembly`].filter(Boolean)
                return parts.length > 1 ? ` (${parts.join(', ')})` : ''
              })()}
            </span>
          </div>
          {!hosted && (
            <button className="primary wide" disabled={!pages.length} onClick={print}>
              Print…
            </button>
          )}
          <button className={hosted ? 'primary wide' : 'wide'} disabled={!pages.length || busy} onClick={pdf}>
            {busy ? 'Making PDF…' : 'Download PDF'}
          </button>
          <div className="btn-pair">
            <button onClick={svgPattern}>Pattern SVG</button>
            <button onClick={svgTemplates}>Templates SVG</button>
          </div>
          {hosted && <p className="hint">Save the PDF, then print it from your PDF viewer.</p>}
          <p className="hint">Print at 100% or “Actual size”, not “Fit to page”. Check that the square on each page measures 1 in before you cut.{skipped > 0 && ` ${skipped === 1 ? 'A pattern page with nothing on it is' : `${skipped} pattern pages with nothing on them are`} left out.`}</p>
          {warnings.map(([k, w]) => (
            <p key={k} className="warn-text">
              {w}
            </p>
          ))}
        </section>
        <section>
          <h3>Include</h3>
          <label className="row">
            <input type="checkbox" checked={withPattern} onChange={(e) => setWithPattern(e.target.checked)} />
            <span>Full-size pattern</span>
          </label>
          <p className="hint">Numbered layout to build on. Lines are drawn at the finished {project.seams.method === 'foil' ? 'foil' : 'lead'} width.</p>
          {needs.length > 0 && (
            <>
              <label className="row">
                <input type="checkbox" checked={withCopper} disabled={!withPattern} onChange={(e) => setWithCopper(e.target.checked)} />
                <span>Accessories on the pattern</span>
              </label>
              <p className="hint">Drawn in brown at full size, to show where each one goes. You need {needs.join('; ')}.</p>
            </>
          )}
          <label className="row">
            <input type="checkbox" checked={withTemplates} onChange={(e) => setWithTemplates(e.target.checked)} />
            <span>Cut-apart templates</span>
          </label>
          <p className="hint">Each piece already shrunk for the seam, with its number, glass and grain. Cut them out and trace onto the glass.</p>
          {object && (
            <>
              <label className="row">
                <input type="checkbox" checked={withAssembly} onChange={(e) => setWithAssembly(e.target.checked)} />
                <span>Assembly sheet</span>
              </label>
              <p className="hint">The angle each pair of panels meets at, and which lettered edges solder together.</p>
            </>
          )}
        </section>
        <Section id="print-paper" title="Paper" defaultOpen={false} note={paper.label}>
          <select value={paper.id} onChange={(e) => setPrint({ paper: e.target.value })} className="wide-select">
            {PAPERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <label className="row">
            <span>Overlap between pages</span>
            <InchInput value={overlap} min={0.25} max={1.5} onChange={(v) => setPrint({ overlap: v })} />
          </label>
          <p className="hint">Neighbouring pages repeat this much. Line up the crosshairs in the overlap, then tape.</p>
        </Section>
        <Section id="print-labels" title="Labels" defaultOpen={false} note={[glassNames && 'names', grain && 'grain', tint && 'tint'].filter(Boolean).join(' · ') || 'none'}>
          <label className="row">
            <input type="checkbox" checked={glassNames} onChange={(e) => setPrint({ glassNames: e.target.checked })} />
            <span>Glass names on the pattern</span>
          </label>
          <label className="row">
            <input type="checkbox" checked={grain} onChange={(e) => setPrint({ grain: e.target.checked })} />
            <span>Grain arrows</span>
          </label>
          <label className="row">
            <input type="checkbox" checked={tint} onChange={(e) => setPrint({ tint: e.target.checked })} />
            <span>Tint pieces with glass colour</span>
          </label>
        </Section>
        <NextStep mode="print" />
      </div>
    </>
  )
}
