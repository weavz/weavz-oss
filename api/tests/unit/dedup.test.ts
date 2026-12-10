import { describe, it, expect, beforeEach } from 'vitest'
import type { CacheProvider } from '@weavz/core/providers'
import { tryClaimEvent, tryClaimRawEvent } from '@weavz/core/kv'
import { createMockCache } from '../helpers'

describe('Deduplication', () => {
  let cache: CacheProvider

  beforeEach(() => {
    cache = createMockCache()
  })

  describe('tryClaimEvent (webhook processor layer)', () => {
    it('should return true for first claim (new event)', async () => {
      const result = await tryClaimEvent(cache, 'ctx-1', 'event_id:abc123')
      expect(result).toBe(true)
    })

    it('should return false for second claim (duplicate)', async () => {
      await tryClaimEvent(cache, 'ctx-1', 'event_id:xyz789')
      const result = await tryClaimEvent(cache, 'ctx-1', 'event_id:xyz789')
      expect(result).toBe(false)
    })

    it('should be scoped per contextId (same event, different contexts)', async () => {
      const result1 = await tryClaimEvent(cache, 'ctx-A', 'event_id:shared')
      const result2 = await tryClaimEvent(cache, 'ctx-B', 'event_id:shared')
      expect(result1).toBe(true)
      expect(result2).toBe(true)
    })

    it('should expire after TTL', async () => {
      await tryClaimEvent(cache, 'ctx-1', 'event_id:ttl-test', 1)
      const dup = await tryClaimEvent(cache, 'ctx-1', 'event_id:ttl-test', 1)
      expect(dup).toBe(false)

      await new Promise((r) => setTimeout(r, 1100))

      const fresh = await tryClaimEvent(cache, 'ctx-1', 'event_id:ttl-test', 1)
      expect(fresh).toBe(true)
    })

    it('should handle concurrent claims atomically', async () => {
      const promises = Array.from({ length: 10 }, () =>
        tryClaimEvent(cache, 'ctx-race', 'event_id:race-test')
      )
      const results = await Promise.all(promises)

      const successes = results.filter((r) => r === true)
      expect(successes.length).toBe(1)
    })
  })

  describe('tryClaimRawEvent (HTTP endpoint layer)', () => {
    it('should return true for first claim', async () => {
      const result = await tryClaimRawEvent(cache, 'slack:event_id:Ev12345')
      expect(result).toBe(true)
    })

    it('should return false for duplicate', async () => {
      await tryClaimRawEvent(cache, 'slack:event_id:Ev99999')
      const retry = await tryClaimRawEvent(cache, 'slack:event_id:Ev99999')
      expect(retry).toBe(false)
    })

    it('should use separate namespace from tryClaimEvent', async () => {
      const raw = await tryClaimRawEvent(cache, 'ctx-1:event_id:same-key')
      const event = await tryClaimEvent(cache, 'ctx-1', 'event_id:same-key')
      expect(raw).toBe(true)
      expect(event).toBe(true)
    })
  })
})
