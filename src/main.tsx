import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { useStore } from './store/store'
import { useModel } from './store/model'
import { SAMPLES } from './model/samples'
import { keepOffline } from './offline'
import { initPersistence } from './store/persist'

if (import.meta.env.DEV) Object.assign(window, { gs: { useStore, useModel, SAMPLES } })

void initPersistence()
keepOffline()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
