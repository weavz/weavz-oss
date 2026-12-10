/**
 * Core enums/types for the browser sandbox. Host-agnostic: these run identically in the
 * Cloudflare Worker/Durable Object and in Node (the in-container runtime and self-host host).
 */

/** Who currently controls the live browser session. Owned by the per-session DO / Node host. */
export type HandoffState = 'agent' | 'user' | 'paused' | 'revoked'

/** Who is allowed to inject input/CDP right now (derived from {@link HandoffState}). */
export type Authority = 'agent' | 'user' | 'none'

/** Durable lifecycle status of a session record (Postgres). */
export type SessionStatus = 'pending' | 'active' | 'paused' | 'released' | 'revoked' | 'error'

/** Where the browser actually runs. Local backends attach outbound through the token-gated runner path. */
export type BackendKind = 'container' | 'local_chrome' | 'chrome_extension'

/** Streaming/takeover transport. Only `screencast` runs on Cloudflare. */
export type ViewerKind = 'screencast' | 'novnc' | 'neko'

/** Who an audit event is attributed to. */
export type AuditActor = 'agent' | 'user' | 'system' | 'operator'

export const HANDOFF_STATES: readonly HandoffState[] = ['agent', 'user', 'paused', 'revoked']
