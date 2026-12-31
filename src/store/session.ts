/**
 * A modelling step while it is being made: settings change (by dragging, typing
 * or the card), the result is worked out and shown, and it is saved or dropped.
 * The same card changes a step that is already saved.
 */
import { fieldsOf, setField, type Field } from '../features/describe'
import { bodyId, findEdge } from '../features/refs'
import { runFeature } from '../features/run'
import type { Feature, FeatureBody } from '../features/types'
import { selFrom } from '../mesh/ops'
import { parseInches } from '../model/units'
import { loadSolid, solid } from '../solid/engine'
import { commitFeature, currentMesh, newKey, useModel, type Session } from './model'
import { sourceIn } from './replay'
import { useStore } from './store'

const md = () => useModel.getState()
const toast = (msg: string) => typeof window !== 'undefined' && window.dispatchEvent(new CustomEvent('gs-toast', { detail: msg }))

function work(feature: Feature, base: Session['base']): Pick<Session, 'out' | 'error'> {
  const st = useStore.getState()
  const r = runFeature(base, feature, { source: sourceIn(st.start, st.steps.slice(0, st.cursor)) })
  return 'error' in r ? { out: null, error: r.error } : { out: r, error: null }
}

/** Start a step; nothing is saved until confirm. */
export function begin(f: FeatureBody): boolean {
  const base = currentMesh()
  if (!base) return false
  if (!solid()) void loadSolid().then(() => md().session?.live && change({}), () => toast('The part of the program that joins and cuts shapes couldn’t be loaded. Check your connection and try again.'))
  const feature = { ...f, key: newKey() } as Feature
  const r = work(feature, base)
  md().set({ session: { feature, live: true, stepId: null, base, typed: null, ...r }, preview: r.out?.mesh ?? base, lastOp: null })
  return true
}

/** Change the step in progress. */
export function change(patch: Partial<Feature> | ((f: Feature) => Feature), note?: string) {
  const s = md().session
  if (!s) return
  const feature = typeof patch === 'function' ? patch(s.feature) : ({ ...s.feature, ...patch } as Feature)
  if (s.live) {
    const r = work(feature, s.base)
    md().set({ session: { ...s, feature, note, ...r }, preview: r.out?.mesh ?? s.base })
    return
  }
  if (!s.stepId) return
  const err = useStore.getState().editStep(s.stepId, { kind: 'feature', feature })
  // what it touched or joined was true of the settings before
  md().set({ session: { ...s, feature: err ? s.feature : feature, error: err, out: err || !s.out ? s.out : { ...s.out, touches: undefined, joins: undefined } } })
}

export function cancel() {
  md().set({ session: null, preview: null, status: '', hints: [] })
}

/** Save it. The card stays, to change the numbers. */
export function confirm(): boolean {
  const s = md().session
  if (!s) return false
  if (!s.live) {
    closeCard()
    return true
  }
  if (s.error) {
    toast(s.error)
    return false
  }
  const f = s.feature
  md().set({ session: null, preview: null, status: '', hints: [] })
  if ((f.kind === 'pull' && f.extent.to === 'distance' && Math.abs(f.d) < 1e-6) || ((f.kind === 'ridge' || f.kind === 'edge') && Math.abs(f.d) < 1e-6)) return false
  const r = commitFeature(f)
  if (!r) return false
  const m = currentMesh()!
  let has = r.result.sel.filter((id) => m.faces.some((x) => x.id === id))
  // a new or joined part is selected as a part, ready to move
  const on = m.faces.find((x) => x.id === has[0])
  const whole = on && ['shape', 'combine', 'move'].includes(f.kind) ? bodyId(on) : null
  if (whole !== null) has = m.faces.filter((x) => bodyId(x) === whole).map((x) => x.id)
  md().set({
    session: { ...s, feature: r.result.feature ?? f, live: false, stepId: r.id, base: m, out: r.result, typed: null, note: undefined },
    selectMode: 'face', sel: selFrom(m, 'face', { faces: has }), regions: [], curves: [], body: whole, lastOp: null,
    ...(f.kind === 'pull' && f.extent.to === 'distance' ? { lastPull: f.d } : {}),
  })
  // an edge stays picked, ready to be pulled on
  const at = r.result.edges?.map((e) => findEdge(m, e)).filter((k): k is string => !!k)
  if (at?.length) md().set({ selectMode: 'edge', sel: selFrom(m, 'edge', { edges: at }) })
  return true
}

