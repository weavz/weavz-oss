// Cross-runtime encryption (Node.js + CF Workers)
// Uses Web Crypto API (available in both runtimes)

const ALGORITHM = 'AES-GCM'
const IV_LENGTH = 12 // GCM standard nonce length

export interface EncryptedObject {
  iv: string
  data: string
}

function parseKey(key: string): Uint8Array {
  let bytes: Uint8Array
  if (key.length === 32) {
    bytes = new TextEncoder().encode(key)
  } else if (key.length === 64 && /^[0-9a-fA-F]+$/.test(key)) {
    bytes = hexToBytes(key)
  } else {
    bytes = base64ToBytes(key)
  }
  if (bytes.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be exactly 32 bytes (256 bits)')
  }
  return bytes
}

async function importKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

export async function encryptString(plaintext: string, encryptionKey: string): Promise<EncryptedObject> {
  const keyBytes = parseKey(encryptionKey)
  const key = await importKey(keyBytes)
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const encoded = new TextEncoder().encode(plaintext)
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, encoded)
  return { iv: bytesToHex(iv), data: bytesToHex(new Uint8Array(encrypted)) }
}

export async function decryptString(encrypted: EncryptedObject, encryptionKey: string): Promise<string> {
  const keyBytes = parseKey(encryptionKey)
  const key = await importKey(keyBytes)
  const iv = hexToBytes(encrypted.iv)
  const data = hexToBytes(encrypted.data)
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, data)
  return new TextDecoder().decode(decrypted)
}

export async function encryptObject<T>(obj: T, encryptionKey: string): Promise<EncryptedObject> {
  return encryptString(JSON.stringify(obj), encryptionKey)
}

export async function decryptObject<T>(encrypted: EncryptedObject, encryptionKey: string): Promise<T> {
  return JSON.parse(await decryptString(encrypted, encryptionKey)) as T
}

export function isEncryptedObject(obj: unknown): obj is EncryptedObject {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'iv' in obj &&
    'data' in obj &&
    typeof (obj as EncryptedObject).iv === 'string' &&
    typeof (obj as EncryptedObject).data === 'string'
  )
}

export function generateEncryptionKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return bytesToBase64(bytes)
}

export async function hashString(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', encoded)
  return bytesToHex(new Uint8Array(hash))
}

export async function hashObject(obj: unknown): Promise<string> {
  return hashString(JSON.stringify(obj))
}

export function generateSecureToken(length: number = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return bytesToBase64Url(bytes)
}

// ── Hex / Base64 helpers (no Buffer dependency) ─────────────────────────

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16)
  }
  return bytes
}

function base64ToBytes(b64: string): Uint8Array {
  // Handle both standard and URL-safe base64
  const standard = b64.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(standard)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
