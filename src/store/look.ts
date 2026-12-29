/** The colours of the app itself. Kept in this browser, not in the project: designs and prints never change with it. */
import { create } from 'zustand'

export type LookId = 'paper' | 'mist' | 'rose' | 'night' | 'blueprint' | 'workshop' | 'contrast'
type Look = { id: LookId; name: string; dark?: boolean; /** background, panel, ink, accent: what its button shows */ colors: [string, string, string, string] }

export const LOOKS: Look[] = [
  { id: 'paper', name: 'Paper', colors: ['#e4dfd6', '#faf8f4', '#26221d', '#2f6fbf'] },
  { id: 'mist', name: 'Mist', colors: ['#d5dee3', '#f6f9fa', '#1d262b', '#0f7285'] },
  { id: 'rose', name: 'Rose', colors: ['#ead6da', '#fdf6f7', '#301d23', '#ad2f5f'] },
  { id: 'night', name: 'Night', dark: true, colors: ['#3a3f46', '#22252a', '#e9ebee', '#5c9cf0'] },
  { id: 'blueprint', name: 'Blueprint', dark: true, colors: ['#1f4a85', '#13305a', '#edf4ff', '#ffd166'] },
  { id: 'workshop', name: 'Workshop', dark: true, colors: ['#503d30', '#2c211a', '#f6eadb', '#e69a4c'] },
  { id: 'contrast', name: 'High contrast', dark: true, colors: ['#333', '#000', '#fff', '#ffe14d'] },
]
/** 'auto' is Paper by day and Night when the computer is set to dark. */
export type LookChoice = LookId | 'auto'

const KEY = 'gs-look'
const known = (v: unknown): LookChoice => (v === 'auto' || LOOKS.some((l) => l.id === v) ? (v as LookChoice) : 'paper')
const read = (): LookChoice => {
  try {
    return known(localStorage.getItem(KEY))
  } catch {
    return 'paper'
  }
}

export const useLook = create<{ choice: LookChoice }>(() => ({ choice: 'paper' }))

const dark = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
export const lookFor = (c: LookChoice, isDark = dark()): LookId => (c === 'auto' ? (isDark ? 'night' : 'paper') : c)

function show(c: LookChoice) {
  const id = lookFor(c), root = document.documentElement
  if (id === 'paper') delete root.dataset.look
  else root.dataset.look = id
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', LOOKS.find((l) => l.id === id)!.colors[1])
}

export function setLook(c: LookChoice) {
  try {
    localStorage.setItem(KEY, c)
  } catch {
    /* it just won't be remembered */
  }
  useLook.setState({ choice: c })
  show(c)
}

/** Put on the look last chosen, and keep up with other windows and the computer's own setting. */
export function initLook() {
  const again = () => {
    useLook.setState({ choice: read() })
    show(read())
  }
  again()
  window.addEventListener('storage', (e) => e.key === KEY && again())
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => show(useLook.getState().choice))
}
