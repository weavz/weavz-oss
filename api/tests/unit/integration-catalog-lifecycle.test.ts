import { describe, expect, it, vi } from 'vitest'
import { getIntegrationMetadata, getRegisteredIntegrations, listIntegrationsSummary, RETIRED_INTEGRATIONS } from '@weavz/core/integrations'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

describe('catalog retirement without removing existing execution', () => {
  it('omits retired integrations from discovery but still resolves existing configured actions', async () => {
    const registered = new Set(getRegisteredIntegrations())
    const listed = new Set((await listIntegrationsSummary()).map(item => item.name))
    expect(listed.has('slack')).toBe(true)
    expect(listed.has('advanced-code')).toBe(true)
    for (const name of Object.keys(RETIRED_INTEGRATIONS)) {
      expect(registered.has(name), name).toBe(false)
      expect(listed.has(name), name).toBe(false)
      const legacy = await getIntegrationMetadata(name)
      expect(legacy?.name, name).toBe(name)
      expect(Object.keys(legacy!.actions).length, name).toBeGreaterThan(0)
    }
  })

  it.each(['data-transformer', 'local-computer-control-agent', 'agent-local-computer-ai'])('rejects new %s setup without writing customer state', async integrationName => {
    const runtime = createMockRuntime()
    const inserts = vi.spyOn(runtime.db, 'insert')
    const updates = vi.spyOn(runtime.db, 'update')
    const deletes = vi.spyOn(runtime.db, 'delete')
    const response = await createTestApp(runtime).request('/api/v1/workspaces/11111111-1111-4111-8111-111111111111/integrations', {
      method: 'POST',
      headers: { 'X-Service-Key': 'test-service-key-12345', 'X-Org-ID': VALID_ORG, 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrationName, connectionStrategy: 'per_user' }),
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'INTEGRATION_RETIRED' })
    expect(inserts).not.toHaveBeenCalled()
    expect(updates).not.toHaveBeenCalled()
    expect(deletes).not.toHaveBeenCalled()
  })
})
