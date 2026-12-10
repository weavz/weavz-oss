import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'
import { executeIntegrationAction } from '../../src/lib/actions/execute'
import { createMockRuntime, VALID_ORG } from '../helpers'

describe('KV Store Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('kv-store')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('kv-store')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('State KV')
    expect(meta!.name).toBe('kv-store')
  })

  it('should have all 5 actions', async () => {
    const meta = await getIntegrationMetadata('kv-store')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('put')
    expect(actionNames).toContain('get')
    expect(actionNames).toContain('delete')
    expect(actionNames).toContain('add_to_list')
    expect(actionNames).toContain('remove_from_list')
    expect(actionNames).toHaveLength(5)
  })

  it('should have key and value props on put', async () => {
    const action = await getIntegrationAction('kv-store', 'put')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('key')
    expect(action!.props).toHaveProperty('value')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have key prop on get', async () => {
    const action = await getIntegrationAction('kv-store', 'get')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('key')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('should have key prop on delete', async () => {
    const action = await getIntegrationAction('kv-store', 'delete')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('key')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('should have key and value props on add_to_list', async () => {
    const action = await getIntegrationAction('kv-store', 'add_to_list')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('key')
    expect(action!.props).toHaveProperty('value')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('should have key and value props on remove_from_list', async () => {
    const action = await getIntegrationAction('kv-store', 'remove_from_list')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('key')
    expect(action!.props).toHaveProperty('value')
    expect(action!.props).not.toHaveProperty('scope')
    expect(action!.props).not.toHaveProperty('externalId')
  })

  it('uses workspace integration persistence settings instead of caller-supplied scope input', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440001'
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({ insertValues })

    await executeIntegrationAction(runtime, {
      integrationName: 'kv-store',
      actionName: 'put',
      input: {
        key: 'answer',
        value: 42,
        scope: 'external',
        externalId: 'leaky',
      },
      auth: null,
      orgId: VALID_ORG,
      workspaceId,
      workspaceIntegrationSettings: { persistence: { scope: 'workspace' } },
    })

    expect(insertValues[0]).toMatchObject({
      orgId: VALID_ORG,
      contextId: `workspace:${workspaceId}`,
      key: 'answer',
      value: 42,
    })
  })
})
