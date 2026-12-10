import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { dropboxSign } from '../../../packages/core/src/integrations/dropbox-sign'
import { pandadoc } from '../../../packages/core/src/integrations/pandadoc'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function binaryResponse(bytes: Uint8Array, contentType: string, init: ResponseInit = {}) {
  return new Response(bytes, {
    ...init,
    headers: { 'Content-Type': contentType, ...(init.headers as Record<string, string> | undefined) },
  })
}

async function hmacSha256Hex(secret: string, message: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return Array.from(new Uint8Array(signature)).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

describe('document signing embedded integrations', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ pandadoc, 'dropbox-sign': dropboxSign })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ pandadoc, 'dropbox-sign': dropboxSign })
  })

  it('registers PandaDoc under the existing slug with preserved action names', async () => {
    const metadata = await getIntegrationMetadata('pandadoc')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('PandaDoc')
    expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
      'createDocumentFromTemplate',
      'createAttachment',
      'createOrUpdateContact',
      'findDocument',
      'getDocumentAttachments',
      'getDocumentDetails',
      'downloadDocument',
      'custom_api_call',
      'sendDocument',
      'listWebhookEvents',
    ]))
    expect(Object.keys(metadata!.triggers)).toEqual(expect.arrayContaining([
      'documentCompleted',
      'documentStateChanged',
      'documentUpdated',
    ]))
  })

  it('creates PandaDoc documents with API key auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'doc_123', status: 'document.draft' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('pandadoc', 'createDocumentFromTemplate')
    const result = await action!.run({
      auth: 'pd_key',
      propsValue: {
        template_uuid: 'tpl_123',
        name: 'Sales agreement',
        recipients: [{ email: 'buyer@example.com', first_name: 'Buyer', last_name: 'One', role: 'Client' }],
      },
    })

    expect(result).toEqual({ id: 'doc_123', status: 'document.draft' })
    expect(requestUrl).toBe('https://api.pandadoc.com/public/v1/documents')
    expect(new Headers(requestInit?.headers).get('Authorization')).toBe('API-Key pd_key')
    expect(JSON.parse(String(requestInit?.body))).toMatchObject({
      template_uuid: 'tpl_123',
      name: 'Sales agreement',
    })
  })

  it('downloads completed PandaDoc documents with OAuth bearer auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    const write = vi.fn(async () => 'weavz-file://pandadoc-doc_123.pdf')
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return binaryResponse(new Uint8Array([37, 80, 68, 70]), 'application/pdf')
    }) as typeof fetch

    const action = await getIntegrationAction('pandadoc', 'downloadDocument')
    const result = await action!.run({
      auth: { access_token: 'oauth-token' },
      propsValue: { document_id: 'doc_123', separate_files: true, completed_document: true },
      files: { write },
    })

    const url = new URL(requestUrl)
    expect(url.origin + url.pathname).toBe('https://api.pandadoc.com/public/v1/documents/doc_123/download-protected')
    expect(url.searchParams.get('separate_files')).toBe('true')
    expect(new Headers(requestInit?.headers).get('Authorization')).toBe('Bearer oauth-token')
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'pandadoc-doc_123.pdf' }))
    expect(result).toEqual({ status: 200, file: 'weavz-file://pandadoc-doc_123.pdf' })
  })

  it('verifies PandaDoc webhook signatures over the raw body', async () => {
    const rawBody = JSON.stringify([{ event: 'document_state_changed', data: { id: 'doc_123', status: 'document.completed' } }])
    const signature = await hmacSha256Hex('shared-key', rawBody)
    const trigger = await getIntegrationTrigger('pandadoc', 'documentStateChanged')

    const events = await trigger!.run({
      propsValue: { sharedKey: 'shared-key', requireValidSignature: true },
      payload: {
        body: JSON.parse(rawBody),
        rawBody,
        queryParams: { signature },
      },
    })

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      event: 'document_state_changed',
      _signature_verified: true,
    })
  })

  it('requires confirmation for PandaDoc custom DELETE requests', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const action = await getIntegrationAction('pandadoc', 'custom_api_call')

    await expect(action!.run({
      auth: 'pd_key',
      propsValue: {
        url: '/documents/doc_123',
        method: 'DELETE',
      },
    })).rejects.toThrow('Confirm DELETE must be checked')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('downloads Dropbox Sign files with Basic auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    const write = vi.fn(async () => 'weavz-file://dropbox-sign-sr_123.zip')
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return binaryResponse(new Uint8Array([80, 75, 3, 4]), 'application/zip')
    }) as typeof fetch

    const action = await getIntegrationAction('dropbox-sign', 'download_files')
    const result = await action!.run({
      auth: 'hs_key',
      propsValue: { signatureRequestId: 'sr_123', fileType: 'zip' },
      files: { write },
    })

    const url = new URL(requestUrl)
    expect(url.origin + url.pathname).toBe('https://api.hellosign.com/v3/signature_request/files/sr_123')
    expect(url.searchParams.get('file_type')).toBe('zip')
    expect(new Headers(requestInit?.headers).get('Authorization')).toBe(`Basic ${btoa('hs_key:')}`)
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'dropbox-sign-sr_123.zip' }))
    expect(result).toEqual({ status: 200, file: 'weavz-file://dropbox-sign-sr_123.zip' })
  })

  it('verifies Dropbox Sign event_hash callbacks', async () => {
    const eventTime = '1525470811'
    const eventType = 'signature_request_all_signed'
    const eventHash = await hmacSha256Hex('hs_key', `${eventTime}${eventType}`)
    const body = {
      event: {
        event_type: eventType,
        event_time: eventTime,
        event_hash: eventHash,
        event_metadata: { related_signature_id: 'sig_123' },
      },
      signature_request: { signature_request_id: 'sr_123', title: 'Agreement' },
    }
    const trigger = await getIntegrationTrigger('dropbox-sign', 'signature_request_completed')

    const events = await trigger!.run({
      auth: 'hs_key',
      propsValue: { requireValidEventHash: true },
      payload: { body: { json: JSON.stringify(body) } },
    })

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      _event_hash_valid: true,
      _callback_type: 'account_callback',
      signature_request: { signature_request_id: 'sr_123' },
    })
  })

  it('requires confirmation for Dropbox Sign custom DELETE requests', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const action = await getIntegrationAction('dropbox-sign', 'custom_api_call')

    await expect(action!.run({
      auth: 'hs_key',
      propsValue: {
        url: '/signature_request/sr_123',
        method: 'DELETE',
      },
    })).rejects.toThrow('Confirm DELETE must be checked')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
