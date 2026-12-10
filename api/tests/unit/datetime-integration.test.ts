import { describe, it, expect } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  isIntegrationRegistered,
} from '@weavz/core/integrations'

describe('Datetime Integration', () => {
  it('should be registered', () => {
    expect(isIntegrationRegistered('datetime')).toBe(true)
  })

  it('should have correct metadata', async () => {
    const meta = await getIntegrationMetadata('datetime')
    expect(meta).not.toBeNull()
    expect(meta!.displayName).toBe('Datetime')
    expect(meta!.name).toBe('datetime')
    expect(meta!.auth).toBeUndefined()
  })

  it('should have all 4 actions', async () => {
    const meta = await getIntegrationMetadata('datetime')
    expect(meta).not.toBeNull()
    const actionNames = Object.keys(meta!.actions)
    expect(actionNames).toContain('parse_date')
    expect(actionNames).toContain('format_date')
    expect(actionNames).toContain('date_math')
    expect(actionNames).toContain('is_business_hours')
    expect(actionNames).toHaveLength(4)
  })

  it('should have correct props on parse_date', async () => {
    const action = await getIntegrationAction('datetime', 'parse_date')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('dateString')
    expect(action!.props).toHaveProperty('timezone')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on format_date', async () => {
    const action = await getIntegrationAction('datetime', 'format_date')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('date')
    expect(action!.props).toHaveProperty('format')
    expect(action!.props).toHaveProperty('timezone')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on date_math', async () => {
    const action = await getIntegrationAction('datetime', 'date_math')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('date')
    expect(action!.props).toHaveProperty('operation')
    expect(action!.props).toHaveProperty('amount')
    expect(action!.props).toHaveProperty('unit')
    expect(action!.requireAuth).toBe(false)
  })

  it('should have correct props on is_business_hours', async () => {
    const action = await getIntegrationAction('datetime', 'is_business_hours')
    expect(action).not.toBeNull()
    expect(action!.props).toHaveProperty('date')
    expect(action!.props).toHaveProperty('timezone')
    expect(action!.props).toHaveProperty('startHour')
    expect(action!.props).toHaveProperty('endHour')
    expect(action!.props).toHaveProperty('workDays')
    expect(action!.requireAuth).toBe(false)
  })
})
