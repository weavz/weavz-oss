import { endUsers, type Database } from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import type { Runtime } from '@weavz/core/providers'
import { and, eq, sql } from 'drizzle-orm'

type EndUser = typeof endUsers.$inferSelect
type Quota = Awaited<ReturnType<typeof checkResourceQuota>>

// All customer external-identity creation paths share this per-org lock. The
// quota read must use the same transaction so the next admission sees commits
// made by the previous lock holder, including across different workspaces.
export async function withEndUserAdmission<T>(
  db: Database,
  orgId: string,
  admit: (tx: Database) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`end-user-admission:${orgId}`}, 0))`)
    return admit(tx as Database)
  }, { isolationLevel: 'read committed' })
}

export async function ensureExternalEndUser(
  runtime: Runtime,
  identity: { orgId: string; workspaceId: string; externalId: string },
): Promise<{ endUser: EndUser } | { quota: Quota }> {
  const { db, cache, config } = runtime
  const find = async (source: Database) => {
    const [existing] = await source.select().from(endUsers).where(and(
      eq(endUsers.orgId, identity.orgId),
      eq(endUsers.workspaceId, identity.workspaceId),
      eq(endUsers.externalId, identity.externalId),
    )).limit(1)
    return existing
  }

  const existing = await find(db)
  if (existing) return { endUser: existing }

  return withEndUserAdmission(db, identity.orgId, async (tx) => {
    const existing = await find(tx)
    if (existing) return { endUser: existing }

    const quota = await checkResourceQuota(tx, cache, identity.orgId, 'endUsers', undefined, { billingEnabled: isBillingEnforced(config) })
    if (!quota.allowed) {
      // Preserve reuse if another identity writer populated this user while the
      // quota was read, even if that writer does not use the admission helper.
      const raced = await find(tx)
      return raced ? { endUser: raced } : { quota }
    }

    const [created] = await tx.insert(endUsers).values(identity)
      .onConflictDoNothing({ target: [endUsers.orgId, endUsers.workspaceId, endUsers.externalId] })
      .returning()
    if (created) return { endUser: created }

    const raced = await find(tx)
    if (!raced) throw new Error('End user creation failed: could not insert or fetch existing record')
    return { endUser: raced }
  })
}
