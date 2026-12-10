import { afterEach, describe, expect, it, vi } from 'vitest'
import { docugenerate } from '../../../packages/core/src/integrations/docugenerate'
import { docsumo } from '../../../packages/core/src/integrations/docsumo'
import { docsbotAi } from '../../../packages/core/src/integrations/docsbot-ai'
import { dopplerMarketing } from '../../../packages/core/src/integrations/doppler-marketing'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C12', () => {
  it('generates a PDF directly and stores bytes without signed provider URLs', async () => {
    const f = vi.fn().mockResolvedValue(new Response('%PDF-1.4', { headers: { 'X-Document-Id': 'doc1' } })); vi.stubGlobal('fetch', f)
    const write = vi.fn().mockResolvedValue('file')
    const result = await docugenerate.getAction('generate_pdf')!.run({ auth, propsValue: { template_id: 't1', data: { name: 'A' } }, files: { write } } as never)
    expect(result).toEqual({ file: 'file', sizeBytes: 8, documentId: 'doc1' })
    expect(f).toHaveBeenCalledWith('https://api.docugenerate.com/v1/document', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'test-key', Accept: 'application/octet-stream' }), body: '{"template_id":"t1","data":{"name":"A"},"output_format":".pdf"}' }))
  })
  it('rejects oversized PDF streams and path traversal before writing', async () => {
    const cancel = vi.fn(); const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10_000_001)) }, cancel })
    const f = vi.fn().mockResolvedValue(new Response(body)); const write = vi.fn(); vi.stubGlobal('fetch', f)
    await expect(docugenerate.getAction('generate_pdf')!.run({ auth, propsValue: { template_id: 't1', data: {} }, files: { write } } as never)).rejects.toThrow('exceeds 10 MB')
    expect(cancel).toHaveBeenCalled(); expect(write).not.toHaveBeenCalled()
    f.mockClear(); await expect(docugenerate.getAction('delete_template')!.run({ auth, propsValue: { template_id: '..' } } as never)).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  })
  it('uploads to Docsumo with form data and strips review URLs', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"status":"success","data":{"document":[{"doc_id":"d1","status":"new","review_url":"https://example.test/?secret=abc"}]}}')); vi.stubGlobal('fetch', f)
    const result = await docsumo.getAction('upload_base64')!.run({ auth, propsValue: { type: 'invoice', filename: 'a.pdf', file: 'YWJj' } } as never)
    expect(result).toEqual({ documents: [{ doc_id: 'd1', status: 'new', title: undefined, type: undefined, user_doc_id: undefined }] })
    const [url, options] = f.mock.calls[0]; expect(url).toBe('https://app.docsumo.com/api/v1/eevee/apikey/upload/custom/'); expect(options.headers.apikey).toBe('test-key'); expect(options.body.get('review_token')).toBe('false'); expect(options.body.get('file_type')).toBe('base64')
  })
  it('adds a Doppler marketing subscriber using the documented token header', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
    await dopplerMarketing.getAction('add_subscriber')!.run({ auth, propsValue: { account_email: 'owner@example.com', list_id: '12', email: 'member@example.com' } } as never)
    expect(f).toHaveBeenCalledWith('https://restapi.fromdoppler.com/accounts/owner%40example.com/lists/12/subscribers', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'token test-key' }), body: '{\"email\":\"member@example.com\"}' }))
  })
  it('creates a DocsBot URL source without returning provider source URL', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":"s1","status":"pending","url":"https://example.test/?token=abc"}')); vi.stubGlobal('fetch', f)
    const result = await docsbotAi.getAction('create_url_source')!.run({ auth, propsValue: { team_id: 't1', bot_id: 'b1', url: 'https://example.test/a' } } as never)
    expect(result).toEqual({ id: 's1', title: undefined, type: undefined, status: 'pending', pageCount: undefined })
    expect(f).toHaveBeenCalledWith('https://docsbot.ai/api/teams/t1/bots/b1/sources', expect.objectContaining({ body: '{"type":"url","url":"https://example.test/a"}', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
  })
})
