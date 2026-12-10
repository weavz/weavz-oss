import type { ProfileSnapshotRef } from './runtime-backend'

/**
 * ProfileStore — *where the browser profile is persisted*. On Cloudflare the disk is ephemeral,
 * so `R2ProfileStore` snapshots the profile (Playwright storageState and/or a tar of the
 * `--user-data-dir`) to R2 at handoff boundaries and on the SIGTERM grace window, and restores
 * it on the next launch. Self-host uses `VolumeProfileStore` (a persistent volume / K8s PVC).
 *
 * Data is modeled as bytes or an async byte stream so the interface stays host-neutral (no DOM
 * `ReadableStream` dependency in core).
 */

export interface ProfileKey {
  orgId: string
  workspaceId: string
  sessionId: string
}

export type ProfileData = Uint8Array | AsyncIterable<Uint8Array>

export interface ProfileStore {
  /** Persist a profile snapshot; returns a reference (e.g. the R2 object key). */
  save(key: ProfileKey, data: ProfileData): Promise<ProfileSnapshotRef>
  /** Load the latest snapshot bytes, or null if none exists. */
  load(key: ProfileKey): Promise<Uint8Array | null>
  /** Lock the profile against further writes (called on `revoke`). */
  lock(key: ProfileKey): Promise<void>
}

/** Canonical R2/object-store key layout for a profile snapshot. */
export function profileObjectKey(key: ProfileKey): string {
  return `browser-profiles/${key.orgId}/${key.workspaceId}/${key.sessionId}/profile.tar`
}

/** Canonical key for the lighter Playwright storageState snapshot. */
export function storageStateObjectKey(key: ProfileKey): string {
  return `browser-profiles/${key.orgId}/${key.workspaceId}/${key.sessionId}/storageState.json`
}
