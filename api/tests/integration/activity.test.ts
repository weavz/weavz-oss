import { describe, it, expect, beforeEach } from 'vitest'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { activityLog, apiKeys } from '@weavz/core/db'
import { hashApiKeyForStorage } from '@weavz/core/auth'

const AUTH_HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

function createActivityScopeDb(apiKeyRow: unknown, events: unknown[] = []) {
  const selectedTables: unknown[] = []
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = (table: unknown) => {
      selectedTables.push(table)
      return obj
    }
    obj.where = () => obj
    obj.limit = () => obj
    obj.offset = () => obj
    obj.orderBy = () => obj
    obj.set = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    obj.catch = () => Promise.resolve(result)
    return obj
  }

  const db = {
    selectedTables,
    select: () => {
      let selectedTable: unknown
      const obj = chain([])
      obj.from = (table: unknown) => {
        selectedTable = table
        selectedTables.push(table)
        return obj
      }
      obj.then = (resolve: any, reject: any) => {
        const result = selectedTable === apiKeys
          ? [apiKeyRow]
          : selectedTable === activityLog
            ? events
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    },
    update: () => chain([]),
  } as any

  return db
}

describe('Activity API', () => {
  let testApp: ReturnType<typeof createTestApp>

  describe('GET /api/v1/activity', () => {
    it('requires authentication', async () => {
      testApp = createTestApp(createMockRuntime())
      const res = await testApp.request('/api/v1/activity')
      expect(res.status).toBe(401)
    })

    it('rejects service-key auth because activity is dashboard-session only', async () => {
      testApp = createTestApp(createMockRuntime())
      const res = await testApp.request('/api/v1/activity', {
        headers: {
          'X-Service-Key': 'test-service-key-12345',
          'X-Org-ID': VALID_ORG,
        },
      })
      const json = await res.json() as any
      expect(res.status).toBe(403)
      expect(json.code).toBe('SESSION_REQUIRED')
    })

    it('rejects service-key auth before querying events', async () => {
      const runtime = createMockRuntime({ selectResult: [{ id: 'evt-1' }] })
      const db = runtime.db as any
      testApp = createTestApp(runtime)
      const res = await testApp.request('/api/v1/activity', {
        headers: {
          'X-Service-Key': 'test-service-key-12345',
          'X-Org-ID': VALID_ORG,
        },
      })
      const json = await res.json() as any
      expect(res.status).toBe(403)
      expect(json.code).toBe('SESSION_REQUIRED')
      expect(db.selectedTables ?? []).not.toContain(activityLog)
    })

    it('rejects filter query parameters without a dashboard session', async () => {
      testApp = createTestApp(createMockRuntime({ selectResult: [] }))
      const res = await testApp.request(
        '/api/v1/activity?type=action.executed&integrationName=http&limit=10&offset=5&since=2024-01-01',
        {
          headers: {
            'X-Service-Key': 'test-service-key-12345',
            'X-Org-ID': VALID_ORG,
          },
        },
      )
      const json = await res.json() as any
      expect(res.status).toBe(403)
      expect(json.code).toBe('SESSION_REQUIRED')
    })

    it('rejects large limits without a dashboard session', async () => {
      testApp = createTestApp(createMockRuntime({ selectResult: [] }))
      const res = await testApp.request('/api/v1/activity?limit=999', {
        headers: {
          'X-Service-Key': 'test-service-key-12345',
          'X-Org-ID': VALID_ORG,
        },
      })
      const json = await res.json() as any
      expect(res.status).toBe(403)
      expect(json.code).toBe('SESSION_REQUIRED')
    })

    it('rejects workspace-scoped API keys before querying activity', async () => {
      const plainKey = 'wvz_0000000000000000000000000000000000000000000000000000000000000000'
      const keyHash = await hashApiKeyForStorage(plainKey)
      const db = createActivityScopeDb({
        id: 'key-1',
        orgId: VALID_ORG,
        keyHash,
        expiresAt: null,
        permissions: { scope: 'workspace', workspaceIds: [] },
      }, [{
        id: 'evt-1',
        orgId: VALID_ORG,
        type: 'action.executed',
        workspaceId: null,
      }])
      const runtime = createMockRuntime()
      runtime.db = db
      testApp = createTestApp(runtime)

      const res = await testApp.request('/api/v1/activity', {
        headers: { Authorization: `Bearer ${plainKey}` },
      })

      const json = await res.json() as any
      expect(res.status).toBe(403)
      expect(json.code).toBe('SESSION_REQUIRED')
      expect(db.selectedTables).not.toContain(activityLog)
    })
  })
})
