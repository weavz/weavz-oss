import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { lucid } from '../../../packages/core/src/integrations/lucid'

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
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

describe('Lucid embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ lucid })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ lucid })
  })

  it('registers source-gated action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('lucid')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Lucid')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_profile',
      'search_documents',
      'search_account_documents',
      'get_document',
      'export_document',
      'get_document_contents',
      'create_document',
      'update_document',
      'search_folders',
      'list_folder_contents',
      'create_document_share_link',
      'get_document_share_link',
      'delete_document_share_link',
      'create_document_embed',
      'list_users',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_or_updated_document',
      'content_event_received',
      'document_created',
      'folder_created',
    ])
  })

  it('searches documents with Lucid bearer auth, version header, filters, and pagination', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse([{ documentId: 'doc_1', title: 'Architecture' }])
    }) as typeof fetch

    const action = await getIntegrationAction('lucid', 'search_documents')
    const result = await action!.run({
      auth: { accessToken: 'lucid-token', environment: 'fedramp' },
      propsValue: {
        keywords: 'architecture',
        products: ['lucidchart', 'lucidspark'],
        lastModifiedAfter: '2026-06-08T10:00:00Z',
        excludeTrashed: true,
        pageSize: 20,
        pageToken: 'next',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual([{ documentId: 'doc_1', title: 'Architecture' }])
    expect(url.origin + url.pathname).toBe('https://api.lucidgov.app/v1/documents/search')
    expect(url.searchParams.get('pageSize')).toBe('20')
    expect(url.searchParams.get('pageToken')).toBe('next')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer lucid-token')
    expect((requestInit?.headers as Record<string, string>)['Lucid-Api-Version']).toBe('1')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      keywords: 'architecture',
      product: ['lucidchart', 'lucidspark'],
      lastModifiedAfter: '2026-06-08T10:00:00Z',
      excludeTrashed: true,
    })
  })

  it('exports document binaries as base64 with the requested Accept header', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'Content-Type': 'image/png' },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('lucid', 'export_document')
    const result = await action!.run({
      auth: 'lucid-token',
      propsValue: {
        documentId: '110808fd-4553-4316-bccf-4f25ff59a532',
        format: 'image/png',
        page: 1,
        crop: 'content',
      },
    })

    const url = new URL(requestUrl)
    expect(url.origin + url.pathname).toBe('https://api.lucid.co/v1/documents/110808fd-4553-4316-bccf-4f25ff59a532')
    expect(url.searchParams.get('page')).toBe('1')
    expect(url.searchParams.get('crop')).toBe('content')
    expect((requestInit?.headers as Record<string, string>).Accept).toBe('image/png')
    expect(result).toEqual({ contentType: 'image/png', base64: 'AQID', size: 3 })
  })

  it('creates document share links with link security settings', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ shareLinkId: 'inv_1', acceptUrl: 'https://lucid.app/invite/inv_1' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('lucid', 'create_document_share_link')
    const result = await action!.run({
      auth: 'lucid-token',
      propsValue: {
        documentId: 'doc_1',
        role: 'view',
        restrictToAccount: true,
        allowAnonymous: false,
        expires: '2026-07-01T00:00:00Z',
      },
    })

    expect(result).toEqual({ shareLinkId: 'inv_1', acceptUrl: 'https://lucid.app/invite/inv_1' })
    expect(requestUrl).toBe('https://api.lucid.co/v1/documents/doc_1/shares/shareLinks')
    expect(requestInit?.method).toBe('POST')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      role: 'view',
      linkSecurity: {
        restrictToAccount: true,
        allowAnonymous: false,
        expires: '2026-07-01T00:00:00Z',
      },
    })
  })

  it('polls document changes only after the initial baseline', async () => {
    const responses = [
      [{ documentId: 'doc_1', title: 'Architecture', lastModified: '2026-06-08T10:00:00Z' }],
      [{ documentId: 'doc_1', title: 'Architecture', lastModified: '2026-06-08T10:05:00Z' }],
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('lucid', 'new_or_updated_document')
    await expect(trigger!.run({
      auth: 'lucid-token',
      propsValue: { products: ['lucidchart'], excludeTrashed: true },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'lucid-token',
      propsValue: { products: ['lucidchart'], excludeTrashed: true },
      store: contextStore,
    })

    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      documentId: 'doc_1',
      title: 'Architecture',
      lastModified: '2026-06-08T10:05:00Z',
      _change_type: 'updated',
      _dedupe_key: 'doc_1:2026-06-08T10:05:00Z',
    })
    expect(store.get('documentState')).toEqual({ doc_1: '2026-06-08T10:05:00Z' })
  })

  it('filters Lucid content webhook events by event type and product', async () => {
    const trigger = await getIntegrationTrigger('lucid', 'content_event_received')

    await expect(trigger!.run({
      propsValue: { eventTypes: ['content.document.documentCreated'], product: 'lucidchart' },
      payload: { body: { eventType: 'content.folder.folderCreated', folderId: 'folder_1' } },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { eventTypes: ['content.document.documentCreated'], product: 'lucidchart' },
      payload: { body: { eventType: 'content.document.documentCreated', documentId: 'doc_1', product: 'lucidchart' } },
    })).resolves.toEqual([{
      eventType: 'content.document.documentCreated',
      documentId: 'doc_1',
      product: 'lucidchart',
      _dedupe_key: 'content.document.documentCreated:doc_1:',
    }])
  })
})
