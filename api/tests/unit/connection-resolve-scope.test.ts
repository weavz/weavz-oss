import { describe, it, expect } from 'vitest'
import { createMockDb } from '../helpers'
import {
  resolveConnection,
  resolveWorkspaceIntegrationConnection,
  workspaceIntegrationUserConnectionExternalId,
} from '@weavz/core/connections'
import { encryptObject } from '@weavz/core/crypto'

const ENCRYPTION_KEY = '12345678901234567890123456789012'

function collectSqlParamValues(value: unknown, seen = new Set<object>()): unknown[] {
  if (!value || typeof value !== 'object') return []
  if (seen.has(value)) return []
  seen.add(value)
  if ((value as { constructor?: { name?: string } }).constructor?.name === 'Param') {
    return [(value as { value: unknown }).value]
  }
  const output: unknown[] = []
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    output.push(...collectSqlParamValues(item, seen))
  }
  return output
}

function createInspectingSelectDb(results: unknown[][], whereParams: unknown[][]) {
  let selectIndex = 0
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = (condition: unknown) => {
      whereParams.push(collectSqlParamValues(condition))
      return obj
    }
    obj.limit = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }

  return {
    select: () => chain(results[selectIndex++] ?? []),
    update: () => ({ set: () => ({ where: () => Promise.resolve([]) }) }),
  } as any
}

