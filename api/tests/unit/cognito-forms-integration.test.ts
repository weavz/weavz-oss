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
import { cognitoForms } from '../../../packages/core/src/integrations/cognito-forms'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function bytesResponse(bytes: number[], contentType = 'application/pdf', init: ResponseInit = {}) {
  return new Response(new Uint8Array(bytes), {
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

describe('Cognito Forms embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'cognito-forms': cognitoForms })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'cognito-forms': cognitoForms })
  })

  it('registers source-gated Cognito Forms API coverage', async () => {
    const metadata = await getIntegrationMetadata('cognito-forms')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Cognito Forms')
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_forms',
      'get_form_schema',
      'set_public_link_availability',
      'create_entry',
      'get_entry',
      'update_entry',
      'delete_entry',
      'import_entries',
      'get_import_status',
      'upload_file',
      'get_file',
      'get_document',
      'query_odata_view',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'entry_webhook_received',
      'odata_entry_changed',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry['cognito-forms']).toMatchObject({ tier: 'embedded', packageName: './cognito-forms/index' })
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/cognito-forms/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@activepieces/piece-cognito-forms')
  })

  it('uses official REST paths for forms and entries', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await expect((await getIntegrationAction('cognito-forms', 'list_forms'))!.run({
      auth: 'cf-token',
      propsValue: {},
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('cognito-forms', 'create_entry'))!.run({
      auth: { props: { secret_text: 'cf-token' } },
      propsValue: { formId: 'form-1', entry: { Name: 'Ada Lovelace' } },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('cognito-forms', 'update_entry'))!.run({
      auth: { access_token: 'cf-token' },
      propsValue: { formId: 'form-1', entryId: 'entry-1', entry: { Status: 'Complete' } },
    })).resolves.toEqual({ ok: true })

    await expect((await getIntegrationAction('cognito-forms', 'delete_entry'))!.run({
      auth: 'cf-token',
      propsValue: { formId: 'form-1', entryId: 'entry-1' },
    })).resolves.toEqual({ ok: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /api/forms',
      'POST /api/forms/form-1/entries',
      'PATCH /api/forms/form-1/entries/entry-1',
      'DELETE /api/forms/form-1/entries/entry-1',
    ])
    expect(new Headers(requests[1].init?.headers).get('authorization')).toBe('Bearer cf-token')
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ Name: 'Ada Lovelace' })
  })

  it('handles imports, file upload, and generated document download', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      const path = new URL(String(input)).pathname
      if (path.endsWith('/documents/template-1')) return bytesResponse([1, 2, 3], 'application/pdf')
      return jsonResponse({ ok: true, importId: 'import-1', fileId: 'file-1' })
    }) as typeof fetch

    await expect((await getIntegrationAction('cognito-forms', 'import_entries'))!.run({
      auth: 'cf-token',
      propsValue: { formId: 'form-1', importPayload: { entries: [{ Name: 'Ada' }] } },
    })).resolves.toMatchObject({ importId: 'import-1' })

    await expect((await getIntegrationAction('cognito-forms', 'upload_file'))!.run({
      auth: 'cf-token',
      propsValue: {
        fieldName: 'file',
        file: {
          filename: 'contract.txt',
          mimeType: 'text/plain',
          data: new Uint8Array([4, 5, 6]),
        },
      },
    })).resolves.toMatchObject({ fileId: 'file-1' })

    await expect((await getIntegrationAction('cognito-forms', 'get_document'))!.run({
      auth: 'cf-token',
      propsValue: { formId: 'form-1', entryId: 'entry-1', templateId: 'template-1' },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/files/cognito-document.pdf'
        },
      },
    } as any)).resolves.toEqual({
      file: 'https://weavz.test/files/cognito-document.pdf',
      sizeBytes: 3,
      contentType: 'application/pdf',
    })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /api/forms/form-1/import-entries',
      'POST /api/files',
      'GET /api/forms/form-1/entries/entry-1/documents/template-1',
    ])
    expect(requests[1].init?.body).toBeInstanceOf(FormData)
    expect(writes[0].fileName).toBe('cognito-document-template-1.pdf')
    expect([...writes[0].data]).toEqual([1, 2, 3])
  })

  it('queries generated OData URLs and emits changed entries after the initial baseline', async () => {
    const requests: string[] = []
    const responses = [
      jsonResponse({ value: [{ Id: '1', DateUpdated: '2026-06-08T10:00:00Z' }] }),
      jsonResponse({ value: [{ Id: '1', DateUpdated: '2026-06-08T10:00:00Z' }] }),
      jsonResponse({ value: [{ Id: '1', DateUpdated: '2026-06-08T10:05:00Z' }] }),
    ]
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      return responses.shift() ?? jsonResponse({ value: [] })
    }) as typeof fetch

    await expect((await getIntegrationAction('cognito-forms', 'query_odata_view'))!.run({
      propsValue: {
        odataUrl: 'https://www.cognitoforms.com/f/odata/Form(123)/View(456)?access_token=view-token',
        select: 'Id,DateUpdated',
        filter: "Status eq 'Complete'",
        top: 1,
      },
    })).resolves.toEqual({ value: [{ Id: '1', DateUpdated: '2026-06-08T10:00:00Z' }] })

    const trigger = await getIntegrationTrigger('cognito-forms', 'odata_entry_changed')
    const { contextStore } = storeContext()
    const triggerContext = {
      propsValue: {
        odataUrl: 'https://www.cognitoforms.com/f/odata/Form(123)/View(456)?access_token=view-token',
        top: 1,
      },
      store: contextStore,
    }
    await trigger!.onEnable?.(triggerContext as any)
    await expect(trigger!.run(triggerContext as any)).resolves.toEqual([])
    await expect(trigger!.run(triggerContext as any)).resolves.toEqual([
      { Id: '1', DateUpdated: '2026-06-08T10:05:00Z', _dedupe_key: 'cognito:odata:1:2026-06-08T10:05:00Z' },
    ])

    const firstUrl = new URL(requests[0])
    expect(firstUrl.hostname).toBe('www.cognitoforms.com')
    expect(firstUrl.searchParams.get('$filter')).toBe("Status eq 'Complete'")
    expect(firstUrl.searchParams.get('$top')).toBe('1')
  })

  it('receives JSON webhooks with optional shared-secret checking', async () => {
    const trigger = await getIntegrationTrigger('cognito-forms', 'entry_webhook_received')
    const context = {
      propsValue: {
        eventType: 'updated',
        sharedSecret: 'hook-secret',
        requireSharedSecret: true,
      },
      payload: {
        headers: { 'x-weavz-secret': 'hook-secret' },
        body: {
          Entry: { Id: 'entry-1' },
          DateUpdated: '2026-06-08T11:00:00Z',
          Name: 'Ada Lovelace',
        },
      },
      store: storeContext().contextStore,
      webhookUrl: 'https://hooks.weavz.test/cognito',
    }

    await expect(trigger!.run({ ...context, payload: { body: context.payload.body } } as any)).resolves.toEqual([])
    await expect(trigger!.run(context as any)).resolves.toEqual([
      {
        Entry: { Id: 'entry-1' },
        DateUpdated: '2026-06-08T11:00:00Z',
        Name: 'Ada Lovelace',
        _event_type: 'updated',
        _dedupe_key: 'cognito:updated:entry-1:2026-06-08T11:00:00Z',
        _shared_secret_verified: true,
      },
    ])
  })
})
