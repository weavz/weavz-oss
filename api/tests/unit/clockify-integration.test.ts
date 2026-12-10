import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { clockify } from '../../../packages/core/src/integrations/clockify'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value); return value },
      delete: async (key: string) => { const value = store.get(key); store.delete(key); return value },
    },
  }
}

describe('Clockify embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ clockify })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ clockify })
  })

  it('registers bounded action and trigger coverage with API-key-only auth', async () => {
    const metadata = await getIntegrationMetadata('clockify')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Clockify')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.auth?.props ?? {})).toEqual(['apiKey'])
    expect(metadata!.auth?.props).not.toHaveProperty('baseUrl')
    expect(metadata!.auth?.props).not.toHaveProperty('clientId')
    expect(metadata!.auth?.props).not.toHaveProperty('clientSecret')
    expect(Object.keys(metadata!.actions)).toEqual([
      'validate_connection',
      'get_current_user',
      'list_workspaces',
      'get_workspace',
      'list_users',
      'list_clients',
      'list_projects',
      'get_project',
      'list_tasks',
      'get_task',
      'create_task',
      'list_tags',
      'list_time_entries',
      'get_time_entry',
      'create_time_entry',
      'update_time_entry',
      'start_timer',
      'stop_timer',
      'list_running_time_entries',
    ])
    expect(Object.keys(metadata!.actions)).not.toContain('custom_api_call')
    expect(Object.keys(metadata!.actions)).not.toContain('create-task')
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_event_received',
      'new_time_entry',
      'new_timer_started',
      'new_task',
    ])
  })

  it('uses X-Api-Key without Authorization for authenticated requests', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'user-1', email: 'owner@example.com' })
    }) as typeof fetch

    const action = await getIntegrationAction('clockify', 'validate_connection')
    await expect(action!.run({
      auth: { props: { apiKey: 'clockify-key' } },
      propsValue: {},
    })).resolves.toEqual({ id: 'user-1', email: 'owner@example.com' })

    expect(requestUrl).toBe('https://api.clockify.me/api/v1/user')
    const headers = new Headers(requestInit?.headers)
    expect(headers.get('X-Api-Key')).toBe('clockify-key')
    expect(headers.get('Authorization')).toBeNull()
  })

  it('calls key list endpoints with Clockify pagination and query parameters', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse([{ id: 'result-1' }], { headers: { 'Last-Page': 'false' } })
    }) as typeof fetch

    await expect((await getIntegrationAction('clockify', 'list_projects'))!.run({
      auth: { apiKey: 'clockify-key' },
      propsValue: {
        workspaceId: 'workspace-1',
        name: 'Website',
        archived: false,
        billable: true,
        hydrated: true,
        page: 2,
        pageSize: 25,
      },
    })).resolves.toEqual({
      data: [{ id: 'result-1' }],
      pagination: { page: 2, pageSize: 25, lastPage: false },
    })

    await (await getIntegrationAction('clockify', 'list_tasks'))!.run({
      auth: { apiKey: 'clockify-key' },
      propsValue: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        name: 'QA',
        active: false,
        page: 2,
        pageSize: 15,
      },
    })

    await (await getIntegrationAction('clockify', 'list_time_entries'))!.run({
      auth: { apiKey: 'clockify-key' },
      propsValue: {
        workspaceId: 'workspace-1',
        userId: 'user-1',
        start: '2026-06-01T00:00:00Z',
        end: '2026-06-30T23:59:59Z',
        projectId: 'project-1',
        taskId: 'task-1',
        tagIds: ['tag-1', 'tag-2'],
        projectRequired: true,
        taskRequired: false,
        hydrated: true,
        inProgress: false,
        page: 3,
        pageSize: 10,
      },
    })

    await (await getIntegrationAction('clockify', 'list_running_time_entries'))!.run({
      auth: { apiKey: 'clockify-key' },
      propsValue: { workspaceId: 'workspace-1', page: 4, pageSize: 5 },
    })

    const projectUrl = new URL(requests[0].url)
    expect(projectUrl.origin + projectUrl.pathname).toBe('https://api.clockify.me/api/v1/workspaces/workspace-1/projects')
    expect(projectUrl.searchParams.get('name')).toBe('Website')
    expect(projectUrl.searchParams.get('archived')).toBe('false')
    expect(projectUrl.searchParams.get('billable')).toBe('true')
    expect(projectUrl.searchParams.get('hydrated')).toBe('true')
    expect(projectUrl.searchParams.get('page')).toBe('2')
    expect(projectUrl.searchParams.get('page-size')).toBe('25')

    const taskUrl = new URL(requests[1].url)
    expect(taskUrl.pathname).toBe('/api/v1/workspaces/workspace-1/projects/project-1/tasks')
    expect(taskUrl.searchParams.get('name')).toBe('QA')
    expect(taskUrl.searchParams.get('is-active')).toBe('false')
    expect(taskUrl.searchParams.get('page')).toBe('2')
    expect(taskUrl.searchParams.get('page-size')).toBe('15')

    const timeEntryUrl = new URL(requests[2].url)
    expect(timeEntryUrl.pathname).toBe('/api/v1/workspaces/workspace-1/user/user-1/time-entries')
    expect(timeEntryUrl.searchParams.get('start')).toBe('2026-06-01T00:00:00Z')
    expect(timeEntryUrl.searchParams.get('end')).toBe('2026-06-30T23:59:59Z')
    expect(timeEntryUrl.searchParams.get('project')).toBe('project-1')
    expect(timeEntryUrl.searchParams.get('task')).toBe('task-1')
    expect(timeEntryUrl.searchParams.getAll('tags')).toEqual(['tag-1', 'tag-2'])
    expect(timeEntryUrl.searchParams.get('project-required')).toBe('true')
    expect(timeEntryUrl.searchParams.get('task-required')).toBe('false')
    expect(timeEntryUrl.searchParams.get('in-progress')).toBe('false')
    expect(timeEntryUrl.searchParams.get('page-size')).toBe('10')

    const runningUrl = new URL(requests[3].url)
    expect(runningUrl.pathname).toBe('/api/v1/workspaces/workspace-1/time-entries/status/in-progress')
    expect(runningUrl.searchParams.get('page')).toBe('4')
    expect(runningUrl.searchParams.get('page-size')).toBe('5')
    expect(new Headers(requests[3].init?.headers).get('Authorization')).toBeNull()
  })

  it('creates tasks, writes time entries, and starts/stops timers with official body shapes', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('clockify', 'create_task'))!.run({
      auth: 'clockify-key',
      propsValue: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        name: 'QA pass',
        assigneeIds: ['user-1'],
        estimate: 'PT1H',
        status: 'ACTIVE',
      },
    })

    await (await getIntegrationAction('clockify', 'create_time_entry'))!.run({
      auth: 'clockify-key',
      propsValue: {
        workspaceId: 'workspace-1',
        start: '2026-06-20T09:00:00Z',
        end: '2026-06-20T10:00:00Z',
        description: 'Implementation',
        projectId: 'project-1',
        taskId: 'task-1',
        tagIds: ['tag-1'],
        billable: true,
        type: 'REGULAR',
      },
    })

    await (await getIntegrationAction('clockify', 'update_time_entry'))!.run({
      auth: 'clockify-key',
      propsValue: {
        workspaceId: 'workspace-1',
        timeEntryId: 'entry-1',
        start: '2026-06-20T09:00:00Z',
        end: '2026-06-20T10:15:00Z',
        description: 'Implementation follow-up',
        billable: false,
      },
    })

    await (await getIntegrationAction('clockify', 'start_timer'))!.run({
      auth: 'clockify-key',
      propsValue: {
        workspaceId: 'workspace-1',
        start: '2026-06-20T10:15:00Z',
        description: 'Follow-up',
        projectId: 'project-1',
      },
    })

    await (await getIntegrationAction('clockify', 'stop_timer'))!.run({
      auth: 'clockify-key',
      propsValue: {
        workspaceId: 'workspace-1',
        userId: 'user-1',
        end: '2026-06-20T11:00:00Z',
      },
    })

    expect(requests.map(request => `${request.init?.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/v1/workspaces/workspace-1/projects/project-1/tasks',
      'POST /api/v1/workspaces/workspace-1/time-entries',
      'PUT /api/v1/workspaces/workspace-1/time-entries/entry-1',
      'POST /api/v1/workspaces/workspace-1/time-entries',
      'PATCH /api/v1/workspaces/workspace-1/user/user-1/time-entries',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      name: 'QA pass',
      assigneeIds: ['user-1'],
      estimate: 'PT1H',
      status: 'ACTIVE',
    })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      start: '2026-06-20T09:00:00Z',
      end: '2026-06-20T10:00:00Z',
      billable: true,
      description: 'Implementation',
      projectId: 'project-1',
      taskId: 'task-1',
      tagIds: ['tag-1'],
      type: 'REGULAR',
    })
    expect(JSON.parse(String(requests[2].init?.body))).toEqual({
      start: '2026-06-20T09:00:00Z',
      end: '2026-06-20T10:15:00Z',
      billable: false,
      description: 'Implementation follow-up',
    })
    expect(JSON.parse(String(requests[3].init?.body))).toEqual({
      start: '2026-06-20T10:15:00Z',
      description: 'Follow-up',
      projectId: 'project-1',
    })
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({ end: '2026-06-20T11:00:00Z' })
  })

  it('filters parsed webhook payloads and marks signature verification as not performed', async () => {
    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('clockify', 'webhook_event_received')

    await trigger!.onEnable!({
      propsValue: {},
      webhookUrl: 'https://hooks.weavz.test/clockify',
      store: contextStore,
    } as any)
    expect(store.get('webhookUrl')).toBe('https://hooks.weavz.test/clockify')

    await expect(trigger!.run({
      propsValue: { webhookEvent: 'NEW_TASK' },
      payload: { body: { webhookEvent: 'NEW_TIMER_STARTED', sourceId: 'time-1' } },
    } as any)).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: {
        webhookEvent: 'NEW_TIMER_STARTED',
        sourceId: 'time-1',
        workspaceId: 'workspace-1',
        userId: 'user-1',
      },
      payload: {
        body: {
          webhookEvent: 'NEW_TIMER_STARTED',
          sourceId: 'time-1',
          workspaceId: 'workspace-1',
          userId: 'user-1',
          timestamp: '2026-06-20T12:00:00Z',
          timeEntry: { id: 'time-1', description: 'Customer call' },
        },
      },
    } as any)).resolves.toEqual([{
      webhookEvent: 'NEW_TIMER_STARTED',
      sourceId: 'time-1',
      workspaceId: 'workspace-1',
      userId: 'user-1',
      timestamp: '2026-06-20T12:00:00Z',
      timeEntry: { id: 'time-1', description: 'Customer call' },
      _dedupe_key: 'clockify:NEW_TIMER_STARTED:time-1:2026-06-20T12:00:00Z',
      _signature_verification: 'not_performed_parsed_payload',
    }])

    await trigger!.onDisable!({ propsValue: {}, store: contextStore } as any)
    expect(store.has('webhookUrl')).toBe(false)
  })

  it('auto-registers and removes Clockify webhooks', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      if (init?.method === 'POST') return jsonResponse({ id: 'webhook-1', authToken: 'clockify-webhook-token' }, { status: 201 })
      return new Response(null, { status: 204 })
    }) as typeof fetch

    const { store, contextStore } = storeContext()
    const trigger = await getIntegrationTrigger('clockify', 'new_time_entry')

    await trigger!.onEnable!({
      auth: { props: { apiKey: 'clockify-key' } },
      store: contextStore,
      webhookUrl: 'https://hooks.weavz.test/clockify',
      propsValue: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
      },
    } as any)

    expect(requests[0].url).toBe('https://api.clockify.me/api/v1/workspaces/workspace-1/webhooks')
    expect(new Headers(requests[0].init?.headers).get('X-Api-Key')).toBe('clockify-key')
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      name: 'Weavz New Time Entry',
      url: 'https://hooks.weavz.test/clockify',
      webhookEvent: 'NEW_TIME_ENTRY',
      triggerSourceType: 'PROJECT_ID',
      triggerSource: ['project-1'],
    })
    expect(store.get('clockifyNewTimeEntryWebhookId')).toBe('webhook-1')
    expect(store.get('clockifyNewTimeEntryWebhookToken')).toBe('clockify-webhook-token')

    await expect(trigger!.run({
      store: contextStore,
      propsValue: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
      },
      payload: {
        headers: { 'x-clockify-webhook-token': 'clockify-webhook-token' },
        body: {
          webhookEvent: 'NEW_TIME_ENTRY',
          sourceId: 'project-1',
          workspaceId: 'workspace-1',
          timestamp: '2026-06-20T12:00:00Z',
          timeEntry: { id: 'time-1' },
        },
      },
    } as any)).resolves.toEqual([{
      webhookEvent: 'NEW_TIME_ENTRY',
      sourceId: 'project-1',
      workspaceId: 'workspace-1',
      timestamp: '2026-06-20T12:00:00Z',
      timeEntry: { id: 'time-1' },
      _dedupe_key: 'clockify:NEW_TIME_ENTRY:project-1:2026-06-20T12:00:00Z',
      _clockify_token_verified: true,
    }])

    await trigger!.onDisable!({
      auth: { props: { apiKey: 'clockify-key' } },
      store: contextStore,
      propsValue: { workspaceId: 'workspace-1' },
    } as any)

    expect(requests[1].url).toBe('https://api.clockify.me/api/v1/workspaces/workspace-1/webhooks/webhook-1')
    expect(requests[1].init?.method).toBe('DELETE')
    expect(store.has('clockifyNewTimeEntryWebhookId')).toBe(false)
    expect(store.has('clockifyNewTimeEntryWebhookToken')).toBe(false)
  })

  it('surfaces provider error details', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ message: 'Too many requests' }, { status: 429 })) as typeof fetch

    const action = await getIntegrationAction('clockify', 'list_tags')
    await expect(action!.run({
      auth: { apiKey: 'clockify-key' },
      propsValue: { workspaceId: 'workspace-1' },
    })).rejects.toThrow('Clockify API error (429): Too many requests')
  })

  it('keeps the embedded source bounded and Cloudflare-compatible', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/clockify/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toMatch(/\bprocess\b/)
    expect(source).not.toMatch(/custom_api_call/)
    expect(source).not.toMatch(/client_id|client_secret|clientId|clientSecret/)
  })
})
