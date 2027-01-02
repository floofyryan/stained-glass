/**
 * My workshop: a full page for the tools you have and what you can make with
 * them. Changes count at once and are kept in this browser, apart from projects
 * (so they aren't steps in the timeline).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { COPPER_SIZES } from '../geometry/copper'
import { defaultWorkshop, COMMON_JIGS, hasJigs, JIG_MAX, JIG_MIN, type SizeLimit, type Workshop } from '../model/workshop'
import type { CheckSettings, CopperKind } from '../model/types'
import { fmtIn } from '../model/units'
import { PAPERS } from '../print/layout'
import { biggestSheet } from '../store/meshReview'
import { useStore, type SettingsPart } from '../store/store'
import { InchInput } from './InchInput'
import { JigNote } from './JigNote'
import { isTextBox } from './keys'
import { NumInput } from './NumInput'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const USUAL = defaultWorkshop()

type Part = Exclude<SettingsPart, 'top'>
const PARTS: { id: Part; label: string; fresh?: boolean }[] = [
  { id: 'jigs', label: 'Angle jigs' },
  { id: 'sizes', label: 'Glass size limits' },
  { id: 'tools', label: 'Cutting, soldering and bench' },
  { id: 'copper', label: 'Copper wire and tape' },
  { id: 'print', label: 'Printing' },
  { id: 'seams', label: 'Seams', fresh: true },
  { id: 'sheets', label: 'Laying out sheets', fresh: true },
]

const pick = <T extends object>(from: T, keys: (keyof T)[]) => Object.fromEntries(keys.map((k) => [k, from[k]])) as Partial<T>

/** One part of the page. Reset puts its settings (`keys`, and the `limits` among the checks) back to the usual; the link is only there when one differs. */
function Card({ id, intro, keys = [], limits = [], children }: { id: Part; intro: ReactNode; keys?: (keyof Workshop)[]; limits?: (keyof CheckSettings)[]; children: ReactNode }) {
  const workshop = useStore((s) => s.workshop)
  const [before, setBefore] = useState<Workshop | null>(null)
  const { label } = PARTS.find((p) => p.id === id)!
  const mine = (w: Workshop) => ({ ...pick(w, keys), ...pick(w.checks, limits) })
  const changed = !same(mine(workshop), mine(USUAL))
  // other parts share the checks, so only this part's are touched
  const put = (w: Workshop) => useStore.getState().setWorkshop({ ...pick(w, keys), ...(limits.length ? { checks: { ...workshop.checks, ...pick(w.checks, limits) } } : {}) })
  return (
    <section className="set-card" id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <header>
        <h2 id={`settings-${id}-title`}>{label}</h2>
        {changed ? (
          <button
            className="link"
            onClick={() => {
              setBefore(workshop)
              put(USUAL)
            }}
          >
            Reset
          </button>
        ) : (
          before && (
            <button
              className="link"
              onClick={() => {
                put(before)
                setBefore(null)
              }}
            >
              Undo reset
            </button>
          )
        )}
      </header>
      <p className="set-intro">{intro}</p>
      {children}
    </section>
  )
}

/** A setting: its name and what it means on the left, the control on the right. */
function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-field">
      <div>
        <span className="set-label">{label}</span>
        {hint && <p className="hint">{hint}</p>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  )
}

function Switch({ label, hint, on, onChange }: { label: string; hint?: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="set-field set-switch">
      <div>
        <span className="set-label">{label}</span>
        {hint && <p className="hint">{hint}</p>}
      </div>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** A limit on width × height that can be left off. */
function LimitField({ label, hint, value, start, onChange }: { label: string; hint: ReactNode; value: SizeLimit | null; start: SizeLimit; onChange: (v: SizeLimit | null) => void }) {
  return (
    <div className="set-field">
      <div>
        <label className="check set-label">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? start : null)} /> {label}
        </label>
        <p className="hint">{hint}</p>
      </div>
      <div className="set-control">
        {value ? (
          <>
            <InchInput label={`${label}: width`} value={value.width} min={0.5} max={240} onChange={(width) => onChange({ ...value, width })} />
            <span>×</span>
            <InchInput label={`${label}: height`} value={value.height} min={0.5} max={240} onChange={(height) => onChange({ ...value, height })} />
          </>
        ) : (
          <span className="muted">No limit</span>
        )}
      </div>
    </div>
  )
}

