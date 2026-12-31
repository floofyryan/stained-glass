import { Section } from './Section'
import { useSectionPrint } from './SectionPrint'
import { inTurn, sectionPrint, type SectionPrint } from '../print/sections'
import { NextStep } from './NextStep'
import { reverseCutting, reverseDrawing, sayReversed, withoutBought } from '../print/reversed'
import { PieceLinks } from './PieceLinks'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  assemblyPages,
  defaultPageSpec,
  fitsOneSheet,
  MAX_PDF_SIDE,
  oneSheetPage,
  oneSheetSize,
  packTemplates,
  PAPERS,
  patternDrawing,
  ROLL_WIDTHS,
  rollTemplateSpec,
  stripPages,
  templatePages,
  templatePageSpec,
  tiledPages,
  tilePages,
  withOverhang,
  type Drawing,
  type PackedTemplates,
  type Page,
  type PageSpec,
  type PrintSource,
} from '../print/layout'
import type { CuttingPiece } from '../geometry/seams'
import { makePdf, toSvg } from '../print/render'
import { useCutting, usePieces } from '../store/analysis'
import { reviewIn } from '../store/problems'
import { useStore } from '../store/store'
import { edgeShape } from '../geometry/tapeEdge'
import { inSmallTape, seamPlan } from '../geometry/seams'
import { InchInput } from './InchInput'
import { panelOf } from '../geometry/outline'
import { hosted, saveFileOrWarn } from './save'
import { faceLabel } from '../mesh/mesh'
import { doorsOf, hardwareList, isLid } from '../hardware/hardware'
import { hangerSpots, hangersText } from '../hardware/panel'
import { hasJig, jigAngle } from '../geometry/jigs'
import { useModel } from '../store/model'
import { angleGroups, jointTotals, objectJoints, seamTags } from '../geometry/assembly'
import { copperSize, copperTotals, eachCopper, onGlass } from '../geometry/copper'
import { countText, fittingTotals, placedShapes } from '../geometry/fittings'
import { fmtFeet, fmtIn } from '../model/units'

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

/** 'letter' and so on for home printers; 'sheet' (one big page), 'roll36' or 'custom' (a roll) for a print shop */
type PaperChoice = string
const homePaper = (id: PaperChoice) => PAPERS.find((p) => p.id === id)

const paperNote = (id: PaperChoice, custom: number) => homePaper(id)?.label ?? (id === 'sheet' ? 'One big sheet' : `${id === 'custom' ? custom : id.replace('roll', '')} in roll`)

/** Too many sheets to want to tape: offer a print shop instead. */
const MANY_PAGES = 12

function PaperSelect({ value, onChange, label, oneSheet }: { value: PaperChoice; onChange: (v: PaperChoice) => void; label: string; oneSheet?: { disabled: boolean } }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="wide-select">
      <optgroup label="Home printer">
        {PAPERS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </optgroup>
      <optgroup label="Print shop">
        {oneSheet && (
          <option value="sheet" disabled={oneSheet.disabled}>
            One big sheet
          </option>
        )}
        {ROLL_WIDTHS.map((w) => (
          <option key={w} value={`roll${w}`}>
            {w} in roll
          </option>
        ))}
        <option value="custom">Another roll width…</option>
      </optgroup>
    </select>
  )
}

/** Arrangements already worked out, so coming back to Print or changing a label is instant. */
const packings = new WeakMap<CuttingPiece[], Map<string, PackedTemplates>>()

/** Arrange the templates a little at a time, so a window of hundreds of pieces doesn't freeze the page: one arrangement for each set of pieces, null until all are done. */
function usePacking(sets: CuttingPiece[][], spec: PageSpec, wanted: boolean): PackedTemplates[] | null {
  const key = [spec.width, spec.height, spec.margin, spec.compact, spec.roll].join()
  const done = sets.map((c) => packings.get(c)?.get(key))
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!wanted) return
    let steps: ReturnType<typeof packTemplates> | null = null
    let at: CuttingPiece[] | undefined
    let timer = 0
    const work = () => {
      const until = performance.now() + 25
      while (performance.now() < until) {
        if (!steps) {
          at = sets.find((c) => !packings.get(c)?.has(key))
          if (!at) return redraw((n) => n + 1)
          steps = packTemplates(at, spec)
        }
        const r = steps.next()
        if (!r.done) continue
        packings.set(at!, (packings.get(at!) ?? new Map<string, PackedTemplates>()).set(key, r.value))
        steps = null
      }
      timer = window.setTimeout(work)
    }
    if (sets.some((c) => !packings.get(c)?.has(key))) timer = window.setTimeout(work)
    return () => clearTimeout(timer)
  }, [sets, key, wanted]) // eslint-disable-line react-hooks/exhaustive-deps
  return done.every((d) => !!d) ? (done as PackedTemplates[]) : null
}

