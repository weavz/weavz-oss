import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { sentry } from '../../../packages/core/src/integrations/sentry'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('Sentry embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ sentry })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ sentry })
  })

  it('registers expanded action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('sentry')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Sentry')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_organizations',
      'list_projects',
      'list_teams',
      'list_issues',
      'get_issue',
      'update_issue',
      'resolve_issue',
      'list_events',
      'get_event',
      'list_event_attachments',
      'get_event_attachment',
      'download_event_attachment',
      'list_releases',
      'create_release',
      'create_deploy',
      'list_deploys',
      'list_release_files',
      'get_release_file',
      'upload_release_file',
      'delete_release_file',
      'bulk_update_issues',
      'bulk_delete_issues',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_or_updated_issue',
      'webhook_event_received',
      'issue_event_received',
      'alert_event_received',
    ])
  })

  it('updates issue fields through the organization-scoped Sentry API', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: '123', status: 'resolved', assignedTo: 'team:ops' })
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'update_issue')
    const result = await action!.run({
      auth: 'test-token',
      propsValue: {
        organization: 'acme',
        issueId: '123',
        status: 'resolved',
        assignedTo: 'team:ops',
        isBookmarked: true,
      },
    })

    expect(result).toEqual({ id: '123', status: 'resolved', assignedTo: 'team:ops' })
    expect(requestUrl).toBe('https://sentry.io/api/0/organizations/acme/issues/123/')
    expect(requestInit?.method).toBe('PUT')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer test-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      status: 'resolved',
      assignedTo: 'team:ops',
      isBookmarked: true,
    })
  })

  it('uses custom auth token and regional API base URL when provided', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse([{ id: 'deploy-1' }])
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'list_deploys')
    await expect(action!.run({
      auth: { props: { token: 'regional-token', apiBaseUrl: 'https://de.sentry.io' } },
      propsValue: { organization: 'acme', version: 'web@1.2.3' },
    })).resolves.toEqual([{ id: 'deploy-1' }])

    expect(requestUrl).toBe('https://de.sentry.io/api/0/organizations/acme/releases/web%401.2.3/deploys/')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer regional-token')
  })

  it('bulk updates organization issues with repeated filters and selected mutation fields', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ status: 'resolved', hasSeen: false })
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'bulk_update_issues')
    const result = await action!.run({
      auth: 'test-token',
      propsValue: {
        organization: 'acme',
        issueIds: ['101', '102'],
        projectIds: [123],
        environments: ['production'],
        filterStatus: 'unresolved',
        status: 'resolved',
        hasSeen: false,
        isBookmarked: true,
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ status: 'resolved', hasSeen: false })
    expect(url.pathname).toBe('/api/0/organizations/acme/issues/')
    expect(url.searchParams.getAll('id')).toEqual(['101', '102'])
    expect(url.searchParams.getAll('project')).toEqual(['123'])
    expect(url.searchParams.getAll('environment')).toEqual(['production'])
    expect(url.searchParams.get('status')).toBe('unresolved')
    expect(requestInit?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      status: 'resolved',
      hasSeen: false,
      isBookmarked: true,
    })
  })

  it('requires confirmation before bulk deleting issues by filter', async () => {
    const action = await getIntegrationAction('sentry', 'bulk_delete_issues')

    await expect(action!.run({
      auth: 'test-token',
      propsValue: { organization: 'acme', query: 'is:unresolved' },
    })).rejects.toThrow('Provide issue IDs')
  })

  it('bulk deletes organization issues by ID', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return new Response(null, { status: 204 })
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'bulk_delete_issues')
    const result = await action!.run({
      auth: 'test-token',
      propsValue: { organization: 'acme', issueIds: ['101', '102'] },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ success: true })
    expect(url.pathname).toBe('/api/0/organizations/acme/issues/')
    expect(url.searchParams.getAll('id')).toEqual(['101', '102'])
    expect(requestInit?.method).toBe('DELETE')
  })

  it('uploads release files with Sentry multipart form data', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: '3', name: '/static/app.js.map' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'upload_release_file')
    const result = await action!.run({
      auth: 'test-token',
      propsValue: {
        organization: 'acme',
        version: 'web@1.2.3',
        file: { filename: 'app.js.map', mimeType: 'application/json', base64: 'e30=' },
        name: '/static/app.js.map',
        dist: 'browser',
        headers: ['Content-Type:application/json'],
      },
    })

    const form = requestInit?.body as FormData
    expect(result).toEqual({ id: '3', name: '/static/app.js.map' })
    expect(requestUrl).toBe('https://sentry.io/api/0/organizations/acme/releases/web%401.2.3/files/')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('name')).toBe('/static/app.js.map')
    expect(form.get('dist')).toBe('browser')
    expect(form.getAll('header')).toEqual(['Content-Type:application/json'])
    expect(form.get('file')).toBeTruthy()
  })

  it('downloads event attachments into Weavz file storage', async () => {
    let requestUrl = ''
    let writeInput: { fileName: string; data: Uint8Array } | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requestUrl = String(input)
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename="screenshot.png"',
          'Content-Type': 'image/png',
          'Content-Length': '3',
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('sentry', 'download_event_attachment')
    const result = await action!.run({
      auth: 'test-token',
      propsValue: {
        organization: 'acme',
        project: 'web',
        eventId: '9b29bbe17e9d4ee3a6d0fe9b2e8a3b1c',
        attachmentId: '1234',
      },
      files: {
        write: vi.fn(async (params: { fileName: string; data: Uint8Array }) => {
          writeInput = params
          return 'weavz-file://screenshot'
        }),
      },
    })

    const url = new URL(requestUrl)
    expect(url.pathname).toBe('/api/0/projects/acme/web/events/9b29bbe17e9d4ee3a6d0fe9b2e8a3b1c/attachments/1234/')
    expect(url.searchParams.get('download')).toBe('1')
    expect(writeInput?.fileName).toBe('screenshot.png')
    expect(writeInput?.data).toEqual(new Uint8Array([1, 2, 3]))
    expect(result).toEqual({
      file: 'weavz-file://screenshot',
      fileName: 'screenshot.png',
      contentType: 'image/png',
      contentLength: '3',
    })
  })

  it('polls only issues updated since the previous run and adds stable dedupe keys', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse([
      {
        id: 'new',
        shortId: 'APP-2',
        title: 'New issue',
        lastSeen: '2026-06-08T10:05:00Z',
      },
      {
        id: 'old',
        shortId: 'APP-1',
        title: 'Old issue',
        lastSeen: '2026-06-08T09:30:00Z',
      },
    ])) as typeof fetch

    const store = new Map<string, unknown>([['lastPoll', '2026-06-08T10:00:00Z']])
    const trigger = await getIntegrationTrigger('sentry', 'new_or_updated_issue')
    const result = await trigger!.run({
      auth: { secret_text: 'test-token' },
      propsValue: { organization: 'acme', project: 'web' },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    })

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: 'new',
      _dedupe_key: 'new:2026-06-08T10:05:00Z',
    })
    expect(store.get('lastPoll')).toEqual(expect.any(String))
  })

  it('filters issue webhook payloads', async () => {
    const trigger = await getIntegrationTrigger('sentry', 'issue_event_received')

    await expect(trigger!.run({
      payload: { body: { resource: 'metric_alert', data: { metric_alert: { id: 'ma1' } } } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      payload: { body: { resource: 'issue', data: { issue: { id: '123' } } } },
    })).resolves.toEqual([{ resource: 'issue', data: { issue: { id: '123' } } }])
  })
})
