import { describe, expect, it, vi } from 'vitest'
import { seedPlatformOAuthApps } from '../../../packages/core/src/connections/platform-oauth-seed'
import { decryptObject, encryptObject, encryptString } from '../../../packages/core/src/crypto/encryption'
import type { Database } from '../../../packages/core/src/db/client'

const key = '11'.repeat(32)
const apps = { google: { clientId: 'configured-id', clientSecret: 'configured-secret' } }
function mockDb(rows: unknown[] = []) {
  const read = vi.fn(async () => rows)
  const update = vi.fn(async () => undefined)
  const insert = vi.fn(async (_data: unknown) => undefined)
  const set = vi.fn((_data: unknown) => ({ where: update }))
  const db = {
    select: vi.fn(() => ({ from: () => ({ where: read }) })),
    update: vi.fn(() => ({ set })),
    insert: vi.fn(() => ({ values: insert })),
  }
  return { db: db as unknown as Database, read, update, insert, set }
}

describe('platform OAuth initialization', () => {
  it('does no database work for an empty configuration', async () => {
    const { db, read } = mockDb()
    await seedPlatformOAuthApps(db, key, {})
    expect(read).not.toHaveBeenCalled()
  })

  it('reads multiple configured apps once and does not rewrite unchanged secrets', async () => {
    const secret = await encryptObject('configured-secret', key)
    const { db, read, update, insert } = mockDb([
      { id: 'google-row', integrationName: 'google', clientId: 'configured-id', clientSecret: secret },
      { id: 'github-row', integrationName: 'github', clientId: 'configured-id', clientSecret: secret },
    ])
    await seedPlatformOAuthApps(db, key, { ...apps, github: apps.google })
    expect(read).toHaveBeenCalledOnce()
    expect(update).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
  })

  it.each(['rotated-secret', 'rotated-client', 'legacy', 'invalid'])('updates %s credentials in encryptObject format', async scenario => {
    const secret = scenario === 'legacy'
      ? await encryptString('configured-secret', key)
      : scenario === 'invalid' ? { iv: 'invalid', data: 'invalid' }
        : await encryptObject(scenario === 'rotated-secret' ? 'old-secret' : 'configured-secret', key)
    const { db, update, set } = mockDb([
      { id: 'row', integrationName: 'google', clientId: scenario === 'rotated-client' ? 'old-id' : 'configured-id', clientSecret: secret },
    ])
    await seedPlatformOAuthApps(db, key, apps)
    expect(update).toHaveBeenCalledOnce()
    const written = set.mock.calls[0]?.[0] as any
    expect(written.clientId).toBe('configured-id')
    expect(await decryptObject(written.clientSecret, key)).toBe('configured-secret')
  })

  it('inserts missing platform apps and propagates failures so initialization can retry', async () => {
    const { db, insert, read } = mockDb()
    await seedPlatformOAuthApps(db, key, apps)
    expect(insert).toHaveBeenCalledOnce()
    const written = insert.mock.calls[0]?.[0] as any
    expect(written.orgId).toBeNull()
    expect(await decryptObject(written.clientSecret, key)).toBe('configured-secret')
    insert.mockRejectedValueOnce(new Error('concurrent insert conflict'))
    await expect(seedPlatformOAuthApps(db, key, apps)).rejects.toThrow('concurrent insert conflict')
    read.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(seedPlatformOAuthApps(db, key, apps)).rejects.toThrow('database unavailable')
  })
})
