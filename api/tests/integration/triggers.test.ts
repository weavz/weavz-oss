import { describe, it, expect } from 'vitest'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const HEADERS = {
  'X-Service-Key': 'test-service-key-12345',
  'X-Org-ID': VALID_ORG,
  'Content-Type': 'application/json',
}

const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440010'

describe('Triggers API', () => {
  it('stores workspace context and configured integration id when enabling a trigger', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({
      selectResult: [{
        id: workspaceIntegrationId,
        workspaceId,
        integrationName: 'rss',
        alias: 'rss_feed',
        connectionStrategy: 'fixed',
        connectionId: null,
        displayName: 'RSS Feed',
        enabledActions: null,
        sortOrder: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      insertResult: [{
        id: '550e8400-e29b-41d4-a716-446655440020',
        orgId: VALID_ORG,
        integrationName: 'rss',
        triggerName: 'new_item',
        triggerType: 'POLLING',
        webhookPath: null,
        callbackUrl: 'https://example.com/webhook',
        callbackHeaders: null,
        callbackMetadata: {},
        connectionResolve: { orgId: VALID_ORG, workspaceId, workspaceIntegrationId },
        pollingIntervalMinutes: null,
        simulate: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
      insertValues,
    })
    const app = createTestApp(runtime)

    const res = await app.request('/api/v1/triggers/enable', {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({
        integrationName: 'rss',
        triggerName: 'new_item',
        callbackUrl: 'https://example.com/webhook',
        workspaceId,
        workspaceIntegrationId,
      }),
    })

    expect(res.status).toBe(201)
    expect(insertValues[0]).toMatchObject({
      connectionResolve: { orgId: VALID_ORG, workspaceId, workspaceIntegrationId },
    })
  })
})