/** Two panels meeting at an angle, seen from the end. */
function AngleIcon({ angle }: { angle: number }) {
  const half = (angle * Math.PI) / 360
  const arm = (r: number, side: number) => `${16 + side * r * Math.sin(half)} ${6 + 20 * (1 - Math.cos(half)) * 0.5 + r * Math.cos(half)}`
  return (
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d={`M${arm(15, -1)}L${arm(0, 1)}L${arm(15, 1)}`} strokeWidth="2.6" />
      <path d={`M${arm(6, -1)}A6 6 0 0 0 ${arm(6, 1)}`} strokeWidth="1.1" />
    </svg>
  )
}

function JigsCard() {
  const w = useStore((s) => s.workshop)
  const object = useStore((s) => s.project.shape?.object)
  const name = useStore((s) => s.project.name)
  const { setWorkshop } = useStore.getState()
  const [text, setText] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const have = new Set(w.jigs)
  const tiles = [...COMMON_JIGS, ...w.jigs.filter((a) => !COMMON_JIGS.some((c) => c.angle === a)).map((angle) => ({ angle, use: 'Your own' }))].sort((a, b) => a.angle - b.angle)
  const put = (angle: number, on: boolean) => setWorkshop({ jigs: on ? [...new Set([...w.jigs, angle])].sort((a, b) => a - b) : w.jigs.filter((a) => a !== angle) })
  const range = w.adjustable
  return (
    <Card
      id="jigs"
      intro="Tick the jigs you use to hold two panels at an angle while you solder a 3D object. Angles are measured inside the joint. The app then says which jig each joint needs, on screen and on the printed assembly sheet."
      keys={['jigs', 'adjustable', 'play']}
    >
      <div className="jig-grid" role="group" aria-label="Fixed angle jigs">
        {tiles.map(({ angle, use }) => (
          <button key={angle} className={have.has(angle) ? 'active' : ''} aria-pressed={have.has(angle)} onClick={() => put(angle, !have.has(angle))}>
            <AngleIcon angle={angle} />
            <strong>{angle}°</strong>
            <span>{use}</span>
          </button>
        ))}
      </div>
      <form
        className="jig-add"
        onSubmit={(e) => {
          e.preventDefault()
          const angle = Math.round(Number(text.replace('°', '')) * 10) / 10
          if (!text.trim() || !(angle >= JIG_MIN && angle <= JIG_MAX)) return setNote(`Type an angle from ${JIG_MIN}° to ${JIG_MAX}°.`)
          setNote(have.has(angle) ? `You already have a ${angle}° jig ticked.` : null)
          put(angle, true)
          setText('')
        }}
      >
        <label htmlFor="jig-angle">Another angle</label>
        <input
          id="jig-angle"
          inputMode="decimal"
          value={text}
          placeholder="e.g. 105"
          onChange={(e) => {
            setText(e.target.value)
            setNote(null)
          }}
        />
        <button type="submit">Add jig</button>
        {note && (
          <span className="warn-text" role="status">
            {note}
          </span>
        )}
      </form>
      <div className="set-field">
        <div>
          <label className="check set-label">
            <input type="checkbox" checked={!!range} onChange={(e) => setWorkshop({ adjustable: e.target.checked ? { from: 45, to: 170 } : null })} /> Adjustable jig
          </label>
          <p className="hint">One you can set to any angle in its range.</p>
        </div>
        <div className="set-control">
          {range ? (
            <>
              <NumInput label="Adjustable jig: smallest angle" value={range.from} min={JIG_MIN} max={range.to} onChange={(from) => setWorkshop({ adjustable: { ...range, from } })} />
              <span>° to</span>
              <NumInput label="Adjustable jig: biggest angle" value={range.to} min={range.from} max={JIG_MAX} onChange={(to) => setWorkshop({ adjustable: { ...range, to } })} />
              <span>°</span>
            </>
          ) : (
            <span className="muted">None</span>
          )}
        </div>
      </div>
      {w.jigs.length > 0 && (
        <Field label="Play in a fixed jig" hint="How far off a joint can be and still sit in the jig.">
          <NumInput label="Play in a fixed jig" value={w.play} min={0} max={15} step={0.5} onChange={(play) => setWorkshop({ play })} />
          <span>°</span>
        </Field>
      )}
      {object && hasJigs(w) && (
        <div className="set-now">
          <b>{name}</b>
          <JigNote object={object} />
        </div>
      )}
    </Card>
  )
}

