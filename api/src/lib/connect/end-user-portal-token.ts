import { generateSecureToken, hashString } from '@weavz/core/crypto'

export const END_USER_TOKEN_PREFIX = 'eut_'
const STABLE_END_USER_TOKEN_PREFIX = 'eut_link_v1_'

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let mismatch = 0
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}

async function signEndUserPortalPayload(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

export async function hashEndUserPortalToken(token: string): Promise<string> {
  return hashString(token)
}

export async function generateEndUserPortalToken(): Promise<{ plainToken: string; tokenHash: string }> {
  const plainToken = `${END_USER_TOKEN_PREFIX}${generateSecureToken(32)}`
  return { plainToken, tokenHash: await hashEndUserPortalToken(plainToken) }
}

export async function generateStableEndUserPortalToken(
  secret: string,
  endUserId: string,
  expiresAt: Date,
): Promise<string> {
  const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000)
  const payload = `${endUserId}.${expiresAtSeconds}`
  const signature = await signEndUserPortalPayload(secret, payload)
  return `${STABLE_END_USER_TOKEN_PREFIX}${payload}.${signature}`
}

export async function verifyStableEndUserPortalToken(
  secret: string,
  token: string,
  now: Date = new Date(),
): Promise<{ endUserId: string; expiresAt: Date } | null> {
  if (!token.startsWith(STABLE_END_USER_TOKEN_PREFIX)) return null
  const body = token.slice(STABLE_END_USER_TOKEN_PREFIX.length)
  const [endUserId, tokenExpiresAt, signature, ...extra] = body.split('.')
  if (extra.length > 0 || !endUserId || !tokenExpiresAt || !signature) return null
  const expiresAtSeconds = Number(tokenExpiresAt)
  if (!Number.isInteger(expiresAtSeconds) || expiresAtSeconds * 1000 <= now.getTime()) return null

  const payload = `${endUserId}.${tokenExpiresAt}`
  const expected = await signEndUserPortalPayload(secret, payload)
  if (!safeEqual(expected, signature)) return null

  return { endUserId, expiresAt: new Date(expiresAtSeconds * 1000) }
}
