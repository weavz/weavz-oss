import type { EgressPolicy } from '../policy'

/**
 * EgressPolicyAdapter — *enforces* an {@link EgressPolicy}. Two impls:
 *   - `cf_allowed_hosts` : Cloudflare Container `enableInternet:false` + `allowedHosts` outbound
 *     handler. Deny-by-default and cannot be bypassed from inside the container.
 *   - `forward_proxy`    : self-host Chromium `--proxy-server` allow-by-host/SNI + iptables
 *     default-deny.
 *
 * The decision logic lives in `policy.ts` (`isHostAllowed`); the adapter only applies it to its
 * environment.
 */
export interface EgressPolicyAdapter {
  readonly kind: 'cf_allowed_hosts' | 'forward_proxy'
  apply(policy: EgressPolicy): Promise<void>
}
