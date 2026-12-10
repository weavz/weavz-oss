/**
 * Policy evaluation — host-agnostic decision functions. The *enforcement* lives in the adapters
 * (Cloudflare `allowedHosts` outbound handler, or a self-host forward proxy + iptables); these
 * functions are the shared source of truth those adapters and tests agree on.
 */

export type EgressMode = 'allowlist' | 'denylist' | 'open'

export interface EgressPolicy {
  mode: EgressMode
  /** Hosts permitted under `allowlist`. Supports exact (`api.stripe.com`) and wildcard (`*.stripe.com`). */
  allowedHosts?: string[]
  /** Hosts blocked unconditionally (takes precedence over the allow list, in every mode). */
  deniedHosts?: string[]
}

/** Deny-by-default: only the listed hosts are reachable. This is the secure default. */
export function denyByDefault(allowedHosts: string[]): EgressPolicy {
  return { mode: 'allowlist', allowedHosts }
}

function hostMatches(host: string, pattern: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  const p = pattern.toLowerCase().replace(/\.$/, '')
  if (p.startsWith('*.')) {
    const suffix = p.slice(1) // ".stripe.com"
    return h.endsWith(suffix) && h.length > suffix.length
  }
  return h === p
}

function anyMatch(host: string, patterns: string[] | undefined): boolean {
  return !!patterns && patterns.some((p) => hostMatches(host, p))
}

/**
 * Decide whether the browser is allowed to reach `host`. Denied hosts always win; otherwise the
 * decision follows the mode. `host` should be a bare hostname (no scheme/port).
 */
export function isHostAllowed(host: string, policy: EgressPolicy): boolean {
  if (anyMatch(host, policy.deniedHosts)) return false
  switch (policy.mode) {
    case 'open':
      return true
    case 'denylist':
      return true // not in deniedHosts (checked above)
    case 'allowlist':
      return anyMatch(host, policy.allowedHosts)
  }
}

/**
 * CDP command policy — the relay choke point. When driving a *user-owned* browser (the future
 * BYOB / local-Chrome backend), we want "drive but don't exfiltrate": deny CDP methods that read
 * the user's credentials/cookies out of their own session. The DO relay calls this on every frame.
 */
export const CDP_EXFIL_METHODS: readonly string[] = [
  'Network.getAllCookies',
  'Network.getCookies',
  'Storage.getCookies',
  'Network.setCookie',
  'Network.setCookies',
  'Storage.setCookies',
]

export interface CdpCommandPolicy {
  /** When true, deny the methods in {@link CDP_EXFIL_METHODS} (and `extraDenied`). */
  blockCredentialExfiltration?: boolean
  extraDenied?: string[]
}

export function isCdpCommandAllowed(method: string, policy: CdpCommandPolicy = {}): boolean {
  if (policy.blockCredentialExfiltration && CDP_EXFIL_METHODS.includes(method)) return false
  if (policy.extraDenied && policy.extraDenied.includes(method)) return false
  return true
}
