import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appEventRoutes, appWebhookSecrets } from '@weavz/core/db'
import { encryptObject } from '@weavz/core/crypto'
import { createMockRuntime } from '../helpers'

const verifyMock = vi.fn()

vi.mock('@weavz/core/integrations', async () => {
  return {
    getIntegrationEventProcessors: vi.fn(async () => ({
      verify: verifyMock,
      parseAndReply: () => ({ event: 'message', identifierValue: 'team_123' }),
    })),
  }
})

function createAppEventDb(params: {
  listeners?: Array<{ triggerSourceId: string; orgId: string }>
  secretRows?: Array<{ secret: unknown }>
}) {
  const listeners = params.listeners ?? []
  const secretRows = params.secretRows ?? []

  const chain = () => {
    let selectedTable: unknown
    const obj: Record<string, any> = {}
    obj.from = (table: unknown) => { selectedTable = table; return obj }
    obj.where = () => obj
    obj.limit = () => obj
    obj.then = (resolve: any, reject: any) => {
      const rows = selectedTable === appWebhookSecrets
        ? secretRows
        : selectedTable === appEventRoutes
          ? listeners
          : []
      return Promise.resolve(rows).then(resolve, reject)
    }
    return obj
  }

  return { select: () => chain() } as any
}

function createStoreListenersDb() {
  const inserted: unknown[] = []
  const conflictTargets: unknown[] = []

  const db = {
    inserted,
    conflictTargets,
    insert: () => {
      const obj: Record<string, any> = {}
      obj.values = (value: unknown) => {
        inserted.push(value)
        return obj
      }
      obj.onConflictDoNothing = (args: unknown) => {
        conflictTargets.push(args)
        return Promise.resolve([])
      }
      return obj
    },
  } as any

  return db
}

