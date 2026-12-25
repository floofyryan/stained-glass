import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { useStore } from './store/store'
import { SAMPLES } from './model/samples'

if (import.meta.env.DEV) Object.assign(window, { gs: { useStore, SAMPLES } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
