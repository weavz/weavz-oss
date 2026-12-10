/**
 * Stub for playwright-core in CF Workers.
 *
 * Some integration packages (e.g., metabase) depend on playwright for browser
 * automation which is not available in CF Workers. This stub prevents build
 * errors — the integration will throw at runtime if Playwright features are used.
 */
export default {}
export const chromium = {}
export const firefox = {}
export const webkit = {}