describe('processAppEvent', () => {
  const payload = {
    headers: {},
    body: { event_id: 'evt_123' },
    rawBody: JSON.stringify({ event_id: 'evt_123' }),
    method: 'POST',
    queryParams: {},
  }

  beforeEach(() => {
    verifyMock.mockReset()
  })

  it('fails closed for platform-route signed events when matching listeners have no org secret', async () => {
    const { processAppEvent } = await import('../../src/lib/app-events/app-event-routing')
    const runtime = createMockRuntime()
    runtime.config.signingSecrets = {}

    const result = await processAppEvent(runtime, createAppEventDb({
      listeners: [{ triggerSourceId: crypto.randomUUID(), orgId: 'org_123' }],
      secretRows: [],
    }), {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
    })

    expect(result.reply?.status).toBe(401)
    expect(result.triggersMatched).toBe(0)
    expect(verifyMock).not.toHaveBeenCalled()
  })

  it('does not claim the raw dedupe key when per-org verification fails', async () => {
    const { processAppEvent } = await import('../../src/lib/app-events/app-event-routing')
    const runtime = createMockRuntime()
    runtime.config.signingSecrets = {}
    verifyMock.mockResolvedValue(false)

    const encryptedSecret = await encryptObject('org_secret', runtime.config.encryptionKey)
    const db = createAppEventDb({
      listeners: [{ triggerSourceId: crypto.randomUUID(), orgId: 'org_123' }],
      secretRows: [{ secret: encryptedSecret }],
    })

    const first = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
    })
    const second = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
    })

    expect(first.reply?.status).toBe(401)
    expect(second.reply?.status).toBe(401)
    expect(verifyMock).toHaveBeenCalledTimes(2)
  })

  it('claims the raw dedupe key only after verification succeeds', async () => {
    const { processAppEvent } = await import('../../src/lib/app-events/app-event-routing')
    const runtime = createMockRuntime()
    runtime.config.signingSecrets = {}
    verifyMock.mockResolvedValue(true)

    const encryptedSecret = await encryptObject('org_secret', runtime.config.encryptionKey)
    const db = createAppEventDb({
      listeners: [{ triggerSourceId: crypto.randomUUID(), orgId: 'org_123' }],
      secretRows: [{ secret: encryptedSecret }],
    })

    const first = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
    })
    const second = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
    })

    expect(first.reply?.status).toBe(200)
    expect(first.triggersMatched).toBe(1)
    expect(second.reply?.status).toBe(200)
    expect(second.triggersMatched).toBe(0)
    expect(verifyMock).toHaveBeenCalledTimes(2)
  })

  it('propagates request observability to inline app-event webhook jobs', async () => {
    const { processAppEvent } = await import('../../src/lib/app-events/app-event-routing')
    const runtime = createMockRuntime()
    runtime.config.signingSecrets = {}
    verifyMock.mockResolvedValue(true)

    const encryptedSecret = await encryptObject('org_secret', runtime.config.encryptionKey)
    const db = createAppEventDb({
      listeners: [{ triggerSourceId: crypto.randomUUID(), orgId: 'org_123' }],
      secretRows: [{ secret: encryptedSecret }],
    })
    const observability = {
      requestId: 'req_app_event_1',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      parentSpanId: '00f067aa0ba902b7',
    }

    const result = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload: { ...payload, body: { event_id: 'evt_observable' } },
      publicUrl: 'https://api.example.com',
      observability,
    })

    expect(result.reply?.status).toBe(200)
    expect(result.inlineJobs?.[0]).toMatchObject({
      httpRequestId: 'req_app_event_1',
      observability,
    })
  })

  it('scopes raw dedupe by organization on org-specific routes', async () => {
    const { processAppEvent } = await import('../../src/lib/app-events/app-event-routing')
    const runtime = createMockRuntime()
    runtime.config.signingSecrets = {}
    verifyMock.mockResolvedValue(true)

    const encryptedSecret = await encryptObject('org_secret', runtime.config.encryptionKey)
    const db = createAppEventDb({
      listeners: [
        { triggerSourceId: crypto.randomUUID(), orgId: 'org_123' },
        { triggerSourceId: crypto.randomUUID(), orgId: 'org_456' },
      ],
      secretRows: [{ secret: encryptedSecret }],
    })

    const first = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
      orgId: 'org_123',
    })
    const second = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
      orgId: 'org_456',
    })
    const duplicateFirstOrg = await processAppEvent(runtime, db, {
      integrationName: 'slack',
      payload,
      publicUrl: 'https://api.example.com',
      orgId: 'org_123',
    })

    expect(first.reply?.status).toBe(200)
    expect(first.triggersMatched).toBe(1)
    expect(first.inlineJobs?.[0].orgId).toBe('org_123')
    expect(second.reply?.status).toBe(200)
    expect(second.triggersMatched).toBe(1)
    expect(second.inlineJobs?.[0].orgId).toBe('org_456')
    expect(duplicateFirstOrg.reply?.status).toBe(200)
    expect(duplicateFirstOrg.triggersMatched).toBe(0)
    expect(verifyMock).toHaveBeenCalledTimes(3)
  })
})

describe('storeListeners', () => {
  it('uses conflict-ignore for repeated listener registration', async () => {
    const { storeListeners } = await import('../../src/lib/app-events/app-event-routing')
    const db = createStoreListenersDb()

    await storeListeners(db, {
      orgId: 'org_123',
      triggerSourceId: '550e8400-e29b-41d4-a716-446655442001',
      appName: 'slack',
      events: ['message', 'reaction'],
      identifierValue: 'team_123',
    })

    expect(db.inserted).toEqual([
      {
        orgId: 'org_123',
        triggerSourceId: '550e8400-e29b-41d4-a716-446655442001',
        appName: 'slack',
        event: 'message',
        identifierValue: 'team_123',
      },
      {
        orgId: 'org_123',
        triggerSourceId: '550e8400-e29b-41d4-a716-446655442001',
        appName: 'slack',
        event: 'reaction',
        identifierValue: 'team_123',
      },
    ])
    expect(db.conflictTargets).toHaveLength(2)
    expect(db.conflictTargets[0]).toEqual({
      target: [
        appEventRoutes.triggerSourceId,
        appEventRoutes.appName,
        appEventRoutes.event,
        appEventRoutes.identifierValue,
      ],
    })
  })
})
