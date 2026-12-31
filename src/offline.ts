import { hosted } from './ui/save'

/** Keep the app on this device, so it opens at the bench with no internet. Only works from a web address. */
export function keepOffline() {
  if (!import.meta.env.PROD || hosted || !('serviceWorker' in navigator) || !window.isSecureContext || !location.protocol.startsWith('http')) return
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js')
      reg.addEventListener('updatefound', () => {
        const next = reg.installing
        // nothing to say the first time: there is no older version open
        if (!navigator.serviceWorker.controller) return
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed') window.dispatchEvent(new CustomEvent('gs-toast', { detail: 'A newer version is ready. Close the app and open it again to use it.' }))
        })
      })
      // installed on the home screen: ask the browser not to clear projects when space runs low
      if (window.matchMedia('(display-mode: standalone)').matches) await navigator.storage?.persist?.()
    } catch (e) {
      console.warn('Could not save the app for use offline', e)
    }
  })
}
