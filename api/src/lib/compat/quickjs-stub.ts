/**
 * Stub for quickjs-emscripten on CF Workers.
 *
 * This module is used as a wrangler alias for the `quickjs-emscripten` package.
 * It re-exports `shouldInterruptAfterDeadline` from `quickjs-emscripten-core`
 * (which is a small JS-only package with no WASM) so that sandbox.ts and the
 * Code piece can import it without bundling the full quickjs-emscripten package
 * and its multiple WASM variants.
 *
 * The actual QuickJS WASM module is loaded via `quickjs.ts` which uses
 * `quickjs-emscripten-core` + a static .wasm import on CF Workers.
 */

export { shouldInterruptAfterDeadline } from 'quickjs-emscripten-core'

export function getQuickJS(): never {
  throw new Error('QuickJS full package is not available on CF Workers. Use quickjs.ts instead.')
}
