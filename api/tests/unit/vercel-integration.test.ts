import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { vercel } from '../../../packages/core/src/integrations/vercel'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('Vercel embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ vercel })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ vercel })
  })

  it('registers expanded action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('vercel')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Vercel')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_projects',
      'get_project',
      'list_deployments',
      'create_deployment',
      'get_deployment',
      'cancel_deployment',
      'delete_deployment',
      'list_domains',
      'get_domain',
      'add_account_domain',
      'list_project_domains',
      'add_project_domain',
      'verify_project_domain',
      'list_project_env_vars',
      'create_project_env_var',
      'list_webhooks',
      'get_webhook',
      'create_webhook',
      'delete_webhook',
      'trigger_deploy_hook',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'deployment_status_changed',
      'webhook_event_received',
      'deployment_webhook_event_received',
      'project_webhook_event_received',
      'domain_webhook_event_received',
    ])
  })

  it('creates project environment variables through the Vercel Projects API', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ created: { key: 'API_URL' }, failed: [] })
    }) as typeof fetch

    const action = await getIntegrationAction('vercel', 'create_project_env_var')
    const result = await action!.run({
      auth: { secret_text: 'vercel-token' },
      propsValue: {
        idOrName: 'docs',
        key: 'API_URL',
        value: 'https://api.example.com',
        type: 'plain',
        target: ['preview', 'production'],
        gitBranch: 'main',
        comment: 'public API base URL',
        upsert: true,
        teamId: 'team_123',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ created: { key: 'API_URL' }, failed: [] })
    expect(url.origin + url.pathname).toBe('https://api.vercel.com/v10/projects/docs/env')
    expect(url.searchParams.get('upsert')).toBe('true')
    expect(url.searchParams.get('teamId')).toBe('team_123')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer vercel-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      key: 'API_URL',
      value: 'https://api.example.com',
      type: 'plain',
      target: ['preview', 'production'],
      gitBranch: 'main',
      comment: 'public API base URL',
    })
  })

  it('creates account webhooks with event and project scoping', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'account_hook_123', secret: 'secret' })
    }) as typeof fetch

    const action = await getIntegrationAction('vercel', 'create_webhook')
    const result = await action!.run({
      auth: 'vercel-token',
      propsValue: {
        url: 'https://example.com/webhook',
        events: ['deployment.ready', 'deployment.error'],
        projectIds: ['prj_123'],
        teamId: 'team_123',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ id: 'account_hook_123', secret: 'secret' })
    expect(url.origin + url.pathname).toBe('https://api.vercel.com/v1/webhooks')
    expect(url.searchParams.get('teamId')).toBe('team_123')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      url: 'https://example.com/webhook',
      events: ['deployment.ready', 'deployment.error'],
      projectIds: ['prj_123'],
    })
  })

  it('triggers deploy hook URLs without requiring Vercel auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ job: { state: 'PENDING' } })
    }) as typeof fetch

    const action = await getIntegrationAction('vercel', 'trigger_deploy_hook')
    const result = await action!.run({
      propsValue: {
        deployHookUrl: 'https://api.vercel.com/v1/integrations/deploy/prj_123/hook_123',
      },
    })

    expect(result).toEqual({ job: { state: 'PENDING' } })
    expect(requestUrl).toBe('https://api.vercel.com/v1/integrations/deploy/prj_123/hook_123')
    expect(requestInit?.method).toBe('POST')
    expect(requestInit?.headers).toBeUndefined()
  })

  it('polls deployments and emits only changes after the initial baseline', async () => {
    const responses = [
      { deployments: [{ uid: 'dpl_123', state: 'BUILDING', createdAt: 1 }] },
      { deployments: [{ uid: 'dpl_123', state: 'READY', ready: 2 }] },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch

    const store = new Map<string, unknown>()
    const context = {
      auth: 'vercel-token',
      propsValue: { projectId: 'docs', teamId: 'team_123' },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    }

    const trigger = await getIntegrationTrigger('vercel', 'deployment_status_changed')

    await expect(trigger!.run(context)).resolves.toEqual([])
    const changed = await trigger!.run(context)

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      uid: 'dpl_123',
      state: 'READY',
      previousState: 'BUILDING',
      _dedupe_key: 'dpl_123:READY:2',
    })
    expect(store.get('deploymentStates')).toEqual({ dpl_123: 'READY' })
  })

  it('filters deployment webhook events and marks signature header presence', async () => {
    const trigger = await getIntegrationTrigger('vercel', 'deployment_webhook_event_received')

    await expect(trigger!.run({
      payload: { body: { id: 'evt_1', type: 'project.created', createdAt: 1, payload: { id: 'prj_123' } }, headers: {} },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      payload: {
        body: { id: 'evt_2', type: 'deployment.ready', createdAt: 2, payload: { id: 'dpl_123' } },
        headers: { 'x-vercel-signature': 'sig' },
      },
    })).resolves.toEqual([{
      id: 'evt_2',
      type: 'deployment.ready',
      createdAt: 2,
      payload: { id: 'dpl_123' },
      _dedupe_key: 'evt_2',
      _signature_header_present: true,
    }])
  })
})
