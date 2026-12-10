/**
 * Host-agnostic core for Weavz Local Computer Control.
 *
 * Keep this package Workers-compatible: no Node-only imports, no Buffer, and no platform-specific
 * macOS APIs. Native code belongs in the local companion.
 */

export * from './types'
export * from './handoff'
export * from './tokens'
export * from './audit'
export * from './intent'
export * from './hosted'
