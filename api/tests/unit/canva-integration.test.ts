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
import { canva } from '../../../packages/core/src/integrations/canva'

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

describe('Canva embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ canva })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ canva })
  })

  it('registers expanded Canva Connect API coverage', async () => {
    const metadata = await getIntegrationMetadata('canva')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Canva')
    expect(metadata!.auth?.type).toContain('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'get_user',
      'get_user_capabilities',
      'get_user_profile',
      'create_design',
      'list_designs',
      'get_design',
      'get_design_pages',
      'get_design_dataset',
      'get_design_export_formats',
      'get_design_analytics',
      'get_design_analytics_viewers',
      'get_design_analytics_views_over_time',
      'get_design_analytics_page_views',
      'get_design_analytics_links',
      'create_export_job',
      'get_export_job',
      'list_brand_templates',
      'get_brand_template',
      'get_brand_template_dataset',
      'publish_brand_template',
      'create_design_autofill_job',
      'get_design_autofill_job',
      'create_design_import_job',
      'get_design_import_job',
      'create_url_design_import_job',
      'get_url_design_import_job',
      'create_design_merge_job',
      'get_design_merge_job',
      'create_design_resize_job',
      'get_design_resize_job',
      'create_asset_upload_job',
      'get_asset_upload_job',
      'create_asset_upload_job_from_url',
      'get_asset_upload_job_from_url',
      'get_asset',
      'update_asset',
      'delete_asset',
      'create_folder',
      'get_folder',
      'update_folder',
      'delete_folder',
      'list_folder_items',
      'move_folder_item',
      'create_comment_thread',
      'create_comment_reply',
      'get_comment_thread',
      'list_comment_replies',
      'get_comment_reply',
      'get_webhook_public_keys',
      'custom_api_call',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual(expect.arrayContaining([
      'webhook_received',
      'comment_notification_received',
      'share_notification_received',
      'design_approval_notification_received',
      'folder_items_changed',
      'export_job_completed',
      'autofill_job_completed',
      'design_import_job_completed',
      'url_design_import_job_completed',
      'design_merge_job_completed',
      'design_resize_job_completed',
    ]))

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.canva).toMatchObject({ tier: 'embedded', packageName: './canva/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/canva/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('uses official design, export, brand template, autofill, folder, and comment paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, job: { id: 'job-1', status: 'in_progress' } })
    }) as typeof fetch

    await expect((await getIntegrationAction('canva', 'create_design'))!.run({
      auth: { access_token: 'canva-token' },
      propsValue: { design_type: 'presentation', title: 'Q3 Plan' },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('canva', 'create_export_job'))!.run({
      auth: { props: { access_token: 'canva-token' } },
      propsValue: { designId: 'DAG123', format: 'pdf' },
    })).resolves.toMatchObject({ job: { id: 'job-1' } })

    await expect((await getIntegrationAction('canva', 'get_brand_template_dataset'))!.run({
      auth: { secret_text: 'canva-token' },
      propsValue: { brandTemplateId: 'BT123' },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('canva', 'create_design_autofill_job'))!.run({
      auth: 'canva-token',
      propsValue: { brandTemplateId: 'BT123', title: 'Ada Certificate', data: { name: { type: 'text', text: 'Ada' } } },
    })).resolves.toMatchObject({ job: { id: 'job-1' } })

    await expect((await getIntegrationAction('canva', 'list_folder_items'))!.run({
      auth: 'canva-token',
      propsValue: { folderId: 'root', item_types: ['design', 'image'], limit: 20 },
    })).resolves.toMatchObject({ ok: true })

    await expect((await getIntegrationAction('canva', 'create_comment_thread'))!.run({
      auth: 'canva-token',
      propsValue: { designId: 'DAG123', messagePlaintext: 'Looks ready' },
    })).resolves.toMatchObject({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /rest/v1/designs',
      'POST /rest/v1/exports',
      'GET /rest/v1/brand-templates/BT123/dataset',
      'POST /rest/v1/autofills',
      'GET /rest/v1/folders/root/items',
      'POST /rest/v1/designs/DAG123/comments',
    ])
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe('Bearer canva-token')
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      design_id: 'DAG123',
      format: { type: 'pdf' },
    })
    expect(new URL(requests[4].url).searchParams.get('item_types')).toBe('design,image')
    expect(JSON.parse(String(requests[5].init?.body))).toEqual({ message_plaintext: 'Looks ready' })
  })

  it('uploads assets through octet-stream and URL upload jobs', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ job: { id: 'upload-1', status: 'in_progress' } })
    }) as typeof fetch

    await expect((await getIntegrationAction('canva', 'create_asset_upload_job'))!.run({
      auth: 'canva-token',
      propsValue: {
        name: 'Campaign Image',
        file: { filename: 'campaign.png', mimeType: 'image/png', data: new Uint8Array([1, 2, 3]) },
      },
    })).resolves.toMatchObject({ job: { id: 'upload-1' } })

    await expect((await getIntegrationAction('canva', 'create_asset_upload_job_from_url'))!.run({
      auth: 'canva-token',
      propsValue: { url: 'https://cdn.example.com/campaign.png', name: 'Campaign Image', tags: ['campaign'] },
    })).resolves.toMatchObject({ job: { id: 'upload-1' } })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /rest/v1/asset-uploads',
      'POST /rest/v1/url-asset-uploads',
    ])
    expect(new Headers(requests[0].init?.headers).get('content-type')).toBe('application/octet-stream')
    expect(new Headers(requests[0].init?.headers).get('asset-upload-metadata')).toBe(JSON.stringify({ name_base64: 'Q2FtcGFpZ24gSW1hZ2U=' }))
    expect(requests[0].init?.body).toBeInstanceOf(Uint8Array)
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({
      url: 'https://cdn.example.com/campaign.png',
      name: 'Campaign Image',
      tags: ['campaign'],
    })
  })

  it('receives outgoing webhook notifications with optional shared-secret checking', async () => {
    const trigger = await getIntegrationTrigger('canva', 'webhook_received')
    const context = {
      propsValue: {
        types: ['comment'],
        sharedSecret: 'hook-secret',
        requireSharedSecret: true,
      },
      payload: {
        headers: { 'x-weavz-secret': 'hook-secret' },
        body: {
          type: 'comment',
          created_at: 1764560000,
          payload: { design_id: 'DAG123', comment_id: 'comment-1' },
        },
      },
      store: storeContext().contextStore,
      webhookUrl: 'https://hooks.weavz.test/canva',
    }

    await expect(trigger!.run({ ...context, payload: { body: context.payload.body } } as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        type: 'comment',
        created_at: 1764560000,
        payload: { design_id: 'DAG123', comment_id: 'comment-1' },
        _dedupe_key: 'canva:comment:DAG123:1764560000',
        _shared_secret_verified: true,
      },
    ])
  })

  it('polls folder items and async jobs after the initial baseline', async () => {
    const responses = [
      jsonResponse({ items: [{ type: 'design', design: { id: 'DAG123', updated_at: 1764560000 } }] }),
      jsonResponse({ items: [{ type: 'design', design: { id: 'DAG123', updated_at: 1764560300 } }] }),
      jsonResponse({ job: { id: 'export-1', status: 'in_progress' } }),
      jsonResponse({ job: { id: 'export-1', status: 'success', urls: ['https://export.canva.com/file'] } }),
      jsonResponse({ job: { id: 'autofill-1', status: 'in_progress' } }),
      jsonResponse({ job: { id: 'autofill-1', status: 'success', design: { id: 'DAG124' } } }),
    ]
    globalThis.fetch = vi.fn(async () => responses.shift() ?? jsonResponse({})) as typeof fetch

    const folderTrigger = await getIntegrationTrigger('canva', 'folder_items_changed')
    const folderContext = { auth: 'canva-token', propsValue: { folderId: 'root', limit: 50 }, store: storeContext().contextStore }
    await expect(folderTrigger!.run(folderContext as any)).resolves.toEqual([])
    await expect(folderTrigger!.run(folderContext as any)).resolves.toEqual([
      {
        type: 'design',
        design: { id: 'DAG123', updated_at: 1764560300 },
        _dedupe_key: 'canva:folder-item:DAG123:1764560300',
      },
    ])

    const exportTrigger = await getIntegrationTrigger('canva', 'export_job_completed')
    const exportContext = { auth: 'canva-token', propsValue: { exportId: 'export-1' }, store: storeContext().contextStore }
    await expect(exportTrigger!.run(exportContext as any)).resolves.toEqual([])
    await expect(exportTrigger!.run(exportContext as any)).resolves.toEqual([
      {
        job: { id: 'export-1', status: 'success', urls: ['https://export.canva.com/file'] },
        _dedupe_key: 'canva:exportJobStatus:success',
      },
    ])

    const autofillTrigger = await getIntegrationTrigger('canva', 'autofill_job_completed')
    const autofillContext = { auth: 'canva-token', propsValue: { autofillId: 'autofill-1' }, store: storeContext().contextStore }
    await expect(autofillTrigger!.run(autofillContext as any)).resolves.toEqual([])
    await expect(autofillTrigger!.run(autofillContext as any)).resolves.toEqual([
      {
        job: { id: 'autofill-1', status: 'success', design: { id: 'DAG124' } },
        _dedupe_key: 'canva:autofillJobStatus:success',
      },
    ])
  })
})
