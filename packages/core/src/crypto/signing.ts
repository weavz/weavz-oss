function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
}

export async function signWebhookBody(secret: string, timestampSeconds: number, body: string): Promise<string> {
  const key = await importHmacKey(secret)
  const payload = `${timestampSeconds}.${body}`
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

export async function buildWebhookSignatureHeader(
  secret: string,
  timestampSeconds: number,
  body: string,
): Promise<string> {
  const signature = await signWebhookBody(secret, timestampSeconds, body)
  return `t=${timestampSeconds},v1=${signature}`
}
