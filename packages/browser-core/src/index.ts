/**
 * @weavz/browser-core — host-agnostic core for the Weavz Browser Sandbox.
 *
 * Runs identically in the Cloudflare Worker/Durable Object and in Node (the in-container runtime
 * and the self-host host). Contains: the handoff state machine + guards, policy evaluation,
 * the audit event model, Steel-compatible session DTOs, token prefixes, and the four adapter
 * interfaces (RuntimeBackend, ViewerAdapter, EgressPolicyAdapter, ProfileStore). No Node-only or
 * Worker-only imports — keep it that way.
 */

export * from './types'
export * from './handoff'
export * from './audit'
export * from './policy'
export * from './dto'
export * from './tokens'
export * from './adapters/index'
