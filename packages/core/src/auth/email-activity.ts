import { sql } from 'drizzle-orm'
import type { Runtime } from '../providers/types'

/** Conservative suppression: API/MCP team activity counts for every opted-in
 * member. No browsing/action content is stored. Work stays off the response path. */
export function recordEmailActivity(runtime: Runtime, identity: { userId: string } | { orgId: string }, now = new Date()): void {
  if (!runtime.config.reminderEmailsEnabledAt) return
  const key = 'userId' in identity ? `email-activity:user:${identity.userId}` : `email-activity:org:${identity.orgId}`
  const work = (async () => {
    if (!await runtime.cache.setNx(key, '1', 300)) return
    try {
      const recipient = 'userId' in identity ? sql`p.user_id = ${identity.userId}`
        : sql`exists (select 1 from members m where m.user_id = p.user_id and m.organization_id = ${identity.orgId})`
      await runtime.db.execute(sql`
        update email_preferences p set last_active_at = greatest(p.last_active_at, ${now.toISOString()}::timestamp)
        where p.setup_reminders = true and ${recipient}
          and p.last_active_at < ${new Date(now.getTime() - 300_000).toISOString()}
      `)
    } catch {
      await runtime.cache.delete(key).catch(() => {})
      throw new Error('activity_update_failed')
    }
  })().catch(() => { console.warn('[Email activity] update unavailable') })
  if (runtime.executionCtx) runtime.executionCtx.waitUntil(work)
  else void work
}
