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
import { figma } from '../../../packages/core/src/integrations/figma'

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

describe('Figma embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ figma })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ figma })
  })

  it('registers source-gated Figma REST, variables, dev resources, and webhook coverage', async () => {
    const metadata = await getIntegrationMetadata('figma')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Figma')
    expect(metadata!.auth?.type).toContain('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_me',
      'get_file',
      'get_file_outline',
      'get_node_design_context',
      'get_file_metadata',
      'get_file_nodes',
      'render_images',
      'list_image_fills',
      'list_comments',
      'post_comment',
      'delete_comment',
      'list_comment_reactions',
      'add_comment_reaction',
      'delete_comment_reaction',
      'list_versions',
      'list_file_components',
      'list_file_component_sets',
      'list_file_styles',
      'get_component',
      'get_component_set',
      'get_style',
      'list_team_projects',
      'list_project_files',
      'list_team_components',
      'list_team_component_sets',
      'list_team_styles',
      'get_local_variables',
      'get_published_variables',
      'update_variables',
      'list_dev_resources',
      'create_dev_resources',
      'update_dev_resources',
      'delete_dev_resource',
      'list_webhooks',
      'get_webhook',
      'create_webhook',
      'update_webhook',
      'delete_webhook',
      'list_webhook_requests',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'webhook_received',
      'file_updated',
      'file_commented',
      'library_published',
      'dev_mode_status_changed',
      'file_metadata_changed',
      'file_version_created',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.figma).toMatchObject({ tier: 'embedded', packageName: './figma/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/figma/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@activepieces/piece-figma')
  })

  it('uses official file, node, image, component, project, and variable paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await expect((await getIntegrationAction('figma', 'get_file'))!.run({
      auth: { access_token: 'figma-token' },
      propsValue: {
        fileKey: 'file-1',
        ids: ['1:2', '1:3'],
        depth: 1,
        branch_data: true,
      },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('figma', 'render_images'))!.run({
      auth: { props: { access_token: 'figma-token' } },
      propsValue: { fileKey: 'file-1', ids: '1:2', format: 'svg', scale: 2 },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('figma', 'list_team_components'))!.run({
      auth: { secret_text: 'figma-token' },
      propsValue: { teamId: 'team-1', page_size: 10, after: 'cursor-1' },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('figma', 'get_local_variables'))!.run({
      auth: 'figma-token',
      propsValue: { fileKey: 'file-1' },
    })).resolves.toEqual({ ok: true })

    const paths = requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)
    expect(paths).toEqual([
      'GET /v1/files/file-1',
      'GET /v1/images/file-1',
      'GET /v1/teams/team-1/components',
      'GET /v1/files/file-1/variables/local',
    ])
    const fileUrl = new URL(requests[0].url)
    expect(fileUrl.searchParams.get('ids')).toBe('1:2,1:3')
    expect(fileUrl.searchParams.get('depth')).toBe('1')
    expect(fileUrl.searchParams.get('branch_data')).toBe('true')
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer figma-token')
  })

  it('posts comments, updates variables, manages dev resources, and creates webhooks', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, id: 'webhook-1' })
    }) as typeof fetch

    await expect((await getIntegrationAction('figma', 'post_comment'))!.run({
      auth: 'figma-token',
      propsValue: { fileKey: 'file-1', message: 'Ready for dev', clientMeta: { node_id: ['1:2'] } },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('figma', 'update_variables'))!.run({
      auth: 'figma-token',
      propsValue: { fileKey: 'file-1', payload: { variables: [{ action: 'UPDATE', id: 'var-1', name: 'Color/Brand' }] } },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('figma', 'create_dev_resources'))!.run({
      auth: 'figma-token',
      propsValue: {
        devResources: [
          { file_key: 'file-1', node_id: '1:2', name: 'Issue DEV-1', url: 'https://tracker.test/DEV-1' },
        ],
      },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('figma', 'create_webhook'))!.run({
      auth: 'figma-token',
      propsValue: {
        event_type: 'FILE_UPDATE',
        context: 'file',
        context_id: 'file-1',
        endpoint: 'https://hooks.weavz.test/figma',
        passcode: 'passcode-1',
        description: 'Weavz file updates',
      },
    })).resolves.toMatchObject({ id: 'webhook-1' })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /v1/files/file-1/comments',
      'POST /v1/files/file-1/variables',
      'POST /v1/dev_resources',
      'POST /v2/webhooks',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({
      message: 'Ready for dev',
      client_meta: { node_id: ['1:2'] },
    })
    expect(JSON.parse(String(requests[2].init?.body))).toEqual({
      dev_resources: [
        { file_key: 'file-1', node_id: '1:2', name: 'Issue DEV-1', url: 'https://tracker.test/DEV-1' },
      ],
    })
    expect(JSON.parse(String(requests[3].init?.body))).toEqual({
      event_type: 'FILE_UPDATE',
      context: 'file',
      context_id: 'file-1',
      endpoint: 'https://hooks.weavz.test/figma',
      passcode: 'passcode-1',
      description: 'Weavz file updates',
    })
  })

  it('receives Webhooks V2 events with passcode filtering', async () => {
    const trigger = await getIntegrationTrigger('figma', 'webhook_received')
    const context = {
      propsValue: {
        eventTypes: ['FILE_UPDATE'],
        passcode: 'passcode-1',
        requirePasscode: true,
        fileKey: 'file-1',
      },
      payload: {
        body: {
          event_type: 'FILE_UPDATE',
          file_key: 'file-1',
          file_name: 'Design System',
          passcode: 'passcode-1',
          timestamp: '2026-06-08T10:00:00Z',
          webhook_id: '22',
        },
      },
      store: storeContext().contextStore,
      webhookUrl: 'https://hooks.weavz.test/figma',
    }

    await expect(trigger!.run({ ...context, payload: { body: { ...context.payload.body, passcode: 'bad' } } } as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        event_type: 'FILE_UPDATE',
        file_key: 'file-1',
        file_name: 'Design System',
        passcode: 'passcode-1',
        timestamp: '2026-06-08T10:00:00Z',
        webhook_id: '22',
        _dedupe_key: '22:file-1:2026-06-08T10:00:00Z',
        _passcode_verified: true,
      },
    ])
  })

  it('polls file metadata and versions after an initial baseline', async () => {
    const responses = [
      jsonResponse({ file: { name: 'Design System', last_touched_at: '2026-06-08T10:00:00Z' } }),
      jsonResponse({ file: { name: 'Design System', last_touched_at: '2026-06-08T10:05:00Z' } }),
      jsonResponse({ versions: [{ id: 'version-1', created_at: '2026-06-08T10:00:00Z' }] }),
      jsonResponse({ versions: [{ id: 'version-2', created_at: '2026-06-08T10:05:00Z' }] }),
    ]
    globalThis.fetch = vi.fn(async () => responses.shift() ?? jsonResponse({})) as typeof fetch

    const metadataTrigger = await getIntegrationTrigger('figma', 'file_metadata_changed')
    const metadataStore = storeContext().contextStore
    const metadataContext = { auth: 'figma-token', propsValue: { fileKey: 'file-1' }, store: metadataStore }

    await expect(metadataTrigger!.run(metadataContext as any)).resolves.toEqual([])
    await expect(metadataTrigger!.run(metadataContext as any)).resolves.toEqual([
      {
        file: { name: 'Design System', last_touched_at: '2026-06-08T10:05:00Z' },
        _dedupe_key: 'figma:fileMetadataMarker:2026-06-08T10:05:00Z',
      },
    ])

    const versionTrigger = await getIntegrationTrigger('figma', 'file_version_created')
    const versionStore = storeContext().contextStore
    const versionContext = { auth: 'figma-token', propsValue: { fileKey: 'file-1' }, store: versionStore }

    await expect(versionTrigger!.run(versionContext as any)).resolves.toEqual([])
    await expect(versionTrigger!.run(versionContext as any)).resolves.toEqual([
      {
        versions: [{ id: 'version-2', created_at: '2026-06-08T10:05:00Z' }],
        _dedupe_key: 'figma:fileVersionMarker:version-2',
      },
    ])
  })
})
