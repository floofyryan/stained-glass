/** Asks the worker for designs, one at a time. While it's busy only the newest question waits; older ones are dropped. */
import type { Answer, Job } from './worker'

type Ask = { job: Omit<Job, 'id' | 'rgba'>; pixels: () => Uint8ClampedArray; done: (a: Answer) => void }

export class Designer {
  private worker: Worker | null = null
  private here: ((job: Job) => Answer) | null = null
  private now: { id: number; ask: Ask } | null = null
  private next: Ask | null = null
  private sent = ''
  private id = 0

  constructor() {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<Answer>) => this.answer(e.data)
      this.worker.onerror = (e) => {
        // it couldn't start (some browsers won't, from a file): do the work here instead
        e.preventDefault()
        this.worker?.terminate()
        this.worker = null
        this.sent = ''
        const ask = this.next ?? this.now?.ask
        this.now = this.next = null
        if (ask) this.send(ask)
      }
    } catch {
      this.worker = null
    }
  }

  ask(ask: Ask) {
    if (this.now) this.next = ask
    else this.send(ask)
  }

  stop() {
    this.worker?.terminate()
    this.worker = null
    this.now = this.next = null
    this.id++
  }

  private send(ask: Ask) {
    const id = ++this.id
    this.now = { id, ask }
    const rgba = this.sent === ask.job.key ? undefined : ask.pixels()
    this.sent = ask.job.key
    const job: Job = { ...ask.job, id, rgba }
    if (this.worker) this.worker.postMessage(job, rgba ? [rgba.buffer as ArrayBuffer] : [])
    else void this.workHere(job)
  }

  private async workHere(job: Job) {
    this.here ??= (await import('./worker')).work
    // let the window draw first
    await new Promise((r) => setTimeout(r, 30))
    if (this.now?.id === job.id) this.answer(this.here(job))
  }

  private answer(a: Answer) {
    if (a.id !== this.now?.id) return
    const { ask } = this.now
    this.now = null
    if (a.error) this.sent = ''
    ask.done(a)
    const next = this.next
    this.next = null
    if (next) this.send(next)
  }
}
