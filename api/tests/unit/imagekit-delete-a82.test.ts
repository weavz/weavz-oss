import { afterEach, expect, it, vi } from 'vitest'
import { imagekit } from '../../../packages/core/src/integrations/imagekit'
const auth = { type: 'CUSTOM_AUTH', props: { privateKey: 'key' } }
const action = (imagekit as any)._actions.delete_file
afterEach(() => vi.restoreAllMocks())
it.each([{ file_id: 'legacy' }, { fileId: 'modern', confirmFileId: 'modern' }])('reports uncertain deletion outcomes for both stored input forms', async propsValue => {
 const f = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(new Response('upstream failure', { status: 503 })).mockResolvedValueOnce(new Response('not json'))
 for (let i = 0; i < 3; i++) expect((await action.run({ auth, propsValue })).status).toBe('unknown')
 expect(f.mock.calls.every(c => c[1]?.redirect === 'manual')).toBe(true)
})
it('keeps deterministic rejection and modern confirmation', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('secret', { status: 400 }))
 await expect(action.run({ auth, propsValue: { fileId: 'id' } })).rejects.toThrow('Confirm')
 expect(f).not.toHaveBeenCalled()
 await expect(action.run({ auth, propsValue: { file_id: 'id' } })).rejects.toThrow('400')
})
it('returns only safe metadata for list_files and offers full output as a separate explicit action', async () => {
 vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify([{ fileId: 'f', name: 'n', url: 'https://private.example/signed', sensitive: 'hidden' }])))
 const a = (imagekit as any)._actions
 const safe = await a.list_files.run({ auth, propsValue: { limit: 10 } })
 expect(safe[0]).toMatchObject({ fileId: 'f', name: 'n' }); expect(JSON.stringify(safe)).not.toContain('private.example'); expect(JSON.stringify(safe)).not.toContain('hidden')
 const full = await a.list_assets.run({ auth, propsValue: { limit: 10 } }); expect(full[0].url).toBe('https://private.example/signed')
})
it('rejects invalid limits before provider fetch', async () => {
 const f = vi.spyOn(globalThis, 'fetch')
 await expect((imagekit as any)._actions.list_files.run({ auth, propsValue: { limit: 101 } })).rejects.toThrow('Limit'); expect(f).not.toHaveBeenCalled()
})
it.each([
  { file_id: '../bad' },
  { fileId: '../bad', confirmFileId: '../bad' },
  { file_id: 'id?x=1' },
  { fileId: '%2f', confirmFileId: '%2f' },
])('rejects invalid delete IDs before network: %o', async propsValue => {
 const f = vi.spyOn(globalThis, 'fetch')
 await expect(action.run({ auth, propsValue })).rejects.toThrow('Invalid file ID')
 expect(f).not.toHaveBeenCalled()
})
