import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiflash } from '../../../packages/core/src/integrations/apiflash'
import { apiframe } from '../../../packages/core/src/integrations/apiframe'
import { apipieAi } from '../../../packages/core/src/integrations/apipie-ai'
import { apiverve } from '../../../packages/core/src/integrations/apiverve'
import { appcircle } from '../../../packages/core/src/integrations/appcircle'

const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('Shared wave C3', () => {
  it('sends ApiFlash credentials in form body and stores binary capture', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetcher)
    const write = vi.fn().mockResolvedValue('file-url')
    await expect(apiflash.getAction('capture_screenshot')!.run({ auth, propsValue: { url: 'https://example.org', full_page: true }, files: { write } } as never)).resolves.toMatchObject({ file: 'file-url', sizeBytes: 2 })
    const [url, options] = fetcher.mock.calls[0]
    expect(url).toBe('https://api.apiflash.com/v1/urltoimage')
    expect(new URLSearchParams(options.body).get('access_key')).toBe('test-key')
    expect(write).toHaveBeenCalledOnce()
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'screenshot.png', contentType: 'image/png', data: new Uint8Array([1, 2]) }))
  })
  it('uses Apiframe key and idempotency for asynchronous generation', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"jobId":"job"}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await apiframe.getAction('generate_image')!.run({ auth, propsValue: { model: 'midjourney', prompt: 'hello', options: { aspectRatio: '1:1', model: 'bad' }, idempotency_key: 'once' } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.apiframe.ai/v2/images/generate', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-API-Key': 'test-key', 'Idempotency-Key': 'once' }), body: JSON.stringify({ aspectRatio: '1:1', model: 'midjourney', prompt: 'hello' }) }))
  })
  it('sends a non-streaming APIpie chat request with the stored bearer key', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"choices":[]}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const messages = [{ role: 'user', content: 'hello' }]
    await apipieAi.getAction('create_chat_completion')!.run({ auth, propsValue: { model: 'model', messages, options: { stream: true } } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://apipie.ai/v1/chat/completions', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: JSON.stringify({ stream: false, model: 'model', messages }) }))
  })
  it('uses APIVerve API key and encodes currency parameters', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"status":"ok","data":{}}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await apiverve.getAction('convert_currency')!.run({ auth, propsValue: { from: 'USD', to: 'EUR', amount: 100 } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.apiverve.com/v1/currencyconverter?from=USD&to=EUR&value=100', expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': 'test-key' }) }))
  })
  it('sends APIVerve document options as provider top-level fields', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"status":"ok","data":{}}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await apiverve.getAction('html_to_pdf')!.run({ auth, propsValue: { html: '<p>Hello</p>', options: { landscape: true, html: 'ignored' } } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.apiverve.com/v1/htmltopdf', expect.objectContaining({ method: 'POST', body: JSON.stringify({ landscape: true, html: '<p>Hello</p>' }) }))
  })
  it('uses the documented weather forecast endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"status":"ok"}', { status: 200 })); vi.stubGlobal('fetch', fetcher)
    await apiverve.getAction('get_weather')!.run({ auth, propsValue: { city: 'Berlin' } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.apiverve.com/v1/weatherforecast?city=Berlin', expect.anything())
  })
  it('rejects a non-image capture response without publishing provider content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret-content', { status: 200, headers: { 'content-type': 'text/html' } })))
    const write = vi.fn()
    await expect(apiflash.getAction('capture_screenshot')!.run({ auth, propsValue: { url: 'https://example.org' }, files: { write } } as never)).rejects.toThrow('unexpected content type')
    expect(write).not.toHaveBeenCalled()
  })
  it('exchanges Appcircle personal key and invokes a build with the temporary token', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('{"access_token":"temp-secret","refresh_token":"private"}', { status: 200 })).mockResolvedValueOnce(new Response('{"id":"job"}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(appcircle.getAction('start_build')!.run({ auth, propsValue: { commit_id: 'abc/def', configuration_id: 'cfg' } } as never)).resolves.toEqual({ id: 'job' })
    expect(fetcher.mock.calls[0][0]).toBe('https://auth.appcircle.io/auth/v3/token')
    expect(new URLSearchParams(fetcher.mock.calls[0][1].body).get('personalAccessKey')).toBe('test-key')
    expect(fetcher.mock.calls[1]).toEqual(['https://api.appcircle.io/build/v3/commits/abc%2Fdef/build?configurationId=cfg', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer temp-secret' }) })])
  })
  it('does not expose Appcircle token exchange response on errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret-content', { status: 401 })))
    await expect(appcircle.getAction('list_build_profiles')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('Appcircle authentication failed (401)')
  })
})
