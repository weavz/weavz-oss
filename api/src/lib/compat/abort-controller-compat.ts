/**
 * CF Workers-compatible drop-in replacement for the Node.js `abort-controller` package.
 *
 * CF Workers has native AbortController — this module re-exports it, avoiding
 * the problematic `new Request('')` detection code in the airtable package's
 * bundled abort-controller polyfill.
 */

const _AbortController = AbortController
export { _AbortController as AbortController }
export default AbortController
