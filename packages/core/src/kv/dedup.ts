import type { CacheProvider } from '../providers/types'

const DEDUPE_PREFIX = 'dedupe:'

export async function tryClaimEvent(
  cache: CacheProvider,
  sourceId: string,
  dedupeKey: string,
  ttlSeconds: number = 900
): Promise<boolean> {
  const key = `${DEDUPE_PREFIX}${sourceId}:${dedupeKey}`
  return cache.setNx(key, '1', ttlSeconds)
}

export async function unclaimEvent(
  cache: CacheProvider,
  sourceId: string,
  dedupeKey: string
): Promise<void> {
  const key = `${DEDUPE_PREFIX}${sourceId}:${dedupeKey}`
  await cache.delete(key)
}

export async function tryClaimRawEvent(
  cache: CacheProvider,
  eventKey: string,
  ttlSeconds: number = 900
): Promise<boolean> {
  const key = `${DEDUPE_PREFIX}raw:${eventKey}`
  return cache.setNx(key, '1', ttlSeconds)
}

/**
 * Execute a function with an exclusive lock.
 * CRITICAL: No setTimeout retry - fails immediately if lock is not acquired.
 * This is CF Workers compatible. Callers should handle retry via queue if needed.
 *
 * @param cache Cache provider
 * @param key Lock key
 * @param ttlSeconds Lock TTL in seconds
 * @param fn Function to execute with lock held
 * @returns Result of fn()
 * @throws Error if lock cannot be acquired
 */
export async function withLock<T>(
  cache: CacheProvider,
  key: string,
  ttlSeconds: number,
  fn: () => Promise<T>
): Promise<T> {
  const lockKey = `lock:${key}`
  const acquired = await cache.setNx(lockKey, '1', ttlSeconds)
  if (!acquired) {
    // CRITICAL FIX: Don't use setTimeout - fails immediately
    // Caller should handle retry via queue if needed
    throw new Error(`Failed to acquire lock: ${key}`)
  }
  try {
    return await fn()
  } finally {
    await cache.delete(lockKey)
  }
}