function SizesCard({ onLibrary }: { onLibrary: () => void }) {
  const w = useStore((s) => s.workshop)
  const library = useStore((s) => s.library)
  const own = useStore((s) => !!s.project.checks)
  const name = useStore((s) => s.project.name)
  const { setWorkshop, update } = useStore.getState()
  const sheets = library.filter((g) => !g.isScrap && g.quantity > 0)
  const big = biggestSheet(library)
  const set = (patch: Partial<Workshop['checks']>) => setWorkshop({ checks: { ...w.checks, ...patch } })
  return (
    <Card id="sizes" intro="Pieces outside these sizes are flagged in Check and while you model, in every project." keys={['maxPiece']} limits={['minArea', 'minWidth']}>
      <LimitField label="Biggest piece" hint="The most your cutter, grinder or hands can manage, whatever the sheet." value={w.maxPiece} start={{ width: 12, height: 12 }} onChange={(maxPiece) => setWorkshop({ maxPiece })} />
      <Field label="Narrowest piece" hint="Pieces and necks thinner than this are likely to snap.">
        <InchInput label="Narrowest piece" value={w.checks.minWidth} min={0.05} max={3} onChange={(minWidth) => set({ minWidth })} />
      </Field>
      <Field label="Smallest area" hint="Smaller pieces are hard to hold, grind and foil.">
        <NumInput label="Smallest area in square inches" value={w.checks.minArea} min={0} max={100} step={0.05} onChange={(minArea) => set({ minArea })} />
        <span>sq in</span>
      </Field>
      <p className="set-now">
        {sheets.length ? (
          <>
            Pieces also have to fit your sheets. Your biggest is {fmtIn(big[0])} × {fmtIn(big[1])}.{' '}
          </>
        ) : (
          'You have no sheets in My glass yet. '
        )}
        <button className="link" onClick={onLibrary}>
          Open My glass
        </button>
      </p>
      {own && (
        <p className="set-now">
          <b>{name}</b> has limits of its own, set in Check.{' '}
          <button className="link" onClick={() => update((p) => ({ ...p, checks: undefined }), { label: 'Workshop limits', kind: 'settings' })}>
            Use the ones here instead
          </button>
        </p>
      )}
    </Card>
  )
}

function ToolsCard() {
  const w = useStore((s) => s.workshop)
  const { setWorkshop } = useStore.getState()
  const set = (patch: Partial<Workshop['checks']>) => setWorkshop({ checks: { ...w.checks, ...patch } })
  return (
    <Card
      id="tools"
      intro="What you can do with the tools on your bench. Check goes by this in every project."
      keys={['saw', 'minJoint', 'maxPanel']}
      limits={['maxCurveDepth', 'hingeLength']}
    >
      <Switch label="Ring, band or wire saw" hint="It cuts deep inside curves and inside corners, so those aren’t flagged." on={w.saw} onChange={(saw) => setWorkshop({ saw })} />
      {!w.saw && (
        <Field label="Deepest inside curve" hint="Depth against the width of its opening. A half circle is 0.5×.">
          <input type="range" aria-label="Deepest inside curve" min={0.3} max={1.5} step={0.05} value={w.checks.maxCurveDepth} onChange={(e) => set({ maxCurveDepth: +e.target.value })} />
          <span className="num">{w.checks.maxCurveDepth.toFixed(2)}×</span>
        </Field>
      )}
      <Field label="Tightest joint" hint="Panels of a 3D object that meet at less than this are too tight for your iron.">
        <NumInput label="Tightest joint in degrees" value={w.minJoint} min={0} max={90} onChange={(minJoint) => setWorkshop({ minJoint })} />
        <span>°</span>
      </Field>
      <LimitField label="Biggest flat panel" hint="What your bench or light box takes." value={w.maxPanel} start={{ width: 24, height: 36 }} onChange={(maxPanel) => setWorkshop({ maxPanel })} />
      <Field label="Longest straight lead line" hint="A straight line this long that crosses a panel edge to edge lets it fold, so it’s flagged.">
        <InchInput label="Longest straight lead line" value={w.checks.hingeLength ?? 12} min={1} max={200} onChange={(hingeLength) => set({ hingeLength })} />
      </Field>
    </Card>
  )
}

