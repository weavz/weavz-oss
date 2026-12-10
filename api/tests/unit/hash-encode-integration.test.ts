import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'
import { createMockRuntime } from '../helpers'
import { executeIntegrationAction } from '../../src/lib/actions/execute'

describe('Hash & Encode Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('hash-encode')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('hash-encode')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('Hash & Encode')
    expect(meta!.name).toBe('hash-encode')
    expect(meta!.auth).toBeUndefined()
  })

  it('should have all 4 actions', async () => {
    const meta = await getIntegrationMetadata('hash-encode')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('hash')
    expect(actionNames).toContain('encode')
    expect(actionNames).toContain('decode')
    expect(actionNames).toContain('generate_uuid')
    expect(actionNames).toHaveLength(4)
  })

  it('should have correct props on hash', async () => {
    const action = await getIntegrationAction('hash-encode', 'hash')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('text')
    expect(action!.props).toHaveProperty('algorithm')
    expect(action!.props).toHaveProperty('encoding')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on encode', async () => {
    const action = await getIntegrationAction('hash-encode', 'encode')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('text')
    expect(action!.props).toHaveProperty('encoding')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on decode', async () => {
    const action = await getIntegrationAction('hash-encode', 'decode')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('encoded')
    expect(action!.props).toHaveProperty('encoding')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on generate_uuid', async () => {
    const action = await getIntegrationAction('hash-encode', 'generate_uuid')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('count')
    expect(action!.requireAuth).toBe(false)
  })

  it('applies dropdown defaults during execution when callers omit them', async () => {
    const result = await executeIntegrationAction(createMockRuntime(), {
      integrationName: 'hash-encode',
      actionName: 'hash',
      input: { text: 'weavz launch smoke' },
      auth: null,
      orgId: '550e8400-e29b-41d4-a716-446655440099',
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
    })

    expect(result.success).toBe(true)
    expect(result.output).toMatchObject({
      success: true,
      algorithm: 'sha256',
      encoding: 'hex',
    })
  })
})
