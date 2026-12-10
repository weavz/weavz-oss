import type { BackendKind } from '../types'

/**
 * RuntimeBackend — *where the browser runs*. The DO/host talks to a backend through this
 * interface only, so the same lifecycle/handoff/audit code drives any backend.
 *
 *   - `container`        : Cloudflare Container (or local Docker / K8s pod).
 *   - `chrome_extension` : user's signed-in Chrome profile through the Weavz extension.
 *   - `local_chrome`     : managed-profile CLI fallback through the local browser companion.
 */

export interface BackendStartOptions {
  sessionId: string
  /** Hosts the browser may reach (deny-by-default). Enforced by the EgressPolicyAdapter. */
  allowedHosts?: string[]
  /** Start headless (`--headless=new`) vs headed (under Xvfb). */
  headless?: boolean
  /** Optional profile snapshot to restore before launch. */
  restoreProfile?: ProfileSnapshotRef
}

export interface CdpEndpoint {
  /** The CDP WebSocket the relay connects the agent to. */
  wsUrl: string
  backend: BackendKind
}

export interface BackendHealth {
  ready: boolean
  detail?: string
}

export interface ProfileSnapshotRef {
  key: string
  bytes?: number
  takenAt: string
}

export interface RuntimeBackend {
  readonly kind: BackendKind
  start(opts: BackendStartOptions): Promise<void>
  stop(): Promise<void>
  /** The CDP endpoint to relay agent traffic to (container socket today, tunnel for BYOB). */
  getCdpEndpoint(): Promise<CdpEndpoint>
  health(): Promise<BackendHealth>
  /**
   * Snapshot/restore the profile. Optional: backends that own their own persistence (e.g. the
   * user's local Chrome, or a self-host persistent volume) may leave these unimplemented.
   */
  snapshotProfile?(): Promise<ProfileSnapshotRef>
  restoreProfile?(ref: ProfileSnapshotRef): Promise<void>
}
