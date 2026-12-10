import { describe, it, expect } from 'vitest'
import { propertyOptionsSchema, propertyResolveSchema } from '../../src/schemas/integrations'

const workspaceIntegrationId = '550e8400-e29b-41d4-a716-446655440010'

describe('property resolution schemas', () => {
  it('accepts workspaceIntegrationId for dropdown option resolution', () => {
    const result = propertyOptionsSchema.safeParse({
      actionName: 'send_message',
      propertyName: 'channel',
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      workspaceIntegrationId,
      partialIds: ['workspace-defaults'],
    })

    expect(result.success).toBe(true)
    if (result.success) expect(result.data.workspaceIntegrationId).toBe(workspaceIntegrationId)
    if (result.success) expect(result.data.partialIds).toEqual(['workspace-defaults'])
  })

  it('accepts workspaceIntegrationId for dynamic property resolution', () => {
    const result = propertyResolveSchema.safeParse({
      triggerName: 'new_email',
      propertyName: 'filter',
      workspaceId: '550e8400-e29b-41d4-a716-446655440001',
      workspaceIntegrationId,
      partialIds: ['trigger-defaults'],
    })

    expect(result.success).toBe(true)
    if (result.success) expect(result.data.workspaceIntegrationId).toBe(workspaceIntegrationId)
    if (result.success) expect(result.data.partialIds).toEqual(['trigger-defaults'])
  })
})
