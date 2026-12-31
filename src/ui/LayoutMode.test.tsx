// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { starterLibrary } from '../model/defaults'
import { SAMPLES } from '../model/samples'
import { useStore } from '../store/store'
import { LayoutMode } from './LayoutMode'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let box: HTMLElement
const button = (text: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent!.trim().startsWith(text)).pop() as HTMLButtonElement | undefined
const click = (text: string) => act(async () => button(text)!.click())
async function finish() {
  for (let i = 0; i < 500 && document.querySelector('[role=status], .pending'); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))))
  expect(document.querySelector('.pending')).toBeNull()
}

beforeEach(async () => {
  useStore.getState().loadProject(SAMPLES[0].make())
  useStore.setState({ library: starterLibrary(), mode: 'layout' })
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  await act(async () => root.render(<LayoutMode />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
})

describe('the Sheets step while the layout is worked out', () => {
  it('shows progress first, then the sheets, and only then lets you record the cut', async () => {
    act(() => useStore.getState().setLibrary((l) => l.map((g) => ({ ...g, quantity: 7 }))))
    expect(document.querySelector('progress')).not.toBeNull()
    expect(button('I’ve cut this glass')!.disabled).toBe(true)
    await finish()
    expect(document.querySelector('progress')).toBeNull()
    expect(document.querySelectorAll('.sheet-card').length).toBeGreaterThan(0)
    expect(button('I’ve cut this glass')!.disabled).toBe(false)
  })

  it('never records a plan the design or glass has moved on from', async () => {
    await finish()
    await click('I’ve cut this glass')
    const confirm = button('Record cut')!
    // the glass changes and the button is pressed before anything can redraw
    const changed = useStore.getState().library.map((g) => ({ ...g, quantity: g.quantity + 1 }))
    await act(async () => {
      useStore.setState({ library: changed })
      confirm.click()
    })
    expect(useStore.getState().library).toBe(changed)
    // whether or not the new layout is done yet, only a finished one can be recorded
    expect(button('I’ve cut this glass')?.disabled).toBe(!!document.querySelector('[role=status], .pending'))
    // once worked out again, it can be recorded, and it comes off the new library
    await finish()
    if (!button('Record cut')) await click('I’ve cut this glass')
    await click('Record cut')
    const total = (l: typeof changed) => l.filter((g) => !g.isScrap).reduce((t, g) => t + g.quantity, 0)
    expect(total(useStore.getState().library)).toBeLessThan(total(changed))
  })
})
