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
import { docusign, docusignAuth } from '../../../packages/core/src/integrations/docusign'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const originalFetch = globalThis.fetch

let privateKeyPem = ''

const auth = () => ({
  props: {
    clientId: 'client-id',
    privateKey: privateKeyPem,
    environment: 'demo',
    impersonatedUserId: 'user-id',
    scopes: 'signature,impersonation',
  },
})

async function createPrivateKeyPem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  const base64 = Buffer.from(pkcs8).toString('base64').match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----`
}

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

function tokenParams(init?: RequestInit): URLSearchParams {
  return new URLSearchParams(String(init?.body || ''))
}

function jwtPayload(assertion: string): Record<string, unknown> {
  const payload = assertion.split('.')[1]
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function docusignSignature(secret: string, rawBody: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody))
  return bytesToBase64(new Uint8Array(signature))
}

describe('Docusign embedded integration', () => {
  beforeAll(async () => {
    privateKeyPem = await createPrivateKeyPem()
    registerEmbeddedIntegrations({ docusign })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ docusign })
  })

  it('registers Docusign as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('docusign')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Docusign')
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.actions)).toEqual([
      'listEnvelopes',
      'createEnvelope',
      'getEnvelope',
      'updateEnvelope',
      'listEnvelopeDocuments',
      'getDocument',
      'listRecipients',
      'updateRecipients',
      'listRecipientTabs',
      'createRecipientTabs',
      'updateRecipientTabs',
      'listTemplates',
      'getTemplate',
      'createRecipientView',
      'createSenderView',
      'listConnectConfigurations',
      'getConnectConfiguration',
      'createConnectConfiguration',
      'updateConnectConfiguration',
      'deleteConnectConfiguration',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'connect_event_received',
      'envelope_status_changed',
      'recipient_status_changed',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.docusign).toMatchObject({ tier: 'embedded', packageName: './docusign/index' })
    expect(getShardBinding('docusign')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-docusign')
      expect(shardSource).not.toContain("'docusign'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/docusign/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('docusign-esign')
    expect(source).not.toContain('jsonwebtoken')
    expect(source).not.toContain('axios')
  })

  it('validates JWT credentials with Web Crypto signing', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ access_token: 'access-token' })
    }) as typeof fetch

    await expect(docusignAuth.validate?.({
      auth: auth().props,
      server: { publicUrl: 'https://platform.weavz.io/api' },
    } as any)).resolves.toEqual({ valid: true })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://account-d.docusign.com/oauth/token')
    expect(calls[0].init?.method).toBe('POST')
    const params = tokenParams(calls[0].init)
    expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const payload = jwtPayload(params.get('assertion')!)
    expect(payload).toMatchObject({
      iss: 'client-id',
      sub: 'user-id',
      aud: 'account-d.docusign.com',
      scope: 'signature impersonation',
    })
  })

  it('lists envelopes with pagination through direct REST fetches', async () => {
    const apiCalls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) return jsonResponse({ access_token: 'access-token' })
      apiCalls.push(url)
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-token')
      const parsed = new URL(url)
      if (parsed.searchParams.get('start_position') === '0') {
        return jsonResponse({ envelopes: [{ envelopeId: 'env-1' }], endPosition: '0', totalSetSize: '2' })
      }
      return jsonResponse({ envelopes: [{ envelopeId: 'env-2' }], endPosition: '1', totalSetSize: '2' })
    }) as typeof fetch

    const action = await getIntegrationAction('docusign', 'listEnvelopes')
    const result = await action!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        fromDate: '2026-05-01T00:00:00Z',
        toDate: '2026-05-11T00:00:00Z',
        searchText: 'contract',
        status: 'completed',
        include: ['recipients'],
      },
    } as any)

    expect(result).toEqual([{ envelopeId: 'env-1' }, { envelopeId: 'env-2' }])
    expect(apiCalls).toHaveLength(2)
    expect(apiCalls[0]).toContain('/restapi/v2.1/accounts/acct-1/envelopes?')
    expect(apiCalls[0]).toContain('from_date=2026-05-01T00%3A00%3A00Z')
    expect(apiCalls[0]).toContain('include=recipients')
  })

  it('gets an envelope and writes document bytes through the file service', async () => {
    const writes: Array<{ fileName: string; data: Uint8Array }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) return jsonResponse({ access_token: 'access-token' })
      if (url.endsWith('/envelopes/env-1')) return jsonResponse({ envelopeId: 'env-1', status: 'completed' })
      if (url.endsWith('/envelopes/env-1/documents/combined')) return bytesResponse([1, 2, 3], 'application/pdf')
      return jsonResponse({ error: 'not found' }, { status: 404 })
    }) as typeof fetch

    const getEnvelopeAction = await getIntegrationAction('docusign', 'getEnvelope')
    await expect(getEnvelopeAction!.run({
      auth: auth(),
      propsValue: { accountId: 'acct-1', envelopeId: 'env-1' },
    } as any)).resolves.toEqual({ envelopeId: 'env-1', status: 'completed' })

    const getDocumentAction = await getIntegrationAction('docusign', 'getDocument')
    const file = await getDocumentAction!.run({
      auth: auth(),
      propsValue: { accountId: 'acct-1', envelopeId: 'env-1', documentId: 'combined' },
      files: {
        write: async ({ fileName, data }: { fileName: string; data: Uint8Array }) => {
          writes.push({ fileName, data })
          return 'https://weavz.test/files/document.pdf'
        },
      },
    } as any)

    expect(file).toBe('https://weavz.test/files/document.pdf')
    expect(writes).toHaveLength(1)
    expect(writes[0].fileName).toBe('document.pdf')
    expect([...writes[0].data]).toEqual([1, 2, 3])
  })

  it('creates envelopes, updates recipients, and creates embedded views through official eSignature paths', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) return jsonResponse({ access_token: 'access-token' })
      requests.push({ url, init })
      if (url.endsWith('/envelopes') && init?.method === 'POST') return jsonResponse({ envelopeId: 'env-1', status: 'sent' }, { status: 201 })
      if (url.endsWith('/envelopes/env-1/recipients') && init?.method === 'PUT') return jsonResponse({ recipientUpdateResults: [] })
      if (url.endsWith('/envelopes/env-1/recipients/1/tabs') && init?.method === 'POST') return jsonResponse({ signHereTabs: [{ tabId: 'tab-1' }] })
      if (url.endsWith('/envelopes/env-1/views/recipient') && init?.method === 'POST') return jsonResponse({ url: 'https://demo.docusign.net/signing' })
      return jsonResponse({ error: 'not found' }, { status: 404 })
    }) as typeof fetch

    await expect((await getIntegrationAction('docusign', 'createEnvelope'))!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        envelope: {
          emailSubject: 'Contract',
          status: 'sent',
          emptyValue: '',
        },
      },
    } as any)).resolves.toEqual({ envelopeId: 'env-1', status: 'sent' })

    await expect((await getIntegrationAction('docusign', 'updateRecipients'))!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        envelopeId: 'env-1',
        recipients: { signers: [{ recipientId: '1', name: 'Ada', email: 'ada@example.com' }] },
      },
    } as any)).resolves.toEqual({ recipientUpdateResults: [] })

    await expect((await getIntegrationAction('docusign', 'createRecipientTabs'))!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        envelopeId: 'env-1',
        recipientId: '1',
        tabs: { signHereTabs: [{ anchorString: '/sign/' }] },
      },
    } as any)).resolves.toEqual({ signHereTabs: [{ tabId: 'tab-1' }] })

    await expect((await getIntegrationAction('docusign', 'createRecipientView'))!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        envelopeId: 'env-1',
        viewRequest: {
          returnUrl: 'https://app.weavz.test/return',
          authenticationMethod: 'none',
          email: 'ada@example.com',
          userName: 'Ada',
          recipientId: '1',
          clientUserId: 'client-1',
        },
      },
    } as any)).resolves.toEqual({ url: 'https://demo.docusign.net/signing' })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'POST /restapi/v2.1/accounts/acct-1/envelopes',
      'PUT /restapi/v2.1/accounts/acct-1/envelopes/env-1/recipients',
      'POST /restapi/v2.1/accounts/acct-1/envelopes/env-1/recipients/1/tabs',
      'POST /restapi/v2.1/accounts/acct-1/envelopes/env-1/views/recipient',
    ])
    expect(JSON.parse(String(requests[0].init?.body))).toEqual({ emailSubject: 'Contract', status: 'sent' })
  })

  it('lists templates with pagination and manages Connect configurations', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) return jsonResponse({ access_token: 'access-token' })
      requests.push({ url, init })
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/templates') && parsed.searchParams.get('start_position') === '0') {
        return jsonResponse({ envelopeTemplates: [{ templateId: 'tpl-1' }], endPosition: '0', totalSetSize: '2' })
      }
      if (parsed.pathname.endsWith('/templates') && parsed.searchParams.get('start_position') === '1') {
        return jsonResponse({ envelopeTemplates: [{ templateId: 'tpl-2' }], endPosition: '1', totalSetSize: '2' })
      }
      if (parsed.pathname.endsWith('/connect') && init?.method === 'GET') return jsonResponse({ configurations: [{ connectId: 'conn-1' }] })
      if (parsed.pathname.endsWith('/connect') && init?.method === 'POST') return jsonResponse({ connectId: 'conn-1' }, { status: 201 })
      if (parsed.pathname.endsWith('/connect/conn-1') && init?.method === 'DELETE') return jsonResponse({ success: true })
      return jsonResponse({ error: 'not found' }, { status: 404 })
    }) as typeof fetch

    await expect((await getIntegrationAction('docusign', 'listTemplates'))!.run({
      auth: auth(),
      propsValue: { accountId: 'acct-1', searchText: 'msa', include: ['recipients'] },
    } as any)).resolves.toEqual([{ templateId: 'tpl-1' }, { templateId: 'tpl-2' }])

    await expect((await getIntegrationAction('docusign', 'listConnectConfigurations'))!.run({
      auth: auth(),
      propsValue: { accountId: 'acct-1' },
    } as any)).resolves.toEqual({ configurations: [{ connectId: 'conn-1' }] })

    await expect((await getIntegrationAction('docusign', 'createConnectConfiguration'))!.run({
      auth: auth(),
      propsValue: {
        accountId: 'acct-1',
        configuration: {
          name: 'Weavz',
          urlToPublishTo: 'https://hooks.weavz.test/docusign',
          enableLog: 'true',
        },
      },
    } as any)).resolves.toEqual({ connectId: 'conn-1' })

    await expect((await getIntegrationAction('docusign', 'deleteConnectConfiguration'))!.run({
      auth: auth(),
      propsValue: { accountId: 'acct-1', connectId: 'conn-1' },
    } as any)).resolves.toEqual({ success: true })

    expect(requests.map(request => `${request.init?.method ?? 'GET'} ${new URL(request.url).pathname}`)).toEqual([
      'GET /restapi/v2.1/accounts/acct-1/templates',
      'GET /restapi/v2.1/accounts/acct-1/templates',
      'GET /restapi/v2.1/accounts/acct-1/connect',
      'POST /restapi/v2.1/accounts/acct-1/connect',
      'DELETE /restapi/v2.1/accounts/acct-1/connect/conn-1',
    ])
    expect(JSON.parse(String(requests[3].init?.body))).toEqual({
      name: 'Weavz',
      urlToPublishTo: 'https://hooks.weavz.test/docusign',
      enableLog: 'true',
    })
  })

  it('verifies and filters Docusign Connect webhook events', async () => {
    const body = {
      event: 'envelope-completed',
      data: {
        envelopeId: 'env-1',
        envelopeSummary: { envelopeId: 'env-1', status: 'completed' },
      },
    }
    const rawBody = JSON.stringify(body)
    const signature = await docusignSignature('hmac-key', rawBody)
    const trigger = await getIntegrationTrigger('docusign', 'envelope_status_changed')

    await expect(trigger!.run({
      propsValue: { primaryHmacKey: 'hmac-key', requireValidSignature: true, envelopeId: 'env-2' },
      payload: {
        body,
        rawBody,
        headers: { 'X-Docusign-Signature-1': signature, 'X-Docusign-Delivery-Id': 'delivery-1' },
      },
    })).resolves.toEqual([])

    await expect(trigger!.run({
      propsValue: { primaryHmacKey: 'hmac-key', requireValidSignature: true, envelopeId: 'env-1', statuses: ['completed'] },
      payload: {
        body,
        rawBody,
        headers: { 'X-Docusign-Signature-1': signature, 'X-Docusign-Delivery-Id': 'delivery-1' },
      },
    })).resolves.toEqual([{
      ...body,
      _event: 'envelope-completed',
      _envelope_id: 'env-1',
      _recipient_id: undefined,
      _status: 'completed',
      _dedupe_key: 'delivery-1',
      _signature_header_present: true,
      _signature_verified: true,
    }])
  })

  it('injects custom API authorization safely and fails closed on cross-origin redirects', async () => {
    const seenHeaders: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/oauth/token')) return jsonResponse({ access_token: 'access-token' })
      seenHeaders.push(new Headers(init?.headers).get('authorization') || '')
      if (url.includes('/redirect-me')) {
        return new Response(null, { status: 302, headers: { Location: 'https://example.com/leak' } })
      }
      return jsonResponse({ ok: true }, { headers: { 'x-trace-id': 'trace-1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('docusign', 'custom_api_call')
    const result = await action!.run({
      auth: auth(),
      propsValue: {
        url: '/v2.1/accounts/acct-1/envelopes',
        method: 'GET',
        headers: { Authorization: 'Bearer caller-token' },
        queryParams: { trace: '1' },
        body_type: 'none',
      },
    } as any) as { status: number; headers: Record<string, string>; body: unknown }

    expect(result.status).toBe(200)
    expect(result.body).toEqual({ ok: true })
    expect(seenHeaders[0]).toBe('Bearer access-token')

    const redirectResult = await action!.run({
      auth: auth(),
      propsValue: {
        url: '/redirect-me',
        method: 'GET',
        headers: {},
        queryParams: {},
        body_type: 'none',
        followRedirects: true,
        failsafe: true,
      },
    } as any)
    expect(String(redirectResult)).toContain('redirect left the selected environment origin')
  })
})
