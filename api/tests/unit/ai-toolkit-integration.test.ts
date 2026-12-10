import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'

describe('AI Toolkit Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('ai-toolkit')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('ai-toolkit')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('AI Toolkit')
    expect(meta!.name).toBe('ai-toolkit')
    expect(meta!.auth).toBeDefined()
    expect(meta!.auth!.type).toBe('CUSTOM_AUTH')
  })

  it('should have all 5 actions', async () => {
    const meta = await getIntegrationMetadata('ai-toolkit')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('ask_json')
    expect(actionNames).toContain('extract_structured_data')
    expect(actionNames).toContain('classify_text')
    expect(actionNames).toContain('transform_data')
    expect(actionNames).toContain('generate_text')
    expect(actionNames).toHaveLength(5)
  })

  it('should have correct props on ask_json', async () => {
    const action = await getIntegrationAction('ai-toolkit', 'ask_json')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('prompt')
    expect(action!.props).toHaveProperty('schema')
    expect(action!.props).toHaveProperty('instructions')
    expect(action!.requireAuth).toBe(true)
  })

  it('should have correct props on extract_structured_data', async () => {
    const action = await getIntegrationAction('ai-toolkit', 'extract_structured_data')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('text')
    expect(action!.props).toHaveProperty('schema')
    expect(action!.props).toHaveProperty('instructions')
    expect(action!.requireAuth).toBe(true)
  })

  it('should have correct props on classify_text', async () => {
    const action = await getIntegrationAction('ai-toolkit', 'classify_text')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('text')
    expect(action!.props).toHaveProperty('categories')
    expect(action!.props).toHaveProperty('instructions')
    expect(action!.requireAuth).toBe(true)
  })

  it('should have correct props on transform_data', async () => {
    const action = await getIntegrationAction('ai-toolkit', 'transform_data')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('input')
    expect(action!.props).toHaveProperty('instructions')
    expect(action!.props).toHaveProperty('outputSchema')
    expect(action!.requireAuth).toBe(true)
  })

  it('should have correct props on generate_text', async () => {
    const action = await getIntegrationAction('ai-toolkit', 'generate_text')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('template')
    expect(action!.props).toHaveProperty('context')
    expect(action!.props).toHaveProperty('maxLength')
    expect(action!.requireAuth).toBe(true)
  })
})
