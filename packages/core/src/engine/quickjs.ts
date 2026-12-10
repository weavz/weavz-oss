/**
 * QuickJS WASM module loader — abstracts initialization for both runtimes.
 *
 * Node.js:    Uses `getQuickJS()` from `quickjs-emscripten` (filesystem WASM loading)
 * CF Workers: Uses `quickjs-emscripten-core` + static WASM import of the minimal
 *             release-sync variant (~519KB). The full `quickjs-emscripten` package
 *             is aliased to a stub via wrangler.jsonc to prevent bundling all variants.
 *
 * Usage:
 *   import { getQuickJSModule } from '../engine/quickjs'
 *   const QuickJS = await getQuickJSModule()
 */

import type { QuickJSWASMModule } from 'quickjs-emscripten-core'

let _cachedModule: QuickJSWASMModule | null = null

/**
 * Get the QuickJS WASM module, cached as a singleton.
 *
 * On Node.js: loads via quickjs-emscripten (filesystem WASM)
 * On CF Workers: loads via quickjs-emscripten-core + static WASM import
 */
export async function getQuickJSModule(): Promise<QuickJSWASMModule> {
  if (_cachedModule) return _cachedModule

  try {
    // Try the full quickjs-emscripten package first (Node.js path).
    // On CF Workers this import is aliased to the stub which throws.
    const { getQuickJS } = await import('quickjs-emscripten')
    _cachedModule = await getQuickJS()
  } catch {
    // CF Workers path: use quickjs-emscripten-core + static WASM variant
    const { newQuickJSWASMModuleFromVariant, newVariant } = await import('quickjs-emscripten-core')
    const baseVariant = (await import('@jitl/quickjs-wasmfile-release-sync')).default
    const variant = newVariant(baseVariant, {
      wasmModule: (await import('./quickjs-release-sync.wasm')).default,
    })
    _cachedModule = await newQuickJSWASMModuleFromVariant(variant)
  }

  return _cachedModule
}
