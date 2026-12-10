import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { odoo } from '../../../packages/core/src/integrations/odoo'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const auth = {
  props: {
    base_url: 'https://example.odoo.com',
    database: 'prod-db',
    username: 'api@example.com',
    api_key: 'odoo-key',
  },
}

const originalFetch = globalThis.fetch

function methodResponse(valueXml: string): string {
  return `<?xml version="1.0"?><methodResponse><params><param><value>${valueXml}</value></param></params></methodResponse>`
}

function intResponse(value: number): string {
  return methodResponse(`<int>${value}</int>`)
}

function boolResponse(value: boolean): string {
  return methodResponse(`<boolean>${value ? '1' : '0'}</boolean>`)
}

function emptyArrayResponse(): string {
  return methodResponse('<array><data></data></array>')
}

function recordArrayResponse(): string {
  return methodResponse([
    '<array><data><value><struct>',
    '<member><name>id</name><value><int>1</int></value></member>',
    '<member><name>name</name><value><string>Acme</string></value></member>',
    '</struct></value></data></array>',
  ].join(''))
}

function installXmlRpcFetch(responses: string[]) {
  const pending = [...responses]
  const calls: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    const body = pending.shift()
    if (!body) throw new Error('Unexpected XML-RPC request')
    return new Response(body, { headers: { 'content-type': 'text/xml' } })
  }) as typeof fetch
  return calls
}

function requestBody(call: { init?: RequestInit }): string {
  return String(call.init?.body ?? '')
}

describe('Odoo embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ odoo })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ odoo })
  })

  it('registers the embedded action surface without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('odoo')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Odoo')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_contacts',
      'create_contact',
      'create_company',
      'get_records',
      'create_record',
      'update_record',
      'custom_odoo_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.odoo).toMatchObject({ tier: 'embedded', packageName: './odoo/index' })
    expect(getShardBinding('odoo')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-odoo')
      expect(shardSource).not.toContain("'odoo'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/odoo/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toMatch(/from ['"]xmlrpc['"]/)
    expect(source).not.toMatch(/require\(['"]xmlrpc['"]\)/)
  })

  it('creates contacts with phone and email mapped to the right Odoo fields', async () => {
    const calls = installXmlRpcFetch([
      intResponse(7),
      emptyArrayResponse(),
      intResponse(7),
      intResponse(42),
    ])

    const action = await getIntegrationAction('odoo', 'create_contact')
    const result = await action!.run({
      auth,
      propsValue: {
        name: 'Ada Lovelace',
        phone: '+15551234',
        email: 'ada@example.com',
        company: 'Analytical Engines',
        title: 'Mathematician',
      },
    })

    expect(result).toEqual({ success: true, id: 42, action: 'created' })
    expect(calls.map((call) => call.url)).toEqual([
      'https://example.odoo.com/xmlrpc/2/common',
      'https://example.odoo.com/xmlrpc/2/object',
      'https://example.odoo.com/xmlrpc/2/common',
      'https://example.odoo.com/xmlrpc/2/object',
    ])

    const createBody = requestBody(calls[3])
    expect(createBody).toContain('<string>res.partner</string>')
    expect(createBody).toContain('<string>create</string>')
    expect(createBody).toContain('<name>name</name><value><string>Ada Lovelace</string></value>')
    expect(createBody).toContain('<name>phone</name><value><string>+15551234</string></value>')
    expect(createBody).toContain('<name>email</name><value><string>ada@example.com</string></value>')
    expect(createBody).not.toContain('<name>phone</name><value><string>Ada Lovelace</string></value>')
    expect(createBody).not.toContain('<name>email</name><value><string>Ada Lovelace</string></value>')
  })

  it('builds search_read requests with fields, offset, and limit kwargs', async () => {
    const calls = installXmlRpcFetch([intResponse(7), recordArrayResponse()])

    const action = await getIntegrationAction('odoo', 'get_records')
    const result = await action!.run({
      auth,
      propsValue: {
        model: 'res.partner',
        domain: [['is_company', '=', true]],
        fields: ['name', 'email'],
        offset: 5,
        limit: 10,
      },
    })

    expect(result).toEqual([{ id: 1, name: 'Acme' }])
    const body = requestBody(calls[1])
    expect(body).toContain('<string>res.partner</string>')
    expect(body).toContain('<string>search_read</string>')
    expect(body).toContain('<string>is_company</string>')
    expect(body).toContain('<name>fields</name>')
    expect(body).toContain('<string>name</string>')
    expect(body).toContain('<string>email</string>')
    expect(body).toContain('<name>offset</name><value><int>5</int></value>')
    expect(body).toContain('<name>limit</name><value><int>10</int></value>')
  })

  it('builds custom write requests without the Node xmlrpc package', async () => {
    const calls = installXmlRpcFetch([intResponse(7), boolResponse(true)])

    const action = await getIntegrationAction('odoo', 'custom_odoo_api_call')
    const result = await action!.run({
      auth,
      propsValue: {
        model: 'res.partner',
        method: 'write',
        method_params: {
          record_id: 55,
          values: { email: 'updated@example.com' },
        },
      },
    })

    expect(result).toBe(true)
    const body = requestBody(calls[1])
    expect(body).toContain('<string>res.partner</string>')
    expect(body).toContain('<string>write</string>')
    expect(body).toContain('<int>55</int>')
    expect(body).toContain('<name>email</name><value><string>updated@example.com</string></value>')
  })

  it('rejects non-public Odoo URLs before sending credentials', async () => {
    const action = await getIntegrationAction('odoo', 'get_records')
    await expect(action!.run({
      auth: {
        props: {
          ...auth.props,
          base_url: 'http://127.0.0.1',
        },
      },
      propsValue: {
        model: 'res.partner',
      },
    })).rejects.toThrow(/Odoo URL/)

    expect(globalThis.fetch).toBe(originalFetch)
  })

  it('requires explicit confirmation before custom unlink calls', async () => {
    const action = await getIntegrationAction('odoo', 'custom_odoo_api_call')
    await expect(action!.run({
      auth,
      propsValue: {
        model: 'res.partner',
        method: 'unlink',
        method_params: {
          record_id: 55,
          confirm_unlink: false,
        },
      },
    })).rejects.toThrow(/delete confirmation/)
  })
})
