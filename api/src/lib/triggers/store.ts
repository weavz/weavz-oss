import { storeEntries } from '@weavz/core/db'
import { eq, and, inArray } from 'drizzle-orm'
import type { TriggerStore } from '../types/trigger'
import type { Database } from '@weavz/core/db'

export function createStore(db: Database, orgId: string, contextId: string): TriggerStore {
  return {
    async get<T>(key: string): Promise<T | null> {
      const [entry] = await db
        .select()
        .from(storeEntries)
        .where(
          and(
            eq(storeEntries.orgId, orgId),
            eq(storeEntries.contextId, contextId),
            eq(storeEntries.key, key)
          )
        )
        .limit(1)

      if (!entry || entry.value === null) return null
      return entry.value as T
    },

    async put<T>(key: string, value: T): Promise<void> {
      await db
        .insert(storeEntries)
        .values({
          orgId,
          contextId,
          key,
          value: value as unknown as object,
        })
        .onConflictDoUpdate({
          target: [storeEntries.orgId, storeEntries.contextId, storeEntries.key],
          set: { value: value as unknown as object, updatedAt: new Date() },
        })
    },

    async delete(key: string): Promise<void> {
      await db
        .delete(storeEntries)
        .where(
          and(
            eq(storeEntries.orgId, orgId),
            eq(storeEntries.contextId, contextId),
            eq(storeEntries.key, key)
          )
        )
    },
  }
}

// ============================================================================
// SHARD STORE HELPERS — bulk read/write for shard-based trigger execution
// ============================================================================

/**
 * Bulk-read all store entries for a trigger context.
 * Returns a flat key→value map that gets serialized into the shard request,
 * so the shard can provide an in-memory store without DB access.
 */
export async function preloadStoreEntries(
  db: Database,
  orgId: string,
  contextId: string,
): Promise<Record<string, unknown>> {
  const rows = await db
    .select({ key: storeEntries.key, value: storeEntries.value })
    .from(storeEntries)
    .where(
      and(
        eq(storeEntries.orgId, orgId),
        eq(storeEntries.contextId, contextId),
      )
    )

  const result: Record<string, unknown> = {}
  for (const row of rows) {
    result[row.key] = row.value
  }
  return result
}

/**
 * Apply store mutations (puts + deletes) returned from a shard trigger response.
 * Called after the shard completes to persist its store changes back to the DB.
 */
export async function applyStoreMutations(
  db: Database,
  orgId: string,
  contextId: string,
  mutations: { puts: { key: string; value: unknown }[]; deletes: string[] },
): Promise<void> {
  // Apply puts (upsert each entry)
  for (const { key, value } of mutations.puts) {
    await db
      .insert(storeEntries)
      .values({
        orgId,
        contextId,
        key,
        value: value as object,
      })
      .onConflictDoUpdate({
        target: [storeEntries.orgId, storeEntries.contextId, storeEntries.key],
        set: { value: value as object, updatedAt: new Date() },
      })
  }

  // Apply deletes (batch delete by keys)
  if (mutations.deletes.length > 0) {
    await db
      .delete(storeEntries)
      .where(
        and(
          eq(storeEntries.orgId, orgId),
          eq(storeEntries.contextId, contextId),
          inArray(storeEntries.key, mutations.deletes),
        )
      )
  }
}
