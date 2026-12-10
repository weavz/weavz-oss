import { afterEach, expect, it, vi } from 'vitest'
import { docsbotAi } from '../../../packages/core/src/integrations/docsbot-ai'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const run = (name: string, propsValue: Record<string, unknown>) => docsbotAi.getAction(name)!.run({ auth, propsValue } as never)
afterEach(() => vi.unstubAllGlobals())
it('lists matching bots with bounded pagination and excludes private settings', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ bots: [{ id: 'b', name: 'Bot', tools: { token: 'private' } }], page: 0, totalPages: 1 }))); vi.stubGlobal('fetch', f)
 const result = await run('list_bots', { team_id: 't', q: 'help desk' }); expect(JSON.stringify(result)).not.toContain('private'); expect(String(f.mock.calls[0][0])).toContain('pageSize=50&view=summary&q=help+desk'); expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')
})
it('creates a bot with explicit private setting and suppresses settings', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'b', name: 'Bot', tools: { token: 'private' } }), { status: 201 })); vi.stubGlobal('fetch', f)
 const result = await run('create_bot', { team_id: 't', name: 'Bot', privacy: 'private' }); expect(JSON.stringify(result)).not.toContain('token'); expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ privacy: 'private', name: 'Bot' })
})
it('uploads bounded bytes without forwarding credentials or returning signed URLs', async () => {
 const f = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://storage.googleapis.com/bucket/object?signature=secret', file: 'user/u/team/t/bot/b/file.pdf' }))).mockResolvedValueOnce(new Response(null, { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ id: 's', title: 'Document', file: 'private' }))); vi.stubGlobal('fetch', f)
 const result = await run('upload_document_source', { team_id: 't', bot_id: 'b', filename: 'file.pdf', title: 'Document', content: 'aGk=' }); expect(f.mock.calls[1][1].headers).toEqual({ 'Content-Type': 'application/octet-stream' }); expect(f.mock.calls[1][1].redirect).toBe('manual'); expect(JSON.parse(f.mock.calls[2][1].body)).toMatchObject({ type: 'document', file: 'user/u/team/t/bot/b/file.pdf' }); expect(JSON.stringify(result)).not.toContain('private')
})
it('rejects an untrusted upload destination without sending bytes', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: 'https://evil.test/?secret=x', file: 'user/u/team/t/bot/b/file.pdf' }))); vi.stubGlobal('fetch', f)
 await expect(run('upload_document_source', { team_id: 't', bot_id: 'b', filename: 'file.pdf', title: 'Document', content: 'aGk=' })).rejects.toThrow('Invalid upload destination'); expect(f).toHaveBeenCalledTimes(1)
})
it('does not expose signed URLs on upload network failure', async () => {
 const f = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://storage.googleapis.com/bucket/object?signature=secret', file: 'user/u/team/t/bot/b/file.pdf' }))).mockRejectedValueOnce(new Error('https://storage.googleapis.com/?signature=secret')); vi.stubGlobal('fetch', f)
 await expect(run('upload_document_source', { team_id: 't', bot_id: 'b', filename: 'file.pdf', title: 'Document', content: 'aGk=' })).rejects.toThrow('DocsBot file upload failed.')
})
it('rejects invalid content before requesting a signed upload', async () => {
 const f = vi.fn(); vi.stubGlobal('fetch', f)
 await expect(run('upload_document_source', { team_id: 't', bot_id: 'b', filename: 'file.pdf', title: 'Document', content: '%%%%' })).rejects.toThrow('base64'); expect(f).not.toHaveBeenCalled()
})
it('rejects a returned object path for a different bot', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ url: 'https://storage.googleapis.com/bucket/object?signature=secret', file: 'user/u/team/t/bot/other/file.pdf' }))); vi.stubGlobal('fetch', f)
 await expect(run('upload_document_source', { team_id: 't', bot_id: 'b', filename: 'file.pdf', title: 'Document', content: 'aGk=' })).rejects.toThrow('Invalid upload path'); expect(f).toHaveBeenCalledTimes(1)
})
