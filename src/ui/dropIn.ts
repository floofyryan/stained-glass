/** Dropping, pasting or choosing files: pictures become trace layers, SVG drawings go to the import dialog. */
import { uid } from '../model/defaults'
import type { Pt, TraceImage } from '../model/types'
import { useStore } from '../store/store'
import { isProjectFile, openFile } from './openFile'

const MAX_PX = 2400

export const isSvgFile = (f: File) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name)

function readAsDataUrl(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(f)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error("That picture couldn't be opened."))
    img.src = src
  })
}

/** Big photos are scaled down so projects and backups stay a sensible size. */
async function prepare(f: Blob): Promise<{ dataUrl: string; aspect: number }> {
  const raw = await readAsDataUrl(f)
  const img = await loadImage(raw)
  const w = img.naturalWidth || 1
  const h = img.naturalHeight || 1
  const aspect = h / w
  if (Math.max(w, h) <= MAX_PX || f.type === 'image/svg+xml') return { dataUrl: raw, aspect }
  const s = MAX_PX / Math.max(w, h)
  const c = document.createElement('canvas')
  c.width = Math.round(w * s)
  c.height = Math.round(h * s)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const png = f.type === 'image/png' || f.type === 'image/gif'
  return { dataUrl: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9), aspect }
}

/** Add a picture to trace over, centred on `at` (or the panel) and sized to fit. */
export async function addPicture(f: Blob, name: string, at?: Pt): Promise<TraceImage> {
  const { dataUrl, aspect } = await prepare(f)
  const { project, update, set } = useStore.getState()
  const width = Math.min(project.width * 0.9, (project.height * 0.9) / aspect)
  const c = at ?? { x: project.width / 2, y: project.height / 2 }
  const t: TraceImage = { id: uid('img_'), name: name || 'Picture', dataUrl, x: c.x - width / 2, y: c.y - (width * aspect) / 2, width, aspect, opacity: 0.5, visible: true, locked: false }
  update((p) => ({ ...p, traces: [...(p.traces ?? []), t] }))
  set({ selectedTrace: t.id })
  return t
}

/** Handle files from a drop, paste or file picker. Returns a message for anything that wasn't used. */
export async function takeFiles(files: File[], at?: Pt): Promise<string | null> {
  const skipped: string[] = []
  let svgTaken = false
  for (const f of files) {
    try {
      if (isProjectFile(f)) {
        const r = await openFile(f)
        if (r.bad) skipped.push(f.name)
        else window.dispatchEvent(new CustomEvent('gs-toast', { detail: r.text }))
      } else if (isSvgFile(f)) {
        if (svgTaken) {
          skipped.push(f.name)
          continue
        }
        svgTaken = true
        useStore.getState().set({ pendingSvg: { name: f.name, text: await f.text() } })
      } else if (f.type.startsWith('image/')) await addPicture(f, f.name.replace(/\.[^.]+$/, ''), at)
      else skipped.push(f.name)
    } catch {
      skipped.push(f.name)
    }
  }
  return skipped.length ? `Couldn’t use ${skipped.join(', ')}. You can drop pictures (PNG, JPG…) to trace over, one SVG drawing to turn into lines, or a saved Glass Studio project.` : null
}
