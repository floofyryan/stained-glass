import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Root } from './ui/Root'
import { initLook } from './store/look'
import { beMain, beSecond, canLink, secondFromHash } from './store/windows'
import { useStore } from './store/store'
import { useModel } from './store/model'
import { SAMPLES } from './model/samples'
import { keepOffline } from './offline'
import { initPersistence } from './store/persist'

if (import.meta.env.DEV) Object.assign(window, { gs: { useStore, useModel, SAMPLES } })

initLook()
const view = secondFromHash(location.hash)
if (view && canLink()) beSecond(view)
else void initPersistence().then(() => canLink() && beMain())
keepOffline()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
