function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(part => Number(part))
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false

  const [first, second] = parts
  return first === 10
    || first === 127
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || first === 0
}

function isPrivateIpv6(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!normalized.includes(':')) return false

  if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) return true
  if (normalized.startsWith('::ffff:') && isPrivateIpv4(normalized.slice('::ffff:'.length))) return true

  return false
}

export function isSafeOAuthEndpointUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return false

    const hostname = url.hostname.toLowerCase()
    if (
      hostname === 'localhost'
      || hostname.endsWith('.localhost')
      || hostname.endsWith('.local')
      || hostname === '0.0.0.0'
    ) {
      return false
    }

    return !isPrivateIpv4(hostname) && !isPrivateIpv6(hostname)
  } catch {
    return false
  }
}

export function assertSafeOAuthEndpointUrl(value: string, fieldName: string): void {
  if (!isSafeOAuthEndpointUrl(value)) {
    throw new Error(`OAuth2 ${fieldName} must be a public HTTPS URL after auth prop interpolation`)
  }
}
