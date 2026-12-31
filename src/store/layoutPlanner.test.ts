import { describe, expect, it, vi } from 'vitest'
import { makeJob, runJob, type LayoutJob } from '../geometry/layoutJobs'
import type { GlassSheet } from '../model/types'
import { LayoutPlanner, type WorkerLike, type WorkerReply } from './layoutPlanner'

const lib: GlassSheet[] = ['a', 'b', 'c'].map((id) => ({ id, name: id, color: '#000000', type: 'cathedral', width: 4, height: 6, quantity: 2, grain: 'none' }))
const job = (family: string, size = 1) =>
  makeJob(family, [{ pieceId: 'p', number: 1, outline: [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }] }], lib, { cuttingRoom: 1 / 8, edgeTrim: 0, minScrap: 1, allowRotation: true })

class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = []
  onmessage: WorkerLike['onmessage'] = null
  onerror: WorkerLike['onerror'] = null
  onmessageerror: WorkerLike['onmessageerror'] = null
  got: LayoutJob[] = []
  stopped = false
  constructor() {
    FakeWorker.all.push(this)
  }
  postMessage(m: LayoutJob) {
    this.got.push(m)
  }
  terminate() {
    this.stopped = true
  }
  reply(m?: WorkerReply) {
    const j = this.got[this.got.length - 1]
    this.onmessage!({ data: m ?? { key: j.key, plan: runJob(j) } } as MessageEvent<WorkerReply>)
  }
}
const setup = (size: number) => {
  FakeWorker.all = []
  return new LayoutPlanner(() => new FakeWorker(), size)
}
const settle = () => new Promise((r) => setTimeout(r, 30))

describe('background layout', () => {
  it('shares the work out, reuses workers, and tells listeners as each colour finishes', () => {
    const pl = setup(2)
    const heard = vi.fn()
    pl.subscribe(heard)
    const jobs = [job('a'), job('b'), job('c')]
    pl.want({}, jobs)
    expect(FakeWorker.all).toHaveLength(2)
    FakeWorker.all[0].reply()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(pl.get(jobs[0].key)).toEqual(runJob(jobs[0]))
    expect(pl.get(jobs[2].key)).toBeUndefined()
    expect(FakeWorker.all[0].got.map((j) => j.family)).toEqual(['a', 'c'])
    expect(FakeWorker.all).toHaveLength(2)
  })

  it('stops work that a change made pointless, keeps the rest, and ignores a late answer', () => {
    const pl = setup(2)
    const owner = {}
    const old = [job('a'), job('b')]
    pl.want(owner, old)
    const [wa, wb] = FakeWorker.all
    const next = [job('a', 2), old[1]]
    pl.want(owner, next)
    expect(wa.stopped).toBe(true)
    expect(wb.stopped).toBe(false)
    expect(wb.got).toHaveLength(1)
    wa.reply() // too late
    expect(pl.get(old[0].key)).toBeUndefined()
    expect(pl.get(next[0].key)).toBeUndefined()
    FakeWorker.all[2].reply()
    expect(pl.get(next[0].key)).toEqual(runJob(next[0]))
  })

  it('stops when nobody is looking, but not while someone still is', () => {
    const pl = setup(1)
    const [one, two] = [{}, {}]
    pl.want(one, [job('a')])
    pl.want(two, [job('a')])
    pl.want(one, [])
    expect(FakeWorker.all[0].stopped).toBe(false)
    pl.want(two, [])
    expect(FakeWorker.all[0].stopped).toBe(true)
  })

  it('does the work on this thread when workers are missing, blocked or fail to load', async () => {
    const jobs = [job('a'), job('b')]
    const blocked = new LayoutPlanner(() => {
      throw new Error('blocked')
    })
    const broken = setup(2)
    for (const pl of [new LayoutPlanner(null), blocked, broken]) {
      pl.want({}, jobs)
      expect(pl.get(jobs[0].key)).toBeUndefined() // never before the screen has had a chance to draw
      if (pl === broken) FakeWorker.all[0].onerror!({ preventDefault() {} } as ErrorEvent)
      await settle()
      for (const j of jobs) expect(pl.get(j.key)).toEqual(runJob(j))
      expect(pl.usingWorkers).toBe(false)
    }
  })

  it('reports a failed colour once and tries it again only when asked', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pl = setup(1)
    const owner = {}
    const j = job('a')
    pl.want(owner, [j])
    FakeWorker.all[0].reply({ key: j.key, error: 'oops' })
    expect(pl.hasFailed(j.key)).toBe(true)
    pl.want(owner, [j])
    expect(FakeWorker.all[0].got).toHaveLength(1)
    pl.retry()
    FakeWorker.all[0].reply()
    expect(pl.get(j.key)).toBeDefined()
    expect(pl.hasFailed(j.key)).toBe(false)
    warn.mockRestore()
  })
})
