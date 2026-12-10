import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { atlassian } from '../../../packages/core/src/integrations/atlassian'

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

describe('Atlassian embedded aggregate integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ atlassian })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ atlassian })
  })

  it('registers REST-first Jira and Confluence aggregate coverage', async () => {
    const metadata = await getIntegrationMetadata('atlassian')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Atlassian')
    expect(metadata!.auth?.type).toContain('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual([
      'jira_list_sites',
      'jira_list_projects',
      'jira_get_project',
      'jira_list_issue_types',
      'jira_get_create_metadata',
      'jira_search_issues_jql',
      'jira_get_issue',
      'jira_create_issue',
      'jira_update_issue',
      'jira_list_transitions',
      'jira_transition_issue',
      'jira_assign_issue',
      'jira_list_comments',
      'jira_add_comment',
      'jira_update_comment',
      'jira_add_attachment',
      'jira_get_attachment',
      'jira_link_issues',
      'jira_add_watcher',
      'jira_find_user',
      'jira_create_webhook',
      'jira_refresh_webhooks',
      'jira_delete_webhooks',
      'confluence_list_spaces',
      'confluence_list_pages',
      'confluence_get_page',
      'confluence_search_cql',
      'confluence_create_page',
      'confluence_update_page',
      'confluence_upsert_page_by_title',
      'confluence_append_page_section',
      'confluence_list_comments',
      'confluence_add_footer_comment',
      'confluence_update_comment',
      'confluence_list_attachments',
      'confluence_upload_attachment',
      'confluence_download_attachment',
      'confluence_get_children',
      'confluence_get_ancestors',
      'confluence_add_label',
      'get_next_page',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'jira_issue_webhook',
      'jira_issues_changed',
      'confluence_pages_changed',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.atlassian).toMatchObject({ tier: 'embedded', packageName: './atlassian/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/atlassian/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('form-data')
  })

  it('uses official Atlassian OAuth, Jira v3, and Confluence v2/v1 paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, values: [], results: [] })
    }) as typeof fetch

    await expect((await getIntegrationAction('atlassian', 'jira_list_sites'))!.run({
      auth: { access_token: 'atl-token' },
      propsValue: {},
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('atlassian', 'jira_search_issues_jql'))!.run({
      auth: { props: { access_token: 'atl-token' } },
      propsValue: { cloudId: 'cloud-1', jql: 'project = PROJ ORDER BY updated DESC', fields: 'summary,status', maxResults: 25 },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('atlassian', 'jira_create_issue'))!.run({
      auth: { secret_text: 'atl-token' },
      propsValue: {
        cloudId: 'cloud-1',
        projectIdOrKey: 'PROJ',
        issueTypeIdOrName: 'Task',
        summary: 'REST-first connector',
        description: 'Ship aggregate coverage',
        descriptionMode: 'plain_text',
      },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('atlassian', 'confluence_search_cql'))!.run({
      auth: 'atl-token',
      propsValue: { cloudId: 'cloud-1', cql: 'type=page AND text~"roadmap"', limit: 10 },
    } as any)).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('atlassian', 'confluence_create_page'))!.run({
      auth: 'atl-token',
      propsValue: { cloudId: 'cloud-1', spaceId: 'SPACE', title: 'Roadmap', body: '# Plan', bodyMode: 'markdown' },
    } as any)).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /oauth/token/accessible-resources',
      'POST /ex/jira/cloud-1/rest/api/3/search/jql',
      'POST /ex/jira/cloud-1/rest/api/3/issue',
      'GET /ex/confluence/cloud-1/wiki/rest/api/content/search',
      'POST /ex/confluence/cloud-1/wiki/api/v2/pages',
    ])
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer atl-token')
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      jql: 'project = PROJ ORDER BY updated DESC',
      fields: ['summary', 'status'],
      maxResults: 25,
    })
    expect(JSON.parse(String(requests[2].init?.body))).toEqual({
      fields: {
        project: { key: 'PROJ' },
        issuetype: { name: 'Task' },
        summary: 'REST-first connector',
        description: {
          type: 'doc',
          version: 1,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ship aggregate coverage' }] }],
        },
      },
    })
    expect(new URL(requests[3].url).searchParams.get('cql')).toBe('type=page AND text~"roadmap"')
    expect(JSON.parse(String(requests[4].init?.body))).toEqual({
      spaceId: 'SPACE',
      status: 'current',
      title: 'Roadmap',
      body: { representation: 'storage', value: '<h1>Plan</h1>' },
    })
  })

  it('uploads Jira and Confluence attachments with Worker-safe multipart bodies', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse([{ id: 'att-1' }])
    }) as typeof fetch

    const file = { filename: 'plan.txt', mimeType: 'text/plain', data: new Uint8Array([112, 108, 97, 110]) }

    await expect((await getIntegrationAction('atlassian', 'jira_add_attachment'))!.run({
      auth: 'atl-token',
      propsValue: { cloudId: 'cloud-1', issueIdOrKey: 'PROJ-1', file },
    } as any)).resolves.toEqual([{ id: 'att-1' }])

    await expect((await getIntegrationAction('atlassian', 'confluence_upload_attachment'))!.run({
      auth: 'atl-token',
      propsValue: { cloudId: 'cloud-1', pageId: '123', file, comment: 'Roadmap source' },
    } as any)).resolves.toEqual([{ id: 'att-1' }])

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /ex/jira/cloud-1/rest/api/3/issue/PROJ-1/attachments',
      'POST /ex/confluence/cloud-1/wiki/rest/api/content/123/child/attachment',
    ])
    expect(requests[0].init?.body).toBeInstanceOf(FormData)
    expect(requests[1].init?.body).toBeInstanceOf(FormData)
    expect(new Headers(requests[0].init?.headers).get('x-atlassian-token')).toBe('no-check')
    expect(new Headers(requests[1].init?.headers).get('x-atlassian-token')).toBe('no-check')
    expect(new Headers(requests[0].init?.headers).get('content-type')).toBeNull()
  })

  it('registers, receives, and deletes Jira dynamic webhooks', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ webhookRegistrationResult: [{ createdWebhookId: 123 }] })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('atlassian', 'jira_issue_webhook')
    const store = storeContext()
    const context = {
      auth: 'atl-token',
      propsValue: {
        cloudId: 'cloud-1',
        events: ['jira:issue_updated'],
        jqlFilter: 'project = PROJ',
        sharedSecret: 'hook-secret',
        requireSharedSecret: true,
      },
      payload: {
        headers: { 'x-weavz-secret': 'hook-secret' },
        body: {
          webhookEvent: 'jira:issue_updated',
          timestamp: 1780912800000,
          issue: { key: 'PROJ-1', fields: { updated: '2026-06-08T10:00:00.000+0000' } },
        },
      },
      store: store.contextStore,
      webhookUrl: 'https://hooks.weavz.test/atlassian',
    }

    await trigger!.onEnable?.(context as any)
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        webhookEvent: 'jira:issue_updated',
        timestamp: 1780912800000,
        issue: { key: 'PROJ-1', fields: { updated: '2026-06-08T10:00:00.000+0000' } },
        _dedupe_key: 'atlassian:jira:issue_updated:PROJ-1:1780912800000',
        _shared_secret_verified: true,
      },
    ])
    await expect(trigger!.run({ ...context, payload: { body: context.payload.body } } as any)).resolves.toEqual([])
    await trigger!.onDisable?.(context as any)

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /ex/jira/cloud-1/rest/api/3/webhook',
      'DELETE /ex/jira/cloud-1/rest/api/3/webhook',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      url: 'https://hooks.weavz.test/atlassian',
      webhooks: [{ events: ['jira:issue_updated'], jqlFilter: 'project = PROJ' }],
    })
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ webhookIds: [123] })
  })

  it('polls Jira issues and Confluence pages after an initial baseline', async () => {
    const responses = [
      jsonResponse({ issues: [{ id: '10001', key: 'PROJ-1', fields: { updated: '2026-06-08T10:00:00.000+0000' } }] }),
      jsonResponse({ issues: [{ id: '10001', key: 'PROJ-1', fields: { updated: '2026-06-08T10:10:00.000+0000' } }] }),
      jsonResponse({ results: [{ id: '20001', title: 'Roadmap', version: { number: 1 } }] }),
      jsonResponse({ results: [{ id: '20001', title: 'Roadmap', version: { number: 2 } }] }),
    ]
    const requests: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      return responses.shift() ?? jsonResponse({})
    }) as typeof fetch

    const jiraTrigger = await getIntegrationTrigger('atlassian', 'jira_issues_changed')
    const jiraContext = { auth: 'atl-token', propsValue: { cloudId: 'cloud-1', jql: 'project = PROJ ORDER BY updated DESC', maxResults: 5 }, store: storeContext().contextStore }
    await expect(jiraTrigger!.run(jiraContext as any)).resolves.toEqual([])
    await expect(jiraTrigger!.run(jiraContext as any)).resolves.toEqual([
      {
        id: '10001',
        key: 'PROJ-1',
        fields: { updated: '2026-06-08T10:10:00.000+0000' },
        _dedupe_key: 'jira:issue:10001:2026-06-08T10:10:00.000+0000',
      },
    ])

    const confluenceTrigger = await getIntegrationTrigger('atlassian', 'confluence_pages_changed')
    const confluenceContext = { auth: 'atl-token', propsValue: { cloudId: 'cloud-1', cql: 'type=page order by lastmodified desc', limit: 5 }, store: storeContext().contextStore }
    await expect(confluenceTrigger!.run(confluenceContext as any)).resolves.toEqual([])
    await expect(confluenceTrigger!.run(confluenceContext as any)).resolves.toEqual([
      {
        id: '20001',
        title: 'Roadmap',
        version: { number: 2 },
        _dedupe_key: 'confluence:page:20001:2',
      },
    ])

    expect(new URL(requests[0]).pathname).toBe('/ex/jira/cloud-1/rest/api/3/search/jql')
    expect(new URL(requests[2]).pathname).toBe('/ex/confluence/cloud-1/wiki/rest/api/content/search')
  })
})
