import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { box } from '../../../packages/core/src/integrations/box'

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

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function boxSignature(secret: string, rawBody: string, timestamp: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${rawBody}${timestamp}`))
  return bytesToBase64(new Uint8Array(signature))
}

describe('Box embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ box })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ box })
  })

  it('registers expanded Box action and trigger coverage', async () => {
    const metadata = await getIntegrationMetadata('box')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Box')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_folder_items',
      'get_folder_info',
      'get_file_info',
      'create_folder',
      'update_file_info',
      'update_folder_info',
      'upload_text_file',
      'get_file_download_url',
      'copy_file',
      'copy_folder',
      'search',
      'create_collaboration',
      'list_collaborations',
      'create_comment',
      'list_file_comments',
      'create_task',
      'get_metadata_instances',
      'create_webhook',
      'list_webhooks',
      'delete_webhook',
      'delete_file',
      'delete_folder',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'folder_item_changed',
      'webhook_event_received',
      'file_webhook_event_received',
      'folder_webhook_event_received',
    ])
  })

  it('lists folder items with fields and pagination', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ entries: [{ id: 'file-1', type: 'file', name: 'Brief.pdf' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('box', 'list_folder_items')
    const result = await action!.run({
      auth: { access_token: 'box-token' },
      propsValue: { folderId: '0', limit: 25, offset: 50, fields: 'id,type,name' },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ entries: [{ id: 'file-1', type: 'file', name: 'Brief.pdf' }] })
    expect(url.origin + url.pathname).toBe('https://api.box.com/2.0/folders/0/items')
    expect(url.searchParams.get('limit')).toBe('25')
    expect(url.searchParams.get('offset')).toBe('50')
    expect(url.searchParams.get('fields')).toBe('id,type,name')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer box-token')
  })

  it('uploads text files using multipart upload without Node buffers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ entries: [{ id: 'file-1', name: 'note.txt' }] }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('box', 'upload_text_file')
    const result = await action!.run({
      auth: 'box-token',
      propsValue: {
        fileName: 'note.txt',
        parentFolderId: '123',
        content: 'hello',
        contentType: 'text/plain',
      },
    })

    expect(result).toEqual({ entries: [{ id: 'file-1', name: 'note.txt' }] })
    expect(requestUrl).toBe('https://upload.box.com/api/2.0/files/content')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer box-token')
    expect(requestInit?.body).toBeInstanceOf(FormData)
  })

  it('creates Box V2 webhooks with target and triggers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'webhook-1' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('box', 'create_webhook')
    const result = await action!.run({
      auth: 'box-token',
      propsValue: {
        targetId: 'folder-1',
        targetType: 'folder',
        address: 'https://hooks.weavz.test/box',
        triggers: ['FILE.UPLOADED', 'COMMENT.CREATED'],
      },
    })

    expect(result).toEqual({ id: 'webhook-1' })
    expect(requestUrl).toBe('https://api.box.com/2.0/webhooks')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      target: { id: 'folder-1', type: 'folder' },
      address: 'https://hooks.weavz.test/box',
      triggers: ['FILE.UPLOADED', 'COMMENT.CREATED'],
    })
  })

  it('verifies and filters Box webhook signatures', async () => {
    const body = {
      type: 'webhook_event',
      id: 'event-1',
      trigger: 'FILE.UPLOADED',
      source: { id: 'file-1', type: 'file', name: 'Brief.pdf' },
    }
    const rawBody = JSON.stringify(body)
    const timestamp = '2026-06-08T10:00:00Z'
    const signature = await boxSignature('primary-key', rawBody, timestamp)
    const trigger = await getIntegrationTrigger('box', 'file_webhook_event_received')

    await expect(trigger!.run({
      propsValue: { primarySignatureKey: 'primary-key', requireValidSignature: true, targetId: 'other-file' },
      payload: {
        body,
        rawBody,
        headers: {
          'BOX-DELIVERY-TIMESTAMP': timestamp,
          'BOX-SIGNATURE-PRIMARY': signature,
          'BOX-DELIVERY-ID': 'delivery-1',
        },
      },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { primarySignatureKey: 'primary-key', requireValidSignature: true, targetId: 'file-1' },
      payload: {
        body,
        rawBody,
        headers: {
          'BOX-DELIVERY-TIMESTAMP': timestamp,
          'BOX-SIGNATURE-PRIMARY': signature,
          'BOX-DELIVERY-ID': 'delivery-1',
        },
      },
    })).resolves.toEqual([{
      ...body,
      _dedupe_key: 'event-1',
      _delivery_id: 'delivery-1',
      _signature_header_present: true,
      _signature_verified: true,
    }])
  })

  it('polls folder items only after the initial baseline', async () => {
    const responses = [
      { entries: [{ id: 'file-1', type: 'file', name: 'Brief.pdf', modified_at: '2026-06-08T10:00:00Z' }] },
      {
        entries: [
          { id: 'file-1', type: 'file', name: 'Brief v2.pdf', modified_at: '2026-06-08T12:00:00Z' },
          { id: 'file-2', type: 'file', name: 'Plan.pdf', modified_at: '2026-06-08T13:00:00Z' },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('box', 'folder_item_changed')
    await expect(trigger!.run({
      auth: 'box-token',
      propsValue: { folderId: '0', itemType: 'file', limit: 100 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'box-token',
      propsValue: { folderId: '0', itemType: 'file', limit: 100 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'file-1',
      _change_type: 'updated',
      _dedupe_key: 'box:item:file-1:2026-06-08T12:00:00Z',
    })
    expect(changed[1]).toMatchObject({
      id: 'file-2',
      _change_type: 'created',
      _dedupe_key: 'box:item:file-2:2026-06-08T13:00:00Z',
    })
    expect(store.get('folderItemState:0:file')).toEqual({
      'file-1': '2026-06-08T12:00:00Z',
      'file-2': '2026-06-08T13:00:00Z',
    })
  })
})
