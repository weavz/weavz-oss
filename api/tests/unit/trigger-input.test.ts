import { describe, expect, it } from 'vitest'
import type { TriggerSource } from '@weavz/core/db'
import { getTriggerPropsValue } from '../../src/lib/triggers/trigger-input'

function makeTriggerSource(callbackMetadata: unknown): TriggerSource {
  return {
    id: crypto.randomUUID(),
    orgId: 'org_123',
    triggerType: 'WEBHOOK',
    integrationName: 'slack',
    triggerName: 'new_message',
    webhookPath: 'org_123/token',
    schedule: null,
    schedulerJobId: null,
    renewalCron: null,
    renewalJobId: null,
    pollingIntervalMinutes: null,
    lastPolledAt: null,
    simulate: false,
    callbackUrl: null,
    callbackHeaders: null,
    callbackMetadata,
    connectionResolve: { externalId: 'conn_123', workspaceId: 'workspace_123' },
    createdAt: new Date(),
    updatedAt: new Date(),
  } as TriggerSource
}

describe('getTriggerPropsValue', () => {
  it('returns resolved trigger input from callback metadata', () => {
    const triggerSource = makeTriggerSource({
      triggerInput: { channel: 'alerts', includeBotMessages: false },
    })

    expect(getTriggerPropsValue(triggerSource)).toEqual({
      channel: 'alerts',
      includeBotMessages: false,
    })
  })

  it('does not fall back to connection resolution fields as trigger props', () => {
    const triggerSource = makeTriggerSource({})

    expect(getTriggerPropsValue(triggerSource)).toEqual({})
  })

  it('ignores malformed trigger input', () => {
    expect(getTriggerPropsValue(makeTriggerSource({ triggerInput: null }))).toEqual({})
    expect(getTriggerPropsValue(makeTriggerSource({ triggerInput: 'bad' }))).toEqual({})
    expect(getTriggerPropsValue(makeTriggerSource({ triggerInput: ['bad'] }))).toEqual({})
  })
})
