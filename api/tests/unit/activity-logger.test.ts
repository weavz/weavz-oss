import { describe, it, expect, vi } from 'vitest'
import { deleteExpiredActivityLogs, logActivity } from '@weavz/core/observability'

function createSpyDb(shouldFail = false) {
  const insertedValues: unknown[] = []
  const db = {
    insert: () => ({
      values: (vals: unknown) => {
        insertedValues.push(vals)
        if (shouldFail) return Promise.reject(new Error('DB write failed'))
        return Promise.resolve()
      },
    }),
  } as any
  return { db, insertedValues }
}

describe('Activity Logger', () => {
  it('inserts activity log with all fields', async () => {
    const { db, insertedValues } = createSpyDb()
    await logActivity(db, {
      orgId: 'org-1',
      type: 'action.executed',
      integrationName: 'http',
      actionName: 'send_request',
      status: 'success',
      duration: 250,
      userId: 'user-1',
      metadata: { url: 'https://example.com' },
    })

    expect(insertedValues).toHaveLength(1)
    const logged = insertedValues[0] as Record<string, unknown>
    expect(logged.orgId).toBe('org-1')
    expect(logged.type).toBe('action.executed')
    expect(logged.integrationName).toBe('http')
    expect(logged.actionName).toBe('send_request')
    expect(logged.status).toBe('success')
    expect(logged.duration).toBe(250)
    expect(logged.userId).toBe('user-1')
    expect(logged.metadata).toEqual({ url: 'https://example.com' })
  })

  it('inserts with minimal fields (optional fields undefined)', async () => {
    const { db, insertedValues } = createSpyDb()
    await logActivity(db, {
      orgId: 'org-2',
      type: 'connection.created',
      status: 'success',
    })

    expect(insertedValues).toHaveLength(1)
    const logged = insertedValues[0] as Record<string, unknown>
    expect(logged.orgId).toBe('org-2')
    expect(logged.type).toBe('connection.created')
    expect(logged.integrationName).toBeUndefined()
    expect(logged.actionName).toBeUndefined()
    expect(logged.duration).toBeUndefined()
  })

  it('does NOT throw when database insert fails (fire-and-forget)', async () => {
    const { db } = createSpyDb(true)
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // Should NOT throw
    await expect(
      logActivity(db, {
        orgId: 'org-3',
        type: 'action.executed',
        status: 'error',
      }),
    ).resolves.toBeUndefined()

    expect(consoleSpy).toHaveBeenCalledWith(
      '[ActivityLog] Failed to log activity:',
      expect.any(Error),
    )
    consoleSpy.mockRestore()
  })

  it('logs error status with metadata', async () => {
    const { db, insertedValues } = createSpyDb()
    await logActivity(db, {
      orgId: 'org-4',
      type: 'action.executed',
      integrationName: 'slack',
      actionName: 'send_channel_message',
      status: 'error',
      duration: 50,
      metadata: { error: 'CONNECTION_REQUIRED' },
    })

    const logged = insertedValues[0] as Record<string, unknown>
    expect(logged.status).toBe('error')
    expect(logged.metadata).toEqual({ error: 'CONNECTION_REQUIRED' })
  })

  it('deletes expired activity logs for a single org when scoped', async () => {
    const whereCalls: unknown[] = []
    const db = {
      delete: () => ({
        where: (condition: unknown) => {
          whereCalls.push(condition)
          return {
            returning: () => Promise.resolve([{ id: 'log-1' }, { id: 'log-2' }]),
          }
        },
      }),
    } as any

    const deleted = await deleteExpiredActivityLogs(db, 30, 'org-1')

    expect(deleted).toBe(2)
    expect(whereCalls).toHaveLength(1)
  })
})
