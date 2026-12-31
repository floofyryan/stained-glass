/** Turns pictures into designs away from the main thread, so the window never freezes. */
import { designFrom, readPicture, type DesignOptions, type PanelSize, type PictureDesign, type PictureRead } from './design'

export type Job = {
  id: number
  /** the same picture in the same place: no need to read it again */
  key: string
  rgba?: Uint8ClampedArray
  panel: PanelSize
  minWidth: number
  lines?: boolean
  face?: number
  opts: DesignOptions
}
export type Answer = { id: number; design?: PictureDesign; error?: string }

let last: { key: string; read: PictureRead } | null = null

export function work(job: Job): Answer {
  try {
    if (last?.key !== job.key) {
      if (!job.rgba) throw new Error('No picture')
      last = { key: job.key, read: readPicture(job.rgba, job.panel, job.minWidth, { lines: job.lines, face: job.face }) }
    }
    return { id: job.id, design: designFrom(last.read, job.opts) }
  } catch (e) {
    last = null
    return { id: job.id, error: (e as Error).message }
  }
}

// also loaded on the main thread, where a browser won't start a worker
if (typeof document === 'undefined' && typeof postMessage === 'function') addEventListener('message', (e: MessageEvent<Job>) => postMessage(work(e.data)))
