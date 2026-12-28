/** Lays out one glass colour at a time, off the main thread. */
import { runJob } from '../geometry/layoutJobs'
import type { WorkerReply, WorkerRequest } from './layoutPlanner'

const scope = self as unknown as { onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null; postMessage: (m: WorkerReply) => void }

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage({ key: data.key, plan: runJob(data) })
  } catch (e) {
    scope.postMessage({ key: data.key, error: e instanceof Error ? e.message : String(e) })
  }
}