/** Make a step straight away and show its card. */
export const make = (f: FeatureBody) => begin(f) && confirm()

/** Open the card on a saved step. */
export function openStep(id: string) {
  const st = useStore.getState()
  const s = st.steps.find((x) => x.id === id)
  const m = currentMesh()
  if (!m || s?.edit?.kind !== 'feature') return
  md().set({ edit: true, preview: null, session: { feature: s.edit.feature, live: false, stepId: id, base: m, out: null, error: s.problem ?? null, typed: null } })
}
export function closeCard() {
  if (md().session && !md().session!.live) md().set({ session: null })
}

const typable = (f: Feature) => fieldsOf(f).map((x, i) => ({ x, i })).filter(({ x }) => x.type === 'in' || x.type === 'num' || x.type === 'deg')

/** What typed text means for a setting: inches (3/8, 10mm) or a plain number. */
export function readField(x: Field, text: string): number | null {
  if (x.type === 'in') return parseInches(text)
  const n = Number(text)
  return text.trim() && Number.isFinite(n) ? n : null
}

/**
 * Number keys while a step is being made, or just after: they fill in its
 * settings in order. Returns true if the key was used.
 */
export function typeKey(e: { code: string; key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  const s = md().session
  if (!s || e.ctrlKey || e.metaKey || e.altKey) return false
  const list = typable(s.feature)
  if (!list.length) return false
  const k = e.code
  const cur = s.typed
  const at = cur ? Math.max(0, list.findIndex(({ i }) => i === cur.field)) : 0
  let text = cur?.text ?? ''
  const isDigit = /^(Digit|Numpad)[0-9]$/.test(k) && !e.shiftKey
  if (k === 'Tab') {
    // pulls use Tab for what they do; drawings go to the next size
    if (s.feature.kind !== 'sketch') return false
    const next = list[(at + (cur || !s.live ? 1 : 1)) % list.length]
    apply(s, list[at].x, text)
    md().set({ session: { ...md().session!, typed: { field: next.i, text: '' } } })
    return true
  }
  if (!cur && !isDigit && k !== 'Minus' && k !== 'NumpadSubtract' && k !== 'Period' && k !== 'NumpadDecimal') return false
  if (isDigit) text += k.slice(-1)
  else if (k === 'Period' || k === 'NumpadDecimal') text += '.'
  else if (k === 'Slash' || k === 'NumpadDivide') text += '/'
  else if (k === 'Minus' || k === 'NumpadSubtract') text = text.startsWith('-') ? text.slice(1) : '-' + text
  else if (k === 'Backspace') text = text.slice(0, -1)
  else if (k === 'Space' && /^-?\d+$/.test(text)) text += ' '
  else if (k === 'KeyM' || k === 'KeyC') text += k === 'KeyM' ? 'm' : 'c'
  else if (k === 'Enter' || k === 'NumpadEnter' || k === 'Space') {
    if (!apply(s, list[at].x, text)) return true
    confirm()
    return true
  } else return false
  const field = list[at]
  md().set({ session: { ...s, typed: { field: field.i, text } } })
  if (s.live) {
    const v = readField(field.x, text)
    if (v !== null) change((f) => signed(f, field.x.key, v))
  }
  return true
}
/** A typed pull goes the way it is being dragged. */
function signed(f: Feature, key: string, v: number): Feature {
  const back = key === 'd' && (f.kind === 'pull' || f.kind === 'edge') && f.d < 0 && v > 0
  const g = setField(f, key, back ? -v : v)
  return g.kind === 'pull' && key === 'd' ? { ...g, extent: { to: 'distance' } } : g
}
function apply(s: Session, x: Field, text: string): boolean {
  if (!text) return true
  const v = readField(x, text)
  if (v === null || ('min' in x && x.min !== undefined && v < x.min)) {
    toast(`“${text}” isn’t a size. Try 2, 1 1/2, 3/8 or 10mm.`)
    md().set({ session: { ...md().session!, typed: { field: s.typed?.field ?? 0, text: '' } } })
    return false
  }
  change((f) => signed(f, x.key, v))
  return true
}
