import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** Writes sw.js, which keeps a copy of every built file on the device so the app opens with no internet. */
function offline(): Plugin {
  let dir = ''
  return {
    name: 'glass-studio-offline',
    apply: 'build',
    configResolved(c) {
      dir = resolve(c.root, c.build.outDir)
    },
    closeBundle() {
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && f.name !== 'sw.js')
        .map((f) => join(f.parentPath, f.name).slice(dir.length + 1).replaceAll('\\', '/'))
        .sort()
      const hash = createHash('sha256')
      for (const f of files) hash.update(f).update(readFileSync(join(dir, f)))
      const worker = readFileSync(resolve(import.meta.dirname, 'src/offline-worker.js'), 'utf8')
      writeFileSync(join(dir, 'sw.js'), `const VERSION = ${JSON.stringify(hash.digest('hex').slice(0, 12))}\nconst FILES = ${JSON.stringify(files)}\n${worker}`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // relative asset paths, so the built app works from any folder or host
  base: './',
  plugins: [react(), offline()],
})
