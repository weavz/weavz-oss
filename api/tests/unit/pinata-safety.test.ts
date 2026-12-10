import { afterEach, expect, it, vi } from 'vitest'
import { pinata } from '../../../packages/core/src/integrations/pinata'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-token' }
const upload = (a: unknown = auth) => pinata.getAction('upload_file')!.run({ auth: a, propsValue: { network: 'private', filename: 'a.txt', base64: 'SGk=' } } as never)
afterEach(() => vi.unstubAllGlobals())
it('projects file metadata without arbitrary keyvalues and credentials', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { files: [{ id: 'id1', name: 'private-token', cid: 'cid1', size: 2, keyvalues: { password: 'secret' }, nested: { token: 'private-token' } }], next_page_token: 'next' } }))))
 expect(await pinata.getAction('list_files')!.run({ auth, propsValue: { network: 'private' } } as never)).toEqual({ data: { files: [{ id: 'id1', name: '[redacted]', cid: 'cid1', size: 2 }], next_page_token: 'next' } })
})
it('validates credentials before attempting upload', async () => {
 const f = vi.fn(); vi.stubGlobal('fetch', f)
 await expect(upload(null)).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
})
it.each(['network', 'server', 'bad json', 'missing id'])('reports an unknown upload outcome for %s', async kind => {
 const f = vi.fn()
 if (kind === 'network') f.mockRejectedValue(new Error('secret response'))
 else if (kind === 'server') f.mockResolvedValue(new Response('secret response', { status: 503 }))
 else if (kind === 'bad json') f.mockResolvedValue(new Response('private-token'))
 else f.mockResolvedValue(new Response('{"data":{}}'))
 vi.stubGlobal('fetch', f)
 expect(await upload()).toEqual({ status: 'unknown', message: 'The file may have been uploaded. Check Pinata before retrying.' })
})
it.each([302, 400, 401])('rejects explicit HTTP %i', async status => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })))
 await expect(upload()).rejects.toThrow(`Pinata upload failed (${status})`)
})
it('returns documented successful file metadata', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{id:'id1',cid:'cid1',name:'a.txt',size:2,keyvalues:{key:'secret'}}}))))
 expect(await upload()).toEqual({data:{id:'id1',cid:'cid1',name:'a.txt',size:2}})
})
