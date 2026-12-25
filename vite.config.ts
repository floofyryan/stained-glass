import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // relative asset paths, so the built app works from any folder or host
  base: './',
  plugins: [react()],
})
