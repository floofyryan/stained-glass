/**
 * Runs the sheet layouts in the background, one job per glass colour, and
 * remembers the results. Results are looked up by a key that spells out
 * everything they depend on (see layoutJobs), so an edit to one colour only
 * redoes that colour, and an out-of-date result can never be handed out.
 */
import { runJob, type LayoutJob } from '../geometry/layoutJobs'
import type { GlassPlan } from '../geometry/nesting'

export type WorkerRequest = LayoutJob
export type WorkerReply = { key: string; plan: GlassPlan } | { key: string; error: string }
export type WorkerLike = {
  postMessage: (m: WorkerRequest) => void
  terminate: () => void
  onmessage: ((e: MessageEvent<WorkerReply>) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
  onmessageerror: ((e: MessageEvent) => void) | null
}

const REMEMBER = 120

export class LayoutPlanner {
  /** how many jobs have been worked out so far (not counting ones remembered) */
  computed = 0
  /** goes up whenever a result arrives */
  version = 0
  private done = new Map<string, GlassPlan>()
  private failed = new Set<string>()
  private wants = new Map<object, LayoutJob[]>()
  private queue: LayoutJob[] = []
  private running = new Map<WorkerLike, LayoutJob>()
  private idle: WorkerLike[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<() => void>()
  private makeWorker: (() => WorkerLike) | null
  private size: number

  /** Without makeWorker (or once a worker fails to load) jobs run on this thread, one per timer tick. */
  constructor(makeWorker: (() => WorkerLike) | null, size = 1) {
    this.makeWorker = makeWorker
    this.size = size
  }

  get usingWorkers() {
    return !!this.makeWorker
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  get(key: string): GlassPlan | undefined {
    return this.done.get(key)
  }

  hasFailed(key: string) {
    return this.failed.has(key)
  }

  /** Forget failures, so the jobs still wanted are tried again. */
  retry() {
    this.failed.clear()
    this.schedule()
    this.changed()
  }

  /** Set the jobs `owner` needs now. Work nobody needs any more is stopped. */
  want(owner: object, jobs: LayoutJob[]) {
    if (jobs.length) this.wants.set(owner, jobs)
    else this.wants.delete(owner)
    this.schedule()
  }

  private changed() {
    this.version++
    for (const fn of [...this.listeners]) fn()
  }

  private schedule() {
    const wanted = new Map<string, LayoutJob>()
    for (const jobs of this.wants.values()) for (const j of jobs) wanted.set(j.key, j)
    for (const [w, job] of [...this.running])
      if (!wanted.has(job.key)) {
        // a worker can't be interrupted, only stopped; a new one takes its place when needed
        this.running.delete(w)
        w.terminate()
      }
    const busy = new Set([...this.running.values()].map((j) => j.key))
    this.queue = [...wanted.values()].filter((j) => !busy.has(j.key) && !this.done.has(j.key) && !this.failed.has(j.key))
    // the longest jobs first, so they don't hold everything up at the end
    this.queue.sort((a, b) => b.pieces.length - a.pieces.length)
    // keep what's in use from being forgotten
    for (const key of wanted.keys()) {
      const plan = this.done.get(key)
      if (plan) {
        this.done.delete(key)
        this.done.set(key, plan)
      }
    }
    this.pump()
  }

  private pump() {
    while (this.makeWorker && this.queue.length && this.running.size < this.size) {
      let w = this.idle.pop()
      if (!w) {
        try {
          w = this.makeWorker()
        } catch {
          this.giveUpOnWorkers()
          break
        }
        const worker = w
        worker.onmessage = (e) => this.onReply(worker, e.data)
        worker.onerror = (e) => {
          e.preventDefault()
          this.giveUpOnWorkers()
        }
        worker.onmessageerror = () => this.giveUpOnWorkers()
      }
      const job = this.queue.shift()!
      this.running.set(w, job)
      w.postMessage(job)
    }
    if (!this.makeWorker && this.queue.length && this.timer === null) this.timer = setTimeout(this.runHere, 0)
  }

  /** Workers are blocked or didn't load: do the work here instead, with pauses so the screen can catch up. */
  private giveUpOnWorkers() {
    if (!this.makeWorker) return
    this.makeWorker = null
    for (const w of [...this.running.keys(), ...this.idle]) w.terminate()
    this.running.clear()
    this.idle = []
    this.schedule()
  }

  private runHere = () => {
    this.timer = null
    const job = this.queue.shift()
    if (!job) return
    let reply: WorkerReply
    try {
      reply = { key: job.key, plan: runJob(job) }
    } catch (e) {
      reply = { key: job.key, error: String(e) }
    }
    this.finish(reply)
    this.pump()
  }

  private onReply(w: WorkerLike, reply: WorkerReply) {
    if (this.running.get(w)?.key !== reply.key) return
    this.running.delete(w)
    this.idle.push(w)
    this.finish(reply)
    this.pump()
  }

  private finish(reply: WorkerReply) {
    if ('error' in reply) {
      console.warn('Sheet layout failed', reply.error)
      this.failed.add(reply.key)
    } else {
      this.computed++
      this.done.set(reply.key, reply.plan)
      const inUse = new Set([...this.wants.values()].flatMap((jobs) => jobs.map((j) => j.key)))
      for (const key of this.done.keys()) {
        if (this.done.size <= REMEMBER) break
        if (!inUse.has(key)) this.done.delete(key)
      }
    }
    this.changed()
  }
}

/** One planner for the whole app. Leaves a processor core free for the screen. */
export const planner = new LayoutPlanner(
  typeof Worker === 'undefined' ? null : () => new Worker(new URL('./layoutWorker.ts', import.meta.url), { type: 'module' }) as WorkerLike,
  Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)),
)
