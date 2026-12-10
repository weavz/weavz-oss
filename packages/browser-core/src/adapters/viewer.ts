import type { Authority, ViewerKind } from '../types'

/**
 * ViewerAdapter — *how a human watches and takes over*. The CF-native default is
 * `ScreencastWsAdapter` (Page.startScreencast frames out + Input.* events back over one
 * WebSocket). `NovncAdapter` (Xvfb+x11vnc+websockify) and `NekoAdapter` (WebRTC) are richer
 * self-host options; neither runs on Cloudflare (no UDP / raw inbound port).
 *
 * Authority gating is the contract: the adapter forwards human input ONLY when authority is
 * `user`. In `agent`/`paused`/`revoked` it streams frames but drops input (view-only).
 */

export interface ViewerConnection {
  /** Send a JSON message to the viewer (e.g. a screencast frame). */
  send(data: string): void
  /** Register a handler for inbound viewer messages (clicks, keys, navigation). */
  onMessage(handler: (data: string) => void): void
  onClose(handler: () => void): void
  close(): void
}

export interface ViewerAdapter {
  readonly kind: ViewerKind
  /** Wire a viewer transport to the live session. */
  attach(viewer: ViewerConnection): Promise<void>
  /** Update who may inject input. Driven by the handoff state machine. */
  setAuthority(authority: Authority): void
}