export function PrintMode() {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const { pieces, assigned, gaps, dangling } = usePieces()
  const cutting = useCutting()
  const [patternOn, setPatternOn] = useState<PaperChoice>('letter')
  const [templatesOn, setTemplatesOn] = useState<PaperChoice>('letter')
  const [customRoll, setCustomRoll] = useState(30)
  const [overlap, setOverlap] = useState(0.5)
  const [withPattern, setWithPattern] = useState(true)
  const [withTemplates, setWithTemplates] = useState(true)
  const [tint, setTint] = useState(false)
  const [glassNames, setGlassNames] = useState(true)
  const [grain, setGrain] = useState(true)
  const [busy, setBusy] = useState(false)
  const [backPattern, setBackPattern] = useState(false)
  const [backTemplates, setBackTemplates] = useState(false)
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
  const needs = [...copper.totals.map((t) => `${fmtFeet(t.length)} of ${copperSize(t.kind, t.width)} ${t.kind}`), ...fittings.counts.map(countText), ...(project.hangers && !object ? [hangersText(project.hangers)] : [])]

  const rollOf = (id: PaperChoice) => (id === 'custom' ? customRoll : +id.replace('roll', ''))
  // choosing another home paper changes the templates too, unless they were set apart
  const choosePattern = (id: PaperChoice) => {
    if (homePaper(id) && templatesOn === patternOn) setTemplatesOn(id)
    setPatternOn(id)
  }
  const patternPaper = homePaper(patternOn)
  const templatePaper = homePaper(templatesOn)
  const templateRoll = templatePaper ? 0 : rollOf(templatesOn)
  const templateSpec = useMemo(() => ({ ...(templatePaper ? templatePageSpec(templatePaper) : rollTemplateSpec(templateRoll)), overlap }), [templatePaper, templateRoll, overlap])
  const plan = useMemo(() => seamPlan(pieces, assigned, project.seams), [pieces, assigned, project.seams])
  const small = useMemo(() => inSmallTape(pieces, assigned, project.seams), [pieces, assigned, project.seams])
  const whole: PrintSource = useMemo(
    () => ({ width: project.width, height: project.height, outline: project.shape && project.shape.kind !== 'rect' ? panelOf(project.width, project.height, project.shape).lines : undefined, lines: [...panelOf(project.width, project.height, project.shape).folds, ...project.lines], pieces, cutting, assigned, library, leadWidth: plan.width, wider: plan.wider, smallTape: project.seams.smallTape && small.length ? { width: project.seams.smallTape, edge: edgeShape(project.seams.smallEdge)?.name, ids: new Set(small.map((p) => p.id)) } : undefined, seamTags: project.shape?.object && seamLetters ? seamTags(project.shape.object, 0.3) : undefined, paint: project.paint, hangers: withCopper ? hangerSpots(project) : [], copper: withCopper ? copper.lines : [], fittings: withCopper ? fittings.shapes : [] }),
    [project, copper, fittings, withCopper, plan, small, pieces, cutting, assigned, library, seamLetters],
  )
  const parts = useSectionPrint(whole)
  const src = parts.src
  const o = useMemo(() => ({ tint, glassNames, grain }), [tint, glassNames, grain])
  const pattern: Drawing = useMemo(() => ((d) => (backPattern ? reverseDrawing(d) : d))(parts.mark(patternDrawing(src, o))), [parts, src, o, backPattern])
  // the sources the templates are cut from: each section's, or the whole panel's
  const cutFrom = useMemo(() => (parts.sections?.map((s) => s.src) ?? [src]).map(withoutBought).map((s) => (backTemplates ? reverseCutting(s) : s)), [parts, src, backTemplates])
  const cutSrc = parts.sections && parts.sections.length !== 1 ? undefined : cutFrom[0]
  const drawings = useMemo(() => parts.sections?.map((s) => patternDrawing(s.src, o)) ?? [pattern], [parts, pattern, o])
  const oneSheet = drawings.every(fitsOneSheet)
  const onSheet = patternOn === 'sheet' && oneSheet
  const patternRoll = patternPaper || patternOn === 'sheet' ? 0 : rollOf(patternOn)
  const layPattern = useCallback(
    (d: Drawing, name: string): Page[] => {
      if (backPattern) name = `${name} (reversed)`
      if (onSheet) return [oneSheetPage(d, name)]
      if (patternPaper) return tiledPages(d, { ...defaultPageSpec(patternPaper), overlap }, name)
      return stripPages(d, patternRoll || ROLL_WIDTHS[1], name, overlap)
    },
    [onSheet, patternPaper, patternRoll, overlap, backPattern],
  )
  const cuttings = useMemo(() => cutFrom.map((s) => s.cutting), [cutFrom])
  const packed = usePacking(cuttings, templateSpec, withTemplates)
  const arranging = withTemplates && !packed
  // the build and assembly sheets always go on home paper
  const benchPaper = templatePaper ?? patternPaper ?? PAPERS[0]
  const bySection: SectionPrint[] | null = useMemo(
    () =>
      parts.sections?.map((s, i) =>
        sectionPrint(s, o, defaultPageSpec(benchPaper), project.name, project.seams.method, { pattern: withPattern, templates: withTemplates && !!packed }, { pattern: (d, n) => layPattern(backPattern ? reverseDrawing(d) : d, n), templates: templateSpec, packed: packed?.[i], cut: cutFrom[i] }),
      ) ?? null,
    [parts, o, benchPaper, project.name, project.seams.method, withPattern, withTemplates, packed, layPattern, templateSpec, backPattern, cutFrom],
  )
  const patternPages: Page[] = useMemo(
    () => (bySection ? bySection.flatMap((s) => s.pattern) : withPattern ? layPattern(pattern, `${project.name} – pattern`) : []),
    [bySection, withPattern, layPattern, pattern, project.name],
  )
  // pages of plain paper with nothing on them aren't printed
  const skipped = withPattern && patternPaper && !onSheet ? drawings.reduce((t, d) => t + tilePages(d.width, d.height, { ...defaultPageSpec(patternPaper), overlap }).length, 0) - patternPages.length : 0
  const cutPages: Page[] = useMemo(
    () => ((ps: Page[]) => (backTemplates ? sayReversed(ps) : ps))(bySection ? bySection.flatMap((s) => s.templates) : withTemplates && packed ? templatePages(cutFrom[0], o, templateSpec, packed[0]) : []),
    [bySection, withTemplates, packed, cutFrom, o, templateSpec, backTemplates],
  )
  const benchPages: Page[] = useMemo(() => {
    if (bySection) return bySection.flatMap((s) => s.build)
    if (!object || !withAssembly) return []
    const tot = jointTotals(object)
    const seams = objectJoints(object)
      .filter((j) => j.kind === 'seam')
      .map((j) => ({ label: j.label!, a: object.faces[j.a].name, b: object.faces[j.b!].name, length: j.length, angle: j.angle, opens: j.opens }))
    return assemblyPages({ name: project.name, panels: object.faces.length, joints: tot.joints, jointLength: tot.jointLength, angles: angleGroups(object).map((g) => ({ ...g, noJig: hasJig(useModel.getState().jigs, g.angle) === false ? `no ${jigAngle(g.angle)}° jig` : undefined })), seams, doors: object.params.mesh ? doorsOf(object.params.mesh).map((d) => ({ name: isLid(d.h) ? 'Lid' : 'Door', face: faceLabel(object.params.mesh!.faces.find((f) => f.id === d.face)!) })) : [], hardware: object.params.mesh ? hardwareList(object.params.mesh) : [] }, defaultPageSpec(benchPaper), (v) => fmtIn(v, 16))
  }, [bySection, object, withAssembly, project.name, benchPaper])
  const pages = useMemo(() => (bySection ? inTurn(bySection) : [...patternPages, ...cutPages, ...benchPages]), [bySection, patternPages, cutPages, benchPages])
  // different papers go to different printers, so they are separate files
  const apart = withPattern && (withTemplates || benchPages.length > 0) && patternOn !== templatesOn
  const large = new Set([...(patternPaper ? [] : patternPages), ...(templatePaper ? [] : cutPages)])
  const homePages = pages.filter((p) => !large.has(p))

  const print = () => {
    // anything left from a print that never reported back
    document.querySelectorAll('.print-root, .print-style').forEach((x) => x.remove())
    const root = document.createElement('div')
    root.className = 'print-root'
    // each paper size is a named page, so a mix prints right
    const sizes = [...new Set(homePages.map((p) => `${p.width}in ${p.height}in`))]
    root.innerHTML = homePages.map((p) => `<div class="print-page" style="page: paper${sizes.indexOf(`${p.width}in ${p.height}in`)}">${toSvg(p)}</div>`).join('')
    const style = document.createElement('style')
    style.className = 'print-style'
    style.textContent = `@page { margin: 0; size: ${sizes[0]} } ${sizes.map((s, i) => `@page paper${i} { size: ${s}; margin: 0 }`).join(' ')}`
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
  const pdf = async (which: Page[], suffix = '') => {
    setBusy(true)
    try {
      const doc = await makePdf(which)
      download(`${safeName(project.name + parts.suffix)}${suffix}.pdf`, doc.output('blob'))
    } catch (e) {
      window.dispatchEvent(new CustomEvent('gs-toast', { detail: `The PDF couldn’t be made: ${(e as Error).message}` }))
    } finally {
      setBusy(false)
    }
  }
  const svgPattern = () => download(`${safeName(project.name + parts.suffix)}-pattern.svg`, new Blob([toSvg(withOverhang(pattern, backPattern ? [] : src.fittings), { background: true })], { type: 'image/svg+xml' }))
  const svgTemplates = () => {
    const plain = withoutBought(src)
    const whole = cutSrc ?? (backTemplates ? reverseCutting(plain) : plain)
    const tp = templatePages(whole, o, templateSpec, cuttings[0] === whole.cutting ? packed?.[0] : undefined)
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
    download(`${safeName(project.name + parts.suffix)}-templates.svg`, new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${w}in" height="${h}in" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`], { type: 'image/svg+xml' }))
  }

  const sheet = oneSheetSize(pattern)
  const sheetSize = `${fmtIn(sheet.width, 4)} × ${fmtIn(sheet.height, 4)}`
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
  const bare = pieces.filter((p) => !assigned.get(p.id)?.ready && !have.has(assigned.get(p.id)?.glassId ?? ''))
  if (bare.length) warnings.push(['glass', <>{bare.length} piece{bare.length === 1 ? ' has' : 's have'} no glass, so {bare.length === 1 ? 'its label shows' : 'their labels show'} only the number: <PieceLinks pieces={bare} mode="glass" /></>])
  const lost = pieces.filter((p) => cutting.some((c) => c.collapsed && c.pieceId === p.id))
  if (lost.length) warnings.push(['small', <>{lost.length} piece{lost.length === 1 ? ' is' : 's are'} too small to cut after the seam allowance and {lost.length === 1 ? 'is' : 'are'} left off the templates: <PieceLinks pieces={lost} mode="seams" /></>])

  return (
    <>
      <div className="print-main">
        {pages.length === 0 ? (
          <div className="placeholder">{arranging ? 'Arranging the templates…' : 'Choose what to print.'}</div>
        ) : (
          <div className="page-grid">
            {pages.map((p, i) => (
              <PageThumb key={`${i} ${p.title}`} page={p} index={i} />
            ))}
          </div>
        )}
      </div>
      <div className="side-panel">
        <section>
          <h3>Print</h3>
          <div className="row">
            <span>
              {arranging ? (
                'Arranging the templates…'
              ) : (
                <>
                  {pages.length} page{pages.length === 1 ? '' : 's'}
                  {(() => {
                    const kinds = [withPattern && `${patternPages.length} pattern`, withTemplates && `${cutPages.length} templates`, benchPages.length > 0 && `${benchPages.length} ${bySection ? `build sheet${benchPages.length === 1 ? '' : 's'}` : 'assembly'}`].filter(Boolean)
                    return kinds.length > 1 ? ` (${kinds.join(', ')})` : ''
                  })()}
                </>
              )}
            </span>
          </div>
          {!hosted && homePages.length > 0 && (
            <button className="primary wide" disabled={arranging} onClick={print}>
              {homePages.length < pages.length ? `Print the ${homePages.length} home page${homePages.length === 1 ? '' : 's'}…` : 'Print…'}
            </button>
          )}
          {apart ? (
            <>
              <button className={hosted || !homePages.length ? 'primary wide' : 'wide'} disabled={busy} onClick={() => pdf(patternPages, '-pattern')}>
                {busy ? 'Making PDF…' : 'Download pattern PDF'}
              </button>
              <button className="wide" disabled={busy || arranging} onClick={() => pdf([...cutPages, ...benchPages], withTemplates ? '-templates' : bySection ? '-build-sheets' : '-assembly')}>
                {withTemplates ? 'Download templates PDF' : bySection ? 'Download build sheets PDF' : 'Download assembly PDF'}
              </button>
            </>
          ) : (
            <button className={hosted || !homePages.length ? 'primary wide' : 'wide'} disabled={!pages.length || busy || arranging} onClick={() => pdf(pages)}>
              {busy ? 'Making PDF…' : 'Download PDF'}
            </button>
          )}
          <div className="btn-pair">
            <button onClick={svgPattern}>Pattern SVG</button>
            <button onClick={svgTemplates}>Templates SVG</button>
          </div>
          {patternPaper && patternPages.length > MANY_PAGES && (
            <>
              <p className="hint">{patternPages.length} pattern pages is a lot to tape. A print shop can print it large:</p>
              <div className="btn-pair">
                {oneSheet && <button onClick={() => choosePattern('sheet')}>One big sheet</button>}
                <button onClick={() => choosePattern('roll36')}>36 in strips</button>
              </div>
            </>
          )}
          {homePages.length < pages.length && <p className="hint">Send the large PDF to a print shop and ask for “actual size”, not “fit to page”.</p>}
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
          {parts.picker}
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
          {withPattern && (
            <label className="row">
              <input type="checkbox" checked={backPattern} onChange={(e) => setBackPattern(e.target.checked)} />
              <span>Reverse the pattern</span>
            </label>
          )}
          {withTemplates && (
            <label className="row">
              <input type="checkbox" checked={backTemplates} onChange={(e) => setBackTemplates(e.target.checked)} />
              <span>Reverse the templates</span>
            </label>
          )}
          {(withPattern || withTemplates) && <p className="hint">Mirror images, with the numbers still readable. Reversed templates are for tracing onto the back of textured glass.</p>}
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
        <Section id="print-paper" title="Paper" defaultOpen={false} note={apart ? `${paperNote(patternOn, customRoll)} · ${paperNote(templatesOn, customRoll)}` : paperNote(withPattern ? patternOn : templatesOn, customRoll)}>
          {withPattern && (
            <>
              <p className="hint">Print the pattern on</p>
              <PaperSelect label="Paper for the pattern" value={patternOn} onChange={choosePattern} oneSheet={{ disabled: !oneSheet }} />
              {patternOn === 'sheet' && oneSheet && <p className="hint">One page, {sheetSize}, at full size.</p>}
              {!oneSheet && <p className="hint">Too big for one sheet: a PDF page can be at most {MAX_PDF_SIDE} in on a side. Strips work.</p>}
            </>
          )}
          {withTemplates && (
            <>
              <p className="hint">Print the templates on</p>
              <PaperSelect label="Paper for the templates" value={templatesOn} onChange={setTemplatesOn} />
            </>
          )}
          {((withPattern && patternOn === 'custom') || (withTemplates && templatesOn === 'custom')) && (
            <label className="row">
              <span>Roll width</span>
              <InchInput value={customRoll} min={11} max={72} onChange={setCustomRoll} />
            </label>
          )}
          <label className="row">
            <span>Overlap between pages</span>
            <InchInput value={overlap} min={0.25} max={1.5} onChange={setOverlap} />
          </label>
          <p className="hint">Neighbouring pages repeat this much. Line up the crosshairs in the overlap, then tape.</p>
        </Section>
        <Section id="print-labels" title="Labels" defaultOpen={false} note={[glassNames && 'names', grain && 'grain', tint && 'tint'].filter(Boolean).join(' · ') || 'none'}>
          <label className="row">
            <input type="checkbox" checked={glassNames} onChange={(e) => setGlassNames(e.target.checked)} />
            <span>Glass names on the pattern</span>
          </label>
          <label className="row">
            <input type="checkbox" checked={grain} onChange={(e) => setGrain(e.target.checked)} />
            <span>Grain arrows</span>
          </label>
          <label className="row">
            <input type="checkbox" checked={tint} onChange={(e) => setTint(e.target.checked)} />
            <span>Tint pieces with glass colour</span>
          </label>
        </Section>
        <NextStep mode="print" />
      </div>
    </>
  )
}
