import { describe, it, expect } from 'vitest'
import {
  encryptObject,
  decryptObject,
  generateSecureToken,
  hashObject,
} from '@weavz/core/crypto'

const TEST_KEY = '12345678901234567890123456789012'

describe('Encryption', () => {
  describe('encryptObject / decryptObject', () => {
    it('should encrypt and decrypt a simple object', async () => {
      const original = { secret: 'my-api-key', nested: { value: 123 } }
      const encrypted = await encryptObject(original, TEST_KEY)

      expect(encrypted).toHaveProperty('iv')
      expect(encrypted).toHaveProperty('data')

      const decrypted = await decryptObject(encrypted, TEST_KEY)
      expect(decrypted).toEqual(original)
    })

    it('should encrypt and decrypt a string', async () => {
      const original = 'secret-token-12345'
      const encrypted = await encryptObject(original, TEST_KEY)
      const decrypted = await decryptObject<string>(encrypted, TEST_KEY)
      expect(decrypted).toBe(original)
    })

    it('should produce different ciphertext for same plaintext (random IV)', async () => {
      const original = { key: 'value' }
      const encrypted1 = await encryptObject(original, TEST_KEY)
      const encrypted2 = await encryptObject(original, TEST_KEY)

      expect(encrypted1.iv).not.toBe(encrypted2.iv)
      expect(encrypted1.data).not.toBe(encrypted2.data)

      expect(await decryptObject(encrypted1, TEST_KEY)).toEqual(original)
      expect(await decryptObject(encrypted2, TEST_KEY)).toEqual(original)
    })

    it('should handle OAuth2 token structure', async () => {
      const oauthValue = {
        type: 'OAUTH2',
        access_token: 'ya29.a0ARrdaM...',
        refresh_token: '1//0eXYZ...',
        expires_in: 3599,
        claimed_at: 1707076800,
        token_url: 'https://oauth2.googleapis.com/token',
        client_id: 'client-id.apps.googleusercontent.com',
      }

      const encrypted = await encryptObject(oauthValue, TEST_KEY)
      const decrypted = await decryptObject(encrypted, TEST_KEY)
      expect(decrypted).toEqual(oauthValue)
    })

    it('should handle empty object', async () => {
      const original = {}
      const encrypted = await encryptObject(original, TEST_KEY)
      const decrypted = await decryptObject(encrypted, TEST_KEY)
      expect(decrypted).toEqual(original)
    })

    it('should handle arrays', async () => {
      const original = ['scope1', 'scope2', 'scope3']
      const encrypted = await encryptObject(original, TEST_KEY)
      const decrypted = await decryptObject(encrypted, TEST_KEY)
      expect(decrypted).toEqual(original)
    })

    it('should handle unicode characters', async () => {
      const original = '密码 пароль סיסמה 🔐'
      const encrypted = await encryptObject(original, TEST_KEY)
      const decrypted = await decryptObject<string>(encrypted, TEST_KEY)
      expect(decrypted).toBe(original)
    })
  })

  describe('generateSecureToken', () => {
    it('should generate token of specified length', () => {
      const token16 = generateSecureToken(16)
      const token32 = generateSecureToken(32)
      expect(token16.length).toBeGreaterThanOrEqual(16)
      expect(token32.length).toBeGreaterThanOrEqual(32)
    })

    it('should generate unique tokens', () => {
      const tokens = new Set<string>()
      for (let i = 0; i < 100; i++) {
        tokens.add(generateSecureToken(16))
      }
      expect(tokens.size).toBe(100)
    })

    it('should generate URL-safe tokens', () => {
      const token = generateSecureToken(32)
      expect(token).not.toMatch(/[+/=]/)
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
    })
  })

  describe('hashObject', () => {
    it('should produce consistent hash for same object', async () => {
      const obj = { a: 1, b: 'test' }
      const hash1 = await hashObject(obj)
      const hash2 = await hashObject(obj)
      expect(hash1).toBe(hash2)
    })

    it('should produce different hash for different objects', async () => {
      const hash1 = await hashObject({ a: 1 })
      const hash2 = await hashObject({ a: 2 })
      expect(hash1).not.toBe(hash2)
    })

    it('should produce SHA-256 length hash', async () => {
      const hash = await hashObject({ test: true })
      expect(hash.length).toBe(64)
    })
  })
})
