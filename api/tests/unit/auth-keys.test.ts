import { describe, it, expect } from 'vitest'
import { generateApiKey, hashApiKeyForStorage } from '@weavz/core/auth'

describe('API Key Generation & Hashing', () => {
  describe('generateApiKey', () => {
    it('should generate key with wvz_ prefix', () => {
      const { plainKey, prefix } = generateApiKey()
      expect(plainKey).toMatch(/^wvz_[a-f0-9]{64}$/)
      expect(prefix).toBe(plainKey.slice(0, 12))
    })

    it('should generate unique keys', () => {
      const keys = new Set<string>()
      for (let i = 0; i < 50; i++) {
        keys.add(generateApiKey().plainKey)
      }
      expect(keys.size).toBe(50)
    })

    it('prefix should be 12 characters', () => {
      const { prefix } = generateApiKey()
      expect(prefix.length).toBe(12)
      expect(prefix.startsWith('wvz_')).toBe(true)
    })
  })

  describe('hashApiKeyForStorage', () => {
    it('should produce consistent hash for same key', async () => {
      const key = 'wvz_abcdef1234567890abcdef1234567890abcdef1234567890abcdef12345678'
      const hash1 = await hashApiKeyForStorage(key)
      const hash2 = await hashApiKeyForStorage(key)
      expect(hash1).toBe(hash2)
    })

    it('should produce different hash for different keys', async () => {
      const { plainKey: key1 } = generateApiKey()
      const { plainKey: key2 } = generateApiKey()
      const hash1 = await hashApiKeyForStorage(key1)
      const hash2 = await hashApiKeyForStorage(key2)
      expect(hash1).not.toBe(hash2)
    })

    it('should produce 64-char hex SHA-256 hash', async () => {
      const { plainKey } = generateApiKey()
      const hash = await hashApiKeyForStorage(plainKey)
      expect(hash.length).toBe(64)
      expect(hash).toMatch(/^[a-f0-9]{64}$/)
    })
  })
})