describe('resolveConnection externalId scope checks', () => {
  it('rejects externalId lookup when connection belongs to a different workspace', async () => {
    const encrypted = await encryptObject({ token: 'abc' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: null,
        scope: 'WORKSPACE',
        externalId: 'shared-ext',
        displayName: 'Slack',
        integrationName: 'slack',
        type: 'OAUTH2',
        status: 'ACTIVE',
        value: encrypted,
      }],
    }) as any

    await expect(resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440003',
    })).rejects.toThrow('CONNECTION_SCOPE_MISMATCH')
  })

  it('allows externalId lookup when workspace context matches', async () => {
    const encrypted = await encryptObject({ token: 'abc' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: null,
        scope: 'WORKSPACE',
        externalId: 'shared-ext',
        displayName: 'Slack',
        integrationName: 'slack',
        type: 'OAUTH2',
        status: 'ACTIVE',
        value: encrypted,
      }],
    }) as any

    const conn = await resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
    })

    expect(conn.externalId).toBe('shared-ext')
    expect(conn.workspaceId).toBe('550e8400-e29b-41d4-a716-446655440002')
  })

  it('filters externalId lookup by authMethodKey when provided', async () => {
    const encrypted = await encryptObject({ token: 'oauth' }, ENCRYPTION_KEY)
    const whereParams: unknown[][] = []
    const db = createInspectingSelectDb([[
      {
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: null,
        scope: 'WORKSPACE',
        externalId: 'shared-ext',
        displayName: 'Slack OAuth',
        integrationName: 'slack',
        authMethodKey: 'oauth2',
        type: 'OAUTH2',
        status: 'ACTIVE',
        value: encrypted,
      },
    ]], whereParams)

    const conn = await resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      authMethodKey: 'oauth2',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
    })

    expect(conn.authMethodKey).toBe('oauth2')
    expect(whereParams[0]).toContain('oauth2')
  })

  it('rejects ambiguous externalId lookup across auth methods without authMethodKey', async () => {
    const encryptedApiKey = await encryptObject({ token: 'api-key' }, ENCRYPTION_KEY)
    const encryptedOauth = await encryptObject({ token: 'oauth' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          orgId: 'org_1',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          endUserId: null,
          scope: 'WORKSPACE',
          externalId: 'shared-ext',
          displayName: 'Slack API Key',
          integrationName: 'slack',
          authMethodKey: 'api_key',
          type: 'SECRET_TEXT',
          status: 'ACTIVE',
          value: encryptedApiKey,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440003',
          orgId: 'org_1',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          endUserId: null,
          scope: 'WORKSPACE',
          externalId: 'shared-ext',
          displayName: 'Slack OAuth',
          integrationName: 'slack',
          authMethodKey: 'oauth2',
          type: 'OAUTH2',
          status: 'ACTIVE',
          value: encryptedOauth,
        },
      ],
    }) as any

    await expect(resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
    })).rejects.toThrow('CONNECTION_AUTH_METHOD_REQUIRED')
  })

  it('rejects ambiguous scoped fallback across same-auth credentials without externalId', async () => {
    const encryptedFirst = await encryptObject({ token: 'first' }, ENCRYPTION_KEY)
    const encryptedSecond = await encryptObject({ token: 'second' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [
        {
          id: '550e8400-e29b-41d4-a716-446655440001',
          orgId: 'org_1',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          endUserId: null,
          scope: 'WORKSPACE',
          externalId: 'first-ext',
          displayName: 'OpenAI First',
          integrationName: 'openai',
          authMethodKey: 'api_key',
          type: 'SECRET_TEXT',
          status: 'ACTIVE',
          value: encryptedFirst,
        },
        {
          id: '550e8400-e29b-41d4-a716-446655440003',
          orgId: 'org_1',
          workspaceId: '550e8400-e29b-41d4-a716-446655440002',
          endUserId: null,
          scope: 'WORKSPACE',
          externalId: 'second-ext',
          displayName: 'OpenAI Second',
          integrationName: 'openai',
          authMethodKey: 'api_key',
          type: 'SECRET_TEXT',
          status: 'ACTIVE',
          value: encryptedSecond,
        },
      ],
    }) as any

    await expect(resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'openai',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
      authMethodKey: 'api_key',
    })).rejects.toThrow('CONNECTION_EXTERNAL_ID_REQUIRED')
  })

  it('rejects externalId lookup for workspace-scoped connections when workspace context is omitted', async () => {
    const encrypted = await encryptObject({ token: 'abc' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: null,
        scope: 'WORKSPACE',
        externalId: 'shared-ext',
        displayName: 'Slack',
        integrationName: 'slack',
        type: 'OAUTH2',
        status: 'ACTIVE',
        value: encrypted,
      }],
    }) as any

    await expect(resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      orgId: 'org_1',
    })).rejects.toThrow('CONNECTION_SCOPE_MISMATCH')
  })

  it('rejects externalId lookup for end-user-scoped connections when end user context is omitted', async () => {
    const encrypted = await encryptObject({ token: 'abc' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: '550e8400-e29b-41d4-a716-446655440003',
        scope: 'USER',
        externalId: 'shared-ext',
        displayName: 'Slack',
        integrationName: 'slack',
        type: 'OAUTH2',
        status: 'ACTIVE',
        value: encrypted,
      }],
    }) as any

    await expect(resolveConnection(db, ENCRYPTION_KEY, {
      integrationName: 'slack',
      externalId: 'shared-ext',
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
    })).rejects.toThrow('CONNECTION_SCOPE_MISMATCH')
  })

  it('keeps workspace integration externalId overrides scoped to the current workspace', async () => {
    const encrypted = await encryptObject({ token: 'abc' }, ENCRYPTION_KEY)
    const db = createMockDb({
      selectResult: [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId: null,
        scope: 'WORKSPACE',
        externalId: 'shared-ext',
        displayName: 'Postgres',
        integrationName: 'postgres',
        type: 'CUSTOM_AUTH',
        status: 'ACTIVE',
        value: encrypted,
      }],
    }) as any

    await expect(resolveWorkspaceIntegrationConnection(db, ENCRYPTION_KEY, {
      connectionStrategy: 'fixed',
      connectionId: '550e8400-e29b-41d4-a716-446655440099',
      integrationName: 'postgres',
    }, {
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440003',
      connectionExternalId: 'shared-ext',
    })).rejects.toThrow('CONNECTION_SCOPE_MISMATCH')
  })

  it('prefers connector user connections scoped to the workspace integration id', async () => {
    const encrypted = await encryptObject({ token: 'alias-scoped' }, ENCRYPTION_KEY)
    const endUserId = '550e8400-e29b-41d4-a716-446655440003'
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440004'
    const externalId = workspaceIntegrationUserConnectionExternalId({ endUserId, workspaceIntegrationId })
    const whereParams: unknown[][] = []
    const db = createInspectingSelectDb([[
      {
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId,
        scope: 'USER',
        externalId,
        displayName: 'Office Slack',
        integrationName: 'slack',
        type: 'CUSTOM_AUTH',
        status: 'ACTIVE',
        value: encrypted,
      },
    ]], whereParams)

    const conn = await resolveWorkspaceIntegrationConnection(db, ENCRYPTION_KEY, {
      connectionStrategy: 'per_user',
      connectionId: null,
      integrationName: 'slack',
    }, {
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
      endUserId,
      workspaceIntegrationId,
    })

    expect(conn.externalId).toBe(externalId)
    expect(whereParams[0]).toContain(externalId)
  })

  it('falls back to the existing per-user integration connection when no alias-scoped connection exists', async () => {
    const encrypted = await encryptObject({ token: 'legacy-user' }, ENCRYPTION_KEY)
    const endUserId = '550e8400-e29b-41d4-a716-446655440003'
    const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440004'
    const externalId = workspaceIntegrationUserConnectionExternalId({ endUserId, workspaceIntegrationId })
    const whereParams: unknown[][] = []
    const db = createInspectingSelectDb([
      [],
      [{
        id: '550e8400-e29b-41d4-a716-446655440001',
        orgId: 'org_1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440002',
        endUserId,
        scope: 'USER',
        externalId: 'slack',
        displayName: 'Slack',
        integrationName: 'slack',
        type: 'CUSTOM_AUTH',
        status: 'ACTIVE',
        value: encrypted,
      }],
    ], whereParams)

    const conn = await resolveWorkspaceIntegrationConnection(db, ENCRYPTION_KEY, {
      connectionStrategy: 'per_user',
      connectionId: null,
      integrationName: 'slack',
    }, {
      orgId: 'org_1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440002',
      endUserId,
      workspaceIntegrationId,
    })

    expect(conn.externalId).toBe('slack')
    expect(whereParams[0]).toContain(externalId)
    expect(whereParams[1]).not.toContain(externalId)
  })
})
