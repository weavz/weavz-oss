import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'

describe('Data Transformer Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('data-transformer')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('data-transformer')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('Data Transformer')
    expect(meta!.name).toBe('data-transformer')
    expect(meta!.auth).toBeUndefined()
  })

  it('should have all 4 actions', async () => {
    const meta = await getIntegrationMetadata('data-transformer')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('transform_json')
    expect(actionNames).toContain('merge_objects')
    expect(actionNames).toContain('filter_array')
    expect(actionNames).toContain('batch_array')
    expect(actionNames).toHaveLength(4)
  })

  it('should have correct props on transform_json', async () => {
    const action = await getIntegrationAction('data-transformer', 'transform_json')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('input')
    expect(action!.props).toHaveProperty('mapping')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on merge_objects', async () => {
    const action = await getIntegrationAction('data-transformer', 'merge_objects')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('objects')
    expect(action!.props).toHaveProperty('strategy')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on filter_array', async () => {
    const action = await getIntegrationAction('data-transformer', 'filter_array')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('array')
    expect(action!.props).toHaveProperty('conditions')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on batch_array', async () => {
    const action = await getIntegrationAction('data-transformer', 'batch_array')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('array')
    expect(action!.props).toHaveProperty('batchSize')
    expect(action!.requireAuth).toBe(false)
  })
})
