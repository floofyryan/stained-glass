import { createContext, useContext } from 'react'

/** Inches per screen pixel, so overlays can size marks in screen units. */
export const ViewContext = createContext<{ px: number; zoom: number }>({ px: 0.01, zoom: 100 })
export const useView = () => useContext(ViewContext)
