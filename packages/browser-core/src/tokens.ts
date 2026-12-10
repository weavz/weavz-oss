/**
 * Token prefixes for the browser sandbox, following the repo convention (`cst_`, `eut_`, `wvz_`).
 * The actual minting/hashing uses `@weavz/core` crypto (`generateSecureToken` + `hashString`);
 * these constants keep the prefixes in one shared place so the worker, runtime, and API agree.
 */

/** Viewer token — grants view and, under `user` authority, input on the screencast stream. */
export const VIEWER_TOKEN_PREFIX = 'bvt_'

/** Live-view token — grants watch-only access to the screencast stream. */
export const LIVE_VIEW_TOKEN_PREFIX = 'blv_'

/** CDP/agent token — grants the agent a remote CDP WebSocket (honored only in `agent` state). */
export const CDP_TOKEN_PREFIX = 'bct_'

/** Local runner token — lets a user's local browser companion attach outbound to a session. */
export const LOCAL_RUNNER_TOKEN_PREFIX = 'blt_'

export type BrowserTokenKind = 'viewer' | 'live_view' | 'cdp' | 'local_runner'

export function tokenKind(token: string): BrowserTokenKind | null {
  if (token.startsWith(VIEWER_TOKEN_PREFIX)) return 'viewer'
  if (token.startsWith(LIVE_VIEW_TOKEN_PREFIX)) return 'live_view'
  if (token.startsWith(CDP_TOKEN_PREFIX)) return 'cdp'
  if (token.startsWith(LOCAL_RUNNER_TOKEN_PREFIX)) return 'local_runner'
  return null
}
