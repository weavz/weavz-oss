import type { SchedulerProvider } from '../types'

/**
 * No-op scheduler for CF Workers.
 * CF handles scheduling via cron triggers + DB-based polling state.
 */
export function createCfSchedulerProvider(): SchedulerProvider {
  return {
    async upsertRepeatingJob(): Promise<void> {
      // No-op: CF uses cron triggers configured in wrangler.jsonc
    },
    async removeRepeatingJob(): Promise<void> {
      // No-op
    },
  }
}
