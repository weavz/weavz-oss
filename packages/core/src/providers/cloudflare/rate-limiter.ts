import type { RateLimitProvider } from '../types'

export const CF_RATE_LIMITS = [60, 600, 2000, 5000, 10000] as const
type RateLimitBinding = { limit(options: { key: string }): Promise<{ success: boolean }> }
export type CfRateLimitBindings = Partial<Record<`RATE_LIMIT_${typeof CF_RATE_LIMITS[number]}`, RateLimitBinding>>

export function createCfRateLimitProvider(bindings: CfRateLimitBindings): RateLimitProvider {
  return {
    async check(key, limit) {
      const binding = bindings[`RATE_LIMIT_${limit}` as keyof CfRateLimitBindings]
      if (!binding) throw new Error(`Missing rate limiter binding for ${limit} requests per minute`)
      const { success } = await binding.limit({ key })
      // The binding exposes success only. Do not invent a remaining count or
      // claim its rolling window resets at the next wall-clock minute.
      return {
        allowed: success,
        ...(success ? {} : { remaining: 0 }),
        resetAt: Math.floor(Date.now() / 1000) + 60,
      }
    },
  }
}