function CopperCard() {
  const w = useStore((s) => s.workshop)
  const { setWorkshop } = useStore.getState()
  const row = (kind: CopperKind, label: string) => {
    const have = w.copper[kind]
    return (
      <div className="set-chips" role="group" aria-label={label}>
        <span className="set-label">{label}</span>
        <div>
          {COPPER_SIZES[kind].map((s) => {
            const on = have.includes(s.width)
            return (
              <button key={s.width} className={on ? 'active' : ''} aria-pressed={on} onClick={() => setWorkshop({ copper: { ...w.copper, [kind]: on ? have.filter((x) => x !== s.width) : [...have, s.width] } })}>
                {s.label}
              </button>
            )
          })}
        </div>
        {!have.length && <p className="hint">None ticked, so every size is offered.</p>}
      </div>
    )
  }
  return (
    <Card id="copper" intro="The sizes you have. Accessories offers only these." keys={['copper']}>
      {row('wire', 'Wire')}
      {row('tape', 'Tape')}
    </Card>
  )
}

function PrintCard() {
  const { print } = useStore((s) => s.workshop)
  const set = (patch: Partial<typeof print>) => useStore.getState().setWorkshop({ print: { ...print, ...patch } })
  return (
    <Card id="print" intro="The same settings as in Print, remembered for every project." keys={['print']}>
      <Field label="Paper">
        <select aria-label="Paper" value={print.paper} onChange={(e) => set({ paper: e.target.value })}>
          {PAPERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Overlap between pages" hint="Neighbouring pages repeat this much, for lining them up.">
        <InchInput label="Overlap between pages" value={print.overlap} min={0.25} max={1.5} onChange={(overlap) => set({ overlap })} />
      </Field>
      <Switch label="Glass names on the pattern" on={print.glassNames} onChange={(glassNames) => set({ glassNames })} />
      <Switch label="Grain arrows" on={print.grain} onChange={(grain) => set({ grain })} />
      <Switch label="Tint pieces with glass colour" on={print.tint} onChange={(tint) => set({ tint })} />
    </Card>
  )
}

/** Settings a project copies when it starts: a way to bring them into the one that's open. */
function UseHere({ part }: { part: 'seams' | 'layout' }) {
  const theirs = useStore((s) => s.project[part])
  const mine = useStore((s) => s.workshop[part])
  const name = useStore((s) => s.project.name)
  if (same(theirs, mine)) return null
  return (
    <p className="set-now">
      <b>{name}</b> has other {part === 'seams' ? 'seam' : 'sheet'} settings.{' '}
      <button className="link" onClick={() => useStore.getState().update((p) => ({ ...p, [part]: { ...mine } }), { label: part === 'seams' ? 'Seam settings' : 'Sheet settings', kind: 'settings' })}>
        Use these in it
      </button>
    </p>
  )
}

function SeamsCard() {
  const { seams } = useStore((s) => s.workshop)
  const set = (patch: Partial<typeof seams>) => useStore.getState().setWorkshop({ seams: { ...seams, ...patch } })
  return (
    <Card id="seams" intro="How you usually join glass. Each project can change it in Seams." keys={['seams']}>
      <Field label="Method">
        <div className="seg" role="group" aria-label="Method">
          <button className={seams.method === 'foil' ? 'active' : ''} aria-pressed={seams.method === 'foil'} onClick={() => set({ method: 'foil' })}>
            Copper foil
          </button>
          <button className={seams.method === 'came' ? 'active' : ''} aria-pressed={seams.method === 'came'} onClick={() => set({ method: 'came' })}>
            Lead came
          </button>
        </div>
      </Field>
      {seams.method === 'foil' ? (
        <Field label="Glass gap" hint="Space between neighbouring pieces for foil and solder.">
          <InchInput label="Glass gap" value={seams.foilGap} min={0} max={0.5} denominator={64} onChange={(foilGap) => set({ foilGap })} />
        </Field>
      ) : (
        <Field label="Came heart" hint="The glass on each side stops this far apart.">
          <InchInput label="Came heart" value={seams.cameHeart} min={0} max={0.5} denominator={64} onChange={(cameHeart) => set({ cameHeart })} />
        </Field>
      )}
      <Field label="Border" hint="How far the glass stops short of the finished outside edge.">
        <InchInput label="Border" value={seams.borderInset} min={0} max={1} denominator={64} onChange={(borderInset) => set({ borderInset })} />
      </Field>
      <UseHere part="seams" />
    </Card>
  )
}

function SheetsCard() {
  const { layout } = useStore((s) => s.workshop)
  const set = (patch: Partial<typeof layout>) => useStore.getState().setWorkshop({ layout: { ...layout, ...patch } })
  return (
    <Card id="sheets" intro="How pieces are laid out on your glass. Each project can change it in Sheets." keys={['layout']}>
      <Field label="Cutting room" hint="Space between pieces for the score line and grinding.">
        <InchInput label="Cutting room" value={layout.cuttingRoom} min={0} max={1} onChange={(cuttingRoom) => set({ cuttingRoom })} />
      </Field>
      <Field label="Edge trim" hint="Rough factory edge to stay clear of.">
        <InchInput label="Edge trim" value={layout.edgeTrim} min={0} max={1} onChange={(edgeTrim) => set({ edgeTrim })} />
      </Field>
      <Field label="Smallest scrap to keep">
        <InchInput label="Smallest scrap to keep" value={layout.minScrap} min={0.25} max={6} onChange={(minScrap) => set({ minScrap })} />
      </Field>
      <Switch label="Rotate pieces on glass with no grain" on={layout.allowRotation} onChange={(allowRotation) => set({ allowRotation })} />
      <UseHere part="layout" />
    </Card>
  )
}

export function SettingsPage({ onLibrary }: { onLibrary: () => void }) {
  const at = useStore((s) => s.settingsAt)
  const { set } = useStore.getState()
  const page = useRef<HTMLDivElement>(null)
  const go = (id: Part) => page.current?.querySelector(`#settings-${id}`)?.scrollIntoView({ block: 'start' })
  // opened from a link: go to that part; the keyboard goes with it
  useEffect(() => {
    if (at && at !== 'top') go(at)
    page.current?.focus({ preventScroll: true })
  }, [at])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal-backdrop, .cmdk-backdrop')) return
      const t = e.target as HTMLElement
      // the first Esc leaves the box you're typing in
      if (isTextBox(t)) return t.blur()
      useStore.getState().set({ settingsAt: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const nav = (fresh: boolean) =>
    PARTS.filter((p) => !!p.fresh === fresh).map((p) => (
      <button key={p.id} onClick={() => go(p.id)}>
        {p.label}
      </button>
    ))
  return (
    <div className="settings-page" ref={page} tabIndex={-1} role="region" aria-label="Settings">
      <div className="settings-inner">
        <nav className="settings-nav" aria-label="Settings">
          <span>Every project</span>
          {nav(false)}
          <span>New projects</span>
          {nav(true)}
        </nav>
        <div className="settings-main">
          <div className="settings-head">
            <div>
              <h1>My workshop</h1>
              <p className="hint">Tell the app what you have, and it checks your designs against it. Changes are saved as you make them.</p>
            </div>
            <button className="primary" onClick={() => set({ settingsAt: null })}>
              Done
            </button>
          </div>
          <JigsCard />
          <SizesCard onLibrary={onLibrary} />
          <ToolsCard />
          <CopperCard />
          <PrintCard />
          <h2 className="settings-group">What new projects start with</h2>
          <SeamsCard />
          <SheetsCard />
        </div>
      </div>
    </div>
  )
}
