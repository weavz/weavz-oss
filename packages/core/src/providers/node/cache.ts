import type { CacheProvider } from '../types'
import type Redis from 'ioredis'

export function createNodeCacheProvider(redis: Redis): CacheProvider {
  return {
    async get(key: string): Promise<string | null> {
      return redis.get(key)
    },

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
      await redis.set(key, value, 'EX', ttlSeconds)
    },

    async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
      const result = await redis.set(key, value, 'EX', ttlSeconds, 'NX')
      return result === 'OK'
    },

    async delete(key: string): Promise<void> {
      await redis.del(key)
    },

    async incr(key: string): Promise<number> {
      return redis.incr(key)
    },
  }
}
