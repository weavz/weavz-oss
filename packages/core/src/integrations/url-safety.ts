export type SafePublicUrlOptions = {
  label?: string
  allowedHosts?: string[]
  allowedHostSuffixes?: string[]
}

export type SafePublicFetchOptions = RequestInit & SafePublicUrlOptions & {
  maxRedirects?: number
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'instance-data',
  'ip6-localhost',
  'ip6-loopback',
])

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function ipv4Parts(hostname: string): number[] | null {
  const parts = hostname.split('.')
  if (parts.length !== 4) return null
  const numbers = parts.map(part => {
    if (!/^\d+$/.test(part)) return Number.NaN
    return Number(part)
  })
  return numbers.every(part => Number.isInteger(part) && part >= 0 && part <= 255) ? numbers : null
}

function isBlockedIpv4(hostname: string): boolean {
  const parts = ipv4Parts(hostname)
  if (!parts) return false
  const [a, b] = parts
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 168))
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || a >= 224
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname)
  return BLOCKED_HOSTNAMES.has(normalized)
    || normalized.endsWith('.localhost')
    || normalized.endsWith('.local')
    || normalized.includes(':')
    || isBlockedIpv4(normalized)
}

function isAllowedHost(hostname: string, options: SafePublicUrlOptions): boolean {
  const normalized = normalizeHostname(hostname)
  const allowedHosts = options.allowedHosts?.map(normalizeHostname) ?? []
  const allowedHostSuffixes = options.allowedHostSuffixes?.map(normalizeHostname) ?? []
  if (!allowedHosts.length && !allowedHostSuffixes.length) return true
  return allowedHosts.includes(normalized)
    || allowedHostSuffixes.some(suffix => normalized === suffix || normalized.endsWith(`.${suffix}`))
}

export function assertSafePublicHttpsUrl(value: unknown, options: SafePublicUrlOptions = {}): URL {
  const label = options.label ?? 'URL'
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(`${label} must be a valid absolute URL.`)
  }
  if (url.protocol !== 'https:') throw new Error(`${label} must be HTTPS.`)
  if (url.username || url.password) throw new Error(`${label} must not include credentials.`)
  if (isBlockedHostname(url.hostname)) {
    throw new Error(`${label} must use a public hostname, not localhost, a private IP, or a metadata address.`)
  }
  if (!isAllowedHost(url.hostname, options)) {
    throw new Error(`${label} must use an allowed host.`)
  }
  return url
}

export async function fetchSafePublicUrl(value: unknown, options: SafePublicFetchOptions = {}): Promise<Response> {
  const {
    label = 'URL',
    allowedHosts,
    allowedHostSuffixes,
    maxRedirects = 3,
    ...init
  } = options
  let url = assertSafePublicHttpsUrl(value, { label, allowedHosts, allowedHostSuffixes })
  for (let redirects = 0; ; redirects += 1) {
    const response = await fetch(url.toString(), { ...init, redirect: 'manual' })
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = response.headers.get('location')
    if (!location) throw new Error(`${label} redirect did not include a Location header.`)
    if (redirects >= maxRedirects) throw new Error(`${label} redirected too many times.`)
    url = assertSafePublicHttpsUrl(new URL(location, url).toString(), {
      label: `${label} redirect`,
      allowedHosts,
      allowedHostSuffixes,
    })
  }
}

export function normalizePublicHttpsServiceUrl(value: unknown, label: string, fallback?: string): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback
  const url = assertSafePublicHttpsUrl(raw, { label })
  if (url.search || url.hash) {
    throw new Error(`${label} must not include query parameters or fragments.`)
  }
  return url.toString().replace(/\/+$/, '')
}

export function normalizePublicHttpsServiceOrigin(value: unknown, label: string, fallback?: string): string {
  const normalized = normalizePublicHttpsServiceUrl(value, label, fallback)
  const url = new URL(normalized)
  if (url.pathname.replace(/\/+$/, '')) {
    throw new Error(`${label} must include only the host, with no path.`)
  }
  return url.origin
}
