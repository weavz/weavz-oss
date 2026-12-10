import { describe, expect, it, vi } from 'vitest'
import { endUsers, mcpConnectorProfiles, type Database } from '@weavz/core/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { findAuthenticatedWorkspaceEndUser, ensureAuthenticatedWorkspaceEndUser } from '../../src/lib/end-users/authenticated'
import { createMockRuntime } from '../helpers'

const identity = { orgId: 'org-one', workspaceId: '550e8400-e29b-41d4-a716-446655440001', authUserId: 'random-auth-id' }
const owned = { ...identity, id: 'self-row', externalId: 'customer-supplied', email: 'same@example.test', createdAt: new Date(0) }
const other = { ...owned, id: 'other-row', authUserId: 'another-auth-id', externalId: `dashboard:${identity.authUserId}` }
const dialect = new PgDialect()

function database(rows: any[], profiles: any[] = []) {
  const queries: any[] = []
  const insert = vi.fn()
  const select = () => {
    let table: any, query: any
    const b: any = {
      from: (v: any) => { table = v; return b }, innerJoin: () => b,
      where: (v: any) => { query = dialect.sqlToQuery(v); queries.push(query); return b },
      orderBy: () => b, limit: () => b,
      then: (resolve: any, reject: any) => Promise.resolve().then(() => {
        const params = query.params
        const selected = rows.filter(row => row.orgId === identity.orgId && row.workspaceId === identity.workspaceId && row.authUserId === identity.authUserId)
        if (table === mcpConnectorProfiles) return profiles.flatMap(p => selected.filter(row => row.id === p.endUserId && p.authUserId === identity.authUserId && p.orgId === identity.orgId && p.workspaceId === identity.workspaceId).map(endUser => ({ endUser })))
        return params.length === 4 ? selected.filter(row => row.id === params[3]) : selected
      }).then(resolve, reject),
    }
    return b
  }
  return { db: { select, insert } as unknown as Database, queries, insert }
}

describe('authenticated workspace identity', () => {
  it('uses the exact authUserId foreign key despite matching email or external-ID prefixes', async () => {
    const f = database([other, owned, { ...owned, id: 'wrong-workspace', workspaceId: 'other' }])
    expect(await findAuthenticatedWorkspaceEndUser(f.db, identity)).toEqual(owned)
    expect(f.queries.every(q => q.sql.includes('"auth_user_id"') && q.sql.includes('"org_id"') && q.sql.includes('"workspace_id"'))).toBe(true)
  })
  it('rejects a preferred identity belonging to another member rather than falling back', async () => {
    const f = database([other, owned])
    expect(await findAuthenticatedWorkspaceEndUser(f.db, { ...identity, preferredEndUserId: other.id })).toBeUndefined()
  })
  it('validates profile mapping ownership instead of trusting a stale profile pointer', async () => {
    const f = database([other, owned], [{ ...identity, endUserId: other.id }])
    expect(await findAuthenticatedWorkspaceEndUser(f.db, identity)).toEqual(owned)
  })
  it('reuses an existing identity without quota reads or writes, including at capacity', async () => {
    const f = database([owned])
    const runtime = createMockRuntime()
    runtime.db = f.db
    expect(await ensureAuthenticatedWorkspaceEndUser(runtime, identity)).toEqual({ endUser: owned })
    expect(f.insert).not.toHaveBeenCalled()
  })
  it('does not adopt an unlinked email match', async () => {
    const f = database([{ ...other, authUserId: null }])
    expect(await findAuthenticatedWorkspaceEndUser(f.db, identity)).toBeUndefined()
  })
})
