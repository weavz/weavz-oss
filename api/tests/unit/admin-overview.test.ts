import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createMockRuntime, createTestApp } from '../helpers'

const adminUser = { id: 'admin-user', name: 'Admin', email: 'admin@example.com', image: null }

function adminApp(execute: ReturnType<typeof vi.fn>) {
  const runtime = createMockRuntime()
  runtime.config.productAdminEmails = [adminUser.email]
  runtime.db.execute = execute
  return createTestApp(runtime, {
    auth: { api: { getSession: async () => ({ user: adminUser, session: { id: 'session' } }) } } as any,
  })
}

describe('admin statistics', () => {
  it('encodes raw query dates for the Postgres driver and avoids reserved aliases', async () => {
    const dialect = new PgDialect()
    const execute = vi.fn(async (query) => {
      const compiled = dialect.sqlToQuery(query)
      expect(compiled.params.some(value => value instanceof Date)).toBe(false)
      expect(compiled.sql).not.toMatch(/\bgrant\./i)
      if (compiled.sql.includes('as "organizations"')) return [{ organizations: 7, users: 13, actionExecutionsThisMonth: 123 }]
      return []
    })
    const res = await adminApp(execute).request('/api/internal/admin/overview')
    expect(res.status).toBe(200)
    expect((await res.json()).overview).toMatchObject({ organizations: 7, users: 13, actionExecutionsThisMonth: 123 })
    expect(execute).toHaveBeenCalledTimes(11)
  })

  it.each(['/api/internal/admin/overview', '/api/internal/admin/vouchers'])(
    'never presents a failed query as empty statistics at %s', async (path) => {
      const execute = vi.fn().mockResolvedValue([]).mockRejectedValueOnce(new Error('database unavailable'))
      const res = await adminApp(execute).request(path)
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({ error: 'Admin statistics could not be loaded. Refresh to try again.' })
    },
  )
})
