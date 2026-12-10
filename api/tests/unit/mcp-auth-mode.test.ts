import { describe, expect, it } from 'vitest'
import { getBearerCompatibility } from '../../src/lib/mcp/auth-mode'
import { clearIntegrationCache, registerEmbeddedIntegrations } from '@weavz/core/integrations'

function createRowsDb(rows: unknown[]) {
  const chain = (result: unknown[]) => {
    const obj: Record<string, any> = {}
    obj.from = () => obj
    obj.where = () => obj
    obj.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject)
    return obj
  }
  return {
    select: () => chain(rows),
  } as any
}

describe('MCP auth mode compatibility', () => {
  it('does not block bearer MCP auth for no-auth per-user workspace integrations', async () => {
    registerEmbeddedIntegrations({
      'no-auth-bearer-test': {
        metadata: () => ({
          displayName: 'No Auth Bearer Test',
          description: '',
          logoUrl: '',
          auth: { type: 'NONE', displayName: '', required: false },
          actions: {},
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
      'oauth-bearer-test': {
        metadata: () => ({
          displayName: 'OAuth Bearer Test',
          description: '',
          logoUrl: '',
          auth: { type: 'OAUTH2', displayName: 'OAuth', required: true },
          actions: {},
          triggers: {},
        }),
        getAction: () => null,
        getTrigger: () => null,
      },
    })
    clearIntegrationCache()

    try {
      const compatibility = await getBearerCompatibility(createRowsDb([
        {
          id: 'no-auth-row',
          alias: 'kv',
          integrationName: 'no-auth-bearer-test',
          connectionStrategy: 'per_user',
          connectionId: null,
        },
        {
          id: 'oauth-row',
          alias: 'gmail',
          integrationName: 'oauth-bearer-test',
          connectionStrategy: 'per_user',
          connectionId: null,
        },
      ]), '550e8400-e29b-41d4-a716-446655440001')

      expect(compatibility.compatible).toBe(false)
      expect(compatibility.issues).toHaveLength(1)
      expect(compatibility.issues[0].id).toBe('oauth-row')
    } finally {
      clearIntegrationCache()
    }
  })
})
