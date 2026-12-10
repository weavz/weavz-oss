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
import { descript } from '../../../packages/core/src/integrations/descript'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function textResponse(data: string, contentType = 'text/plain', init: ResponseInit = {}) {
  return new Response(data, {
    ...init,
    headers: { 'Content-Type': contentType, ...(init.headers as Record<string, string> | undefined) },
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

describe('Descript embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ descript })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ descript })
  })

  it('registers source-gated Descript API coverage', async () => {
    const metadata = await getIntegrationMetadata('descript')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Descript')
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
    expect(Object.keys(metadata!.actions)).toEqual([
      'import_media',
      'upload_direct_media_file',
      'agent_edit',
      'publish_project',
      'export_transcript',
      'list_jobs',
      'get_job',
      'cancel_job',
      'list_projects',
      'get_project',
      'check_status',
      'create_edit_in_descript_import_url',
      'get_published_project_metadata',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'job_callback_received',
      'job_status_changed',
      'project_updated',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.descript).toMatchObject({ tier: 'embedded', packageName: './descript/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/descript/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@descript/platform-cli')
  })

  it('starts import, agent, and publish jobs against official v1 endpoints', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ job_id: 'job-1', project_id: 'project-1', project_url: 'https://web.descript.com/project-1' }, { status: 201 })
    }) as typeof fetch

    await expect((await getIntegrationAction('descript', 'import_media'))!.run({
      auth: 'descript-token',
      propsValue: {
        request: {
          project_name: 'Marketing Video',
          add_media: { 'demo.mp4': { url: 'https://example.com/demo.mp4' } },
          callback_url: 'https://hooks.weavz.test/descript',
        },
      },
    })).resolves.toMatchObject({ job_id: 'job-1' })

    await expect((await getIntegrationAction('descript', 'agent_edit'))!.run({
      auth: { secret_text: 'descript-token' },
      propsValue: {
        projectId: 'project-1',
        compositionId: 'comp-1',
        prompt: 'Add Studio Sound and captions',
        callbackUrl: 'https://hooks.weavz.test/descript',
      },
    })).resolves.toMatchObject({ job_id: 'job-1' })

    await expect((await getIntegrationAction('descript', 'publish_project'))!.run({
      auth: { props: { secret_text: 'descript-token' } },
      propsValue: {
        projectId: 'project-1',
        compositionId: 'comp-1',
        mediaType: 'Video',
        resolution: '1080p',
      },
    })).resolves.toMatchObject({ job_id: 'job-1' })

    expect(requests.map(request => `${request.init?.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /v1/jobs/import/project_media',
      'POST /v1/jobs/agent',
      'POST /v1/jobs/publish',
    ])
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer descript-token')
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      project_id: 'project-1',
      composition_id: 'comp-1',
      prompt: 'Add Studio Sound and captions',
      callback_url: 'https://hooks.weavz.test/descript',
    })
  })

  it('uploads direct media files to signed upload URLs without Descript auth headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return textResponse('', 'text/plain', { status: 200 })
    }) as typeof fetch

    const action = await getIntegrationAction('descript', 'upload_direct_media_file')
    const result = await action!.run({
      auth: 'ignored-token',
      propsValue: {
        uploadUrl: 'https://storage.googleapis.com/descript-upload',
        file: {
          filename: 'recording.mp4',
          mimeType: 'video/mp4',
          data: new Uint8Array([1, 2, 3]),
        },
      },
    })

    expect(result).toMatchObject({ success: true, status: 200, fileName: 'recording.mp4', contentType: 'video/mp4' })
    expect(requestUrl).toBe('https://storage.googleapis.com/descript-upload')
    expect(requestInit?.method).toBe('PUT')
    expect(new Headers(requestInit?.headers).get('authorization')).toBeNull()
    expect(requestInit?.body).toBeInstanceOf(Blob)
  })

  it('exports transcripts to the file service and keeps the composition header', async () => {
    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    globalThis.fetch = vi.fn(async () => textResponse('Speaker 1: Hello', 'text/markdown', {
      headers: { 'X-Composition-Id': 'comp-1' },
    })) as typeof fetch

    const action = await getIntegrationAction('descript', 'export_transcript')
    const result = await action!.run({
      auth: 'descript-token',
      propsValue: {
        projectId: 'project-1',
        compositionId: 'comp-1',
        format: 'markdown',
        includeSpeakerLabels: 'changes',
      },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/files/descript-transcript.md'
        },
      },
    } as any)

    expect(result).toEqual({
      file: 'https://weavz.test/files/descript-transcript.md',
      compositionId: 'comp-1',
      contentType: 'text/markdown',
    })
    expect(writes).toHaveLength(1)
    expect(writes[0].fileName).toBe('descript-transcript.md')
    expect(new TextDecoder().decode(writes[0].data)).toBe('Speaker 1: Hello')
  })

  it('lists projects and safely injects authorization for custom API calls', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ data: [{ id: 'project-1', name: 'Marketing Video' }], pagination: {} })
    }) as typeof fetch

    const listProjects = await getIntegrationAction('descript', 'list_projects')
    await expect(listProjects!.run({
      auth: 'descript-token',
      propsValue: {
        name: 'marketing',
        folderPath: 'Clients/Acme',
        sort: 'updated_at',
        direction: 'desc',
        limit: 25,
      },
    })).resolves.toEqual({ data: [{ id: 'project-1', name: 'Marketing Video' }], pagination: {} })

    const custom = await getIntegrationAction('descript', 'custom_api_call')
    await expect(custom!.run({
      auth: 'descript-token',
      propsValue: {
        url: '/projects',
        method: 'GET',
        headers: { Authorization: 'Bearer caller-token' },
        queryParams: { limit: 1 },
      },
    })).resolves.toMatchObject({ status: 200, body: { data: [{ id: 'project-1', name: 'Marketing Video' }], pagination: {} } })

    expect(new URL(requests[0].url).searchParams.get('folder_path')).toBe('Clients/Acme')
    expect(new URL(requests[0].url).searchParams.get('sort')).toBe('updated_at')
    expect(new URL(requests[1].url).searchParams.get('limit')).toBe('1')
    expect(new Headers(requests[1].init?.headers).get('authorization')).toBe('Bearer descript-token')
  })

  it('receives job callbacks with optional shared secret filtering', async () => {
    const trigger = await getIntegrationTrigger('descript', 'job_callback_received')
    const body = {
      job_id: 'job-1',
      job_type: 'agent',
      job_state: 'stopped',
      project_id: 'project-1',
      stopped_at: '2026-06-08T10:00:00Z',
      result: { status: 'success' },
    }

    await expect(trigger!.run({
      propsValue: { sharedSecret: 'secret', requireSharedSecret: true },
      payload: { body, query: { secret: 'wrong' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { sharedSecret: 'secret', requireSharedSecret: true, jobTypes: ['agent'], jobStates: ['stopped'], projectId: 'project-1' },
      payload: { body, query: { secret: 'secret' } },
    })).resolves.toEqual([{
      ...body,
      _dedupe_key: 'descript:callback:job-1:stopped:2026-06-08T10:00:00Z',
      _shared_secret_verified: true,
    }])
  })

  it('polls job and project changes only after the initial baseline', async () => {
    const responses = [
      { data: [{ job_id: 'job-1', job_type: 'agent', job_state: 'running', created_at: '2026-06-08T09:00:00Z' }], pagination: {} },
      { data: [{ job_id: 'job-1', job_type: 'agent', job_state: 'stopped', stopped_at: '2026-06-08T10:00:00Z', result: { status: 'success' } }], pagination: {} },
      { data: [{ id: 'project-1', name: 'Marketing Video', updated_at: '2026-06-08T09:00:00Z' }], pagination: {} },
      { data: [{ id: 'project-1', name: 'Marketing Video v2', updated_at: '2026-06-08T11:00:00Z' }], pagination: {} },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? { data: [], pagination: {} })) as typeof fetch

    const jobStore = storeContext()
    const jobTrigger = await getIntegrationTrigger('descript', 'job_status_changed')
    await expect(jobTrigger!.run({
      auth: 'descript-token',
      propsValue: { type: 'agent', limit: 10 },
      store: jobStore.contextStore,
    })).resolves.toEqual([])
    await expect(jobTrigger!.run({
      auth: 'descript-token',
      propsValue: { type: 'agent', limit: 10 },
      store: jobStore.contextStore,
    })).resolves.toEqual([{
      job_id: 'job-1',
      job_type: 'agent',
      job_state: 'stopped',
      stopped_at: '2026-06-08T10:00:00Z',
      result: { status: 'success' },
      _dedupe_key: 'descript:job:job-1:stopped:2026-06-08T10:00:00Z',
    }])

    const projectStore = storeContext()
    const projectTrigger = await getIntegrationTrigger('descript', 'project_updated')
    await expect(projectTrigger!.run({
      auth: 'descript-token',
      propsValue: { limit: 10 },
      store: projectStore.contextStore,
    })).resolves.toEqual([])
    await expect(projectTrigger!.run({
      auth: 'descript-token',
      propsValue: { limit: 10 },
      store: projectStore.contextStore,
    })).resolves.toEqual([{
      id: 'project-1',
      name: 'Marketing Video v2',
      updated_at: '2026-06-08T11:00:00Z',
      _dedupe_key: 'descript:project:project-1::2026-06-08T11:00:00Z',
    }])
  })
})
