import { describe, it, expect } from 'vitest'
import { createMockDb, VALID_ORG } from '../helpers'
import { getActiveConnectionCount } from '@weavz/core/billing'

describe('Active connection billing metric', () => {
  it('returns active connection count for billing period', async () => {
    const db = createMockDb({ selectResult: [{ count: 7 }] }) as any
    const count = await getActiveConnectionCount(db, VALID_ORG, new Date('2026-02-01T00:00:00.000Z'))
    expect(count).toBe(7)
  })

  it('returns 0 when query result is empty', async () => {
    const db = createMockDb({ selectResult: [] }) as any
    const count = await getActiveConnectionCount(db, VALID_ORG, new Date('2026-02-01T00:00:00.000Z'))
    expect(count).toBe(0)
  })
})
