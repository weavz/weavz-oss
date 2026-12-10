import { eq, and, inArray, isNull } from 'drizzle-orm'
import type { Database } from '../db/client'
import { oauthApps } from '../db/schema'
import { decryptObject, encryptObject, isEncryptedObject } from '../crypto/encryption'

/**
 * Seeds platform-wide OAuth apps (orgId=NULL) from environment config.
 * These are fallback OAuth credentials available to all organizations.
 * Org-level apps take priority over platform apps in getOAuthApp().
 */
export async function seedPlatformOAuthApps(
  db: Database,
  encryptionKey: string,
  apps: Record<string, { clientId: string; clientSecret: string }>,
): Promise<void> {
  const integrationNames = Object.keys(apps)
  if (integrationNames.length === 0) return

  // Every Worker isolate initializes independently. Read the configured platform
  // rows once, and avoid rewriting unchanged secrets on every cold start.
  const existingApps = await db.select({
    id: oauthApps.id,
    integrationName: oauthApps.integrationName,
    clientId: oauthApps.clientId,
    clientSecret: oauthApps.clientSecret,
  }).from(oauthApps).where(and(
    isNull(oauthApps.orgId),
    inArray(oauthApps.integrationName, integrationNames),
  ))

  for (const [integrationName, { clientId, clientSecret }] of Object.entries(apps)) {
    const existing = existingApps.find(app => app.integrationName === integrationName)
    if (existing?.clientId === clientId && isEncryptedObject(existing.clientSecret)) {
      try {
        if (await decryptObject<unknown>(existing.clientSecret, encryptionKey) === clientSecret) continue
      } catch {
        // Repair legacy encryptString rows or ciphertext from a replaced key.
      }
    }
    const encryptedSecret = await encryptObject(clientSecret, encryptionKey)

    if (existing) {
      await db
        .update(oauthApps)
        .set({ clientId, clientSecret: encryptedSecret, updatedAt: new Date() })
        .where(eq(oauthApps.id, existing.id))
    } else {
      // Insert new platform app
      await db.insert(oauthApps).values({
        integrationName,
        clientId,
        clientSecret: encryptedSecret,
        orgId: null,
      })
    }
  }
}
