import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { useStore } from './store/store'
import { SAMPLES } from './model/samples'
import { initPersistence } from './store/persist'

if (import.meta.env.DEV) Object.assign(window, { gs: { useStore, SAMPLES } })

void initPersistence()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
