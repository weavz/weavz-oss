import { afterEach, describe, expect, it, vi } from 'vitest'
import { algodocs } from '../../../packages/core/src/integrations/algodocs'
const original = globalThis.fetch
const actions = algodocs._actions as Record<string, { run: (ctx: any) => Promise<any> }>
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('AlgoDocs', () => {
  it('uploads URL as multipart with an encoded path and API key', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":1}')); globalThis.fetch = f
    await actions.upload_document_url.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { extractor_id: 'x/y', folder_id: 'f', url: 'https://example.com/a.pdf' } })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toContain('/document/upload_url/x%2Fy/f'); expect(init.headers['x-api-key']).toBe('secret'); expect(init.body.get('url')).toBe('https://example.com/a.pdf')
  })
  it('bounds list requests and uses provider parameter names', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('[]')); globalThis.fetch = f
    await actions.list_extracted_data.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { extractor_id: 'x', folder_id: 'f', limit: 10 } })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('folderId')).toBe('f')
    await expect(actions.list_extracted_data.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { extractor_id: 'x', limit: -1 } })).rejects.toThrow('between 1 and 1000')
    await actions.list_extracted_data.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { extractor_id: 'x' } })
    expect(new URL(String(f.mock.calls[1][0])).searchParams.get('limit')).toBe('50')
  })
})
