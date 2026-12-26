/**
 * The solid engine (manifold-3d, a WebAssembly library), loaded the first time
 * a 3D object is opened. Everything that needs it asks `solid()`; before it has
 * arrived that is null and the caller says so.
 */
import type { ManifoldToplevel } from 'manifold-3d'

let engine: ManifoldToplevel | null = null
let loading: Promise<ManifoldToplevel> | null = null

export const solid = () => engine

export function loadSolid(): Promise<ManifoldToplevel> {
  loading ??= (async () => {
    const { default: Module } = await import('manifold-3d')
    // the bundler gives the .wasm file its own address; tests read it from the package
    const w = import.meta.env.VITEST ? await Module() : await Module({ locateFile: await wasmAddress() })
    w.setup()
    engine = w
    return w
  })()
  loading.catch(() => (loading = null))
  return loading
}

async function wasmAddress() {
  const { default: url } = await import('manifold-3d/manifold.wasm?url')
  return () => url
}
