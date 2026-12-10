import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearIntegrationCache, getIntegrationAction, getIntegrationMetadata, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { abuseipdb } from '../../../packages/core/src/integrations/abuseipdb'

const originalFetch = globalThis.fetch
beforeAll(() => registerEmbeddedIntegrations({ abuseipdb }))
afterEach(() => { clearIntegrationCache(); vi.restoreAllMocks(); globalThis.fetch = originalFetch })
describe('AbuseIPDB integration', () => {
  it('registers all documented API v2 operations', async () => {
    const metadata = await getIntegrationMetadata('abuseipdb')
    expect(Object.keys(metadata!.actions)).toEqual(['check_ip', 'list_reports', 'get_blacklist', 'check_block', 'report_ip', 'bulk_report', 'clear_address'])
    expect(Object.keys(metadata!.triggers)).toEqual([])
  })
  it('encodes IPs safely and sends the API key only in headers', async () => {
    const mock = vi.fn(async () => Response.json({ data: {} }))
    globalThis.fetch = mock as typeof fetch
    const action = await getIntegrationAction('abuseipdb', 'check_ip')
    await action!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { ipAddress: '2001:db8::1', maxAgeInDays: 10, verbose: true } })
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit]
    expect(new URL(url).searchParams.get('ipAddress')).toBe('2001:db8::1')
    expect(new URL(url).searchParams.get('verbose')).toBe('true')
    expect(url).not.toContain('secret')
    expect(init.headers).toMatchObject({ Key: 'secret', Accept: 'application/json' })
  })
  it('submits reports as form data and clears only the specified address', async () => {
    const mock = vi.fn(async () => Response.json({ data: {} }))
    globalThis.fetch = mock as typeof fetch
    const report = await getIntegrationAction('abuseipdb', 'report_ip')
    await report!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { ip: '192.0.2.1', categories: '18,22', comment: 'ssh attempt' } })
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.abuseipdb.com/api/v2/report')
    expect(init.method).toBe('POST')
    expect(new URLSearchParams(String(init.body)).get('categories')).toBe('18,22')
    const clear = await getIntegrationAction('abuseipdb', 'clear_address')
    await clear!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { ipAddress: '192.0.2.1' } })
    const [clearUrl, clearInit] = mock.mock.calls[1] as unknown as [string, RequestInit]
    expect(clearInit.method).toBe('DELETE')
    expect(new URL(clearUrl).searchParams.get('ipAddress')).toBe('192.0.2.1')
  })
  it('sends CSV as multipart and surfaces provider errors', async () => {
    const mock = vi.fn(async () => new Response('quota exceeded', { status: 429 }))
    globalThis.fetch = mock as typeof fetch
    const action = await getIntegrationAction('abuseipdb', 'bulk_report')
    await expect(action!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { csv: 'IP,Categories,ReportDate,Comment\n192.0.2.1,18,2026-01-01,test' } })).rejects.toThrow('429')
    const [, init] = mock.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('csv')).toBeInstanceOf(Blob)
  })
})
