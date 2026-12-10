import type { CacheProvider } from '../types'

export function createCfCacheProvider(kv: KVNamespace): CacheProvider {
  return {
    async get(key: string): Promise<string | null> {
      return kv.get(key, 'text')
    },

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
      // CF KV requires minimum TTL of 60 seconds
      await kv.put(key, value, { expirationTtl: Math.max(ttlSeconds, 60) })
    },

    async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
      // KV lacks atomic SET NX — use get+put with small race window.
      // Worst case: two concurrent refreshes (safe because idempotent).
      const existing = await kv.get(key)
      if (existing !== null) return false
      // CF KV requires minimum TTL of 60 seconds
      await kv.put(key, value, { expirationTtl: Math.max(ttlSeconds, 60) })
      return true
    },

    async delete(key: string): Promise<void> {
      await kv.delete(key)
    },

    async incr(key: string): Promise<number> {
      // KV lacks atomic INCR — use get+put with small race window.
      // This is best-effort for rate limiting in CF Workers.
      const current = await kv.get(key, 'text')
      const newValue = current ? parseInt(current, 10) + 1 : 1
      // Note: We don't set TTL here - caller should set it after first incr
      await kv.put(key, String(newValue))
      return newValue
    },
  }
}
