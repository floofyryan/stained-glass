// Saving files. In a normal browser tab this is a plain download; when the app is
// hosted as a claude.ai page (a sandboxed frame), downloads go through the host.
type Host = { use?: (name: string) => Promise<unknown> }
type Downloads = { save: (r: { filename: string; data: Blob }) => Promise<unknown> }

const host = (globalThis as { claude?: Host }).claude
export const hosted = !!host?.use
const downloads: Promise<Downloads | null> = hosted ? (host!.use!('downloads') as Promise<Downloads | null>).catch(() => null) : Promise.resolve(null)

export async function saveFile(name: string, blob: Blob): Promise<void> {
  if (hosted) {
    const d = await downloads
    if (!d) throw new Error('Saving files is not available here. Open the page on claude.ai while signed in.')
    try {
      await d.save({ filename: name, data: blob })
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'declined') return
      throw new Error((e as { message?: string }).message || 'The file could not be saved.')
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Report a failed save without the blocked alert(). */
export function saveFileOrWarn(name: string, blob: Blob) {
  saveFile(name, blob).catch((e: Error) => window.dispatchEvent(new CustomEvent('gs-toast', { detail: e.message })))
}
