import { afterEach, expect, it, vi } from 'vitest'
import { ayrshare } from '../../../packages/core/src/integrations/ayrshare'
import { bannerbear } from '../../../packages/core/src/integrations/bannerbear'
import { convertapi } from '../../../packages/core/src/integrations/convertapi'
import { imagekit } from '../../../packages/core/src/integrations/imagekit'
const secret = { type: 'SECRET_TEXT', secret_text: 'private-key' }
const custom = { type: 'CUSTOM_AUTH', props: { apiKey: 'private-key', privateKey: 'private-key' } }
afterEach(() => vi.restoreAllMocks())
it('retains main action names and develop actions and triggers', () => {
 for (const [piece, names] of [[ayrshare, ['publish_post','update_scheduled_post','create_post','get_post','delete_post','custom_api_call']], [bannerbear, ['create_image_template','create_image_v2','get_image_v2','create_image','create_batch']], [convertapi, ['convert_file','convert_uploaded_file','upload_file','get_user']], [imagekit, ['get_file','update_file_description','list_files','delete_file','upload_file']]] as const) for (const name of names) expect((piece as any)._actions[name], `${piece.displayName}:${name}`).toBeDefined()
 expect(Object.keys((bannerbear as any)._triggers).length).toBeGreaterThan(0); expect(Object.keys((convertapi as any)._triggers).length).toBeGreaterThan(0); expect(Object.keys((imagekit as any)._triggers).length).toBeGreaterThan(0)
})
it('preserves ImageKit main action with both stored key formats', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"fileId":"id","name":"file","url":"private-link"}'))
 for (const auth of [secret, custom]) { const value = await (imagekit as any)._actions.get_file.run({ auth, propsValue: { file_id: 'id' } }); expect(value.fileId).toBe('id'); expect(value.url).toBeUndefined() }
 expect(f.mock.calls[1][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: `Basic ${btoa('private-key:')}` } })
})
it('routes the preserved Bannerbear V2 action to the V2 endpoint', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"uid":"image"}'))
 await (bannerbear as any)._actions.create_image_v2.run({ auth: secret, propsValue: { template: 't', modifications: [] } })
 expect(f.mock.calls[0][0]).toBe('https://api.bannerbear.com/v2/images'); expect(f.mock.calls[0][1]?.redirect).toBe('manual')
})
it.each([
 ['Ayrshare', ayrshare, 'get_post', custom, { postId: 'id' }],
 ['Bannerbear', bannerbear, 'get_account', secret, {}],
 ['ConvertAPI', convertapi, 'get_user', secret, {}],
 ['ImageKit', imagekit, 'get_file_details', custom, { fileId: 'id' }],
] as const)('%s client rejects redirects and provider error bodies before reading', async (_name, piece, action, auth, propsValue) => {
 const text = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({ status: 307, ok: false, text } as any).mockResolvedValueOnce({ status: 400, ok: false, text } as any)
 await expect((piece as any)._actions[action].run({ auth, propsValue })).rejects.toThrow('307'); await expect((piece as any)._actions[action].run({ auth, propsValue })).rejects.toThrow('400'); expect(text).not.toHaveBeenCalled(); expect(f.mock.calls.every(call => call[1]?.redirect === 'manual')).toBe(true)
})
it('preserves main Ayrshare publish payload and profile authentication', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"id":"p1"}'))
 await (ayrshare as any)._actions.publish_post.run({ auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', profileKey: 'profile' } }, propsValue: { post: 'hello', platforms: ['linkedin'] } })
 expect(f.mock.calls[0][0]).toBe('https://api.ayrshare.com/api/post'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer key', 'Profile-Key': 'profile' } }); expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toMatchObject({ post: 'hello', platforms: ['linkedin'] })
})
it('preserves main ConvertAPI base64 action and managed output', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"ConversionCost":1,"Files":[{"FileName":"out.pdf","FileData":"SGk="}]}'))
 const write = vi.fn(async () => ({ id: 'file' }))
 const result = await (convertapi as any)._actions.convert_file.run({ auth: secret, propsValue: { from_format: 'docx', to_format: 'pdf', file_name: 'input.docx', file_data: 'SGk=' }, files: { write } })
 expect(f.mock.calls[0][0]).toBe('https://v2.convertapi.com/convert/docx/to/pdf'); expect(f.mock.calls[0][1]?.redirect).toBe('manual'); expect(write).toHaveBeenCalledOnce(); expect(result.files[0].name).toBe('out.pdf')
})
it('accepts both Ayrshare post ID shapes and preserves their deletion confirmation contracts', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'))
 const actions = (ayrshare as any)._actions
 await actions.get_post.run({ auth: custom, propsValue: { id: 'legacy' } }); await actions.get_post.run({ auth: custom, propsValue: { postId: 'modern' } })
 expect(f.mock.calls[0][0]).toBe('https://api.ayrshare.com/api/post/legacy'); expect(f.mock.calls[1][0]).toBe('https://api.ayrshare.com/api/post/modern')
 await actions.delete_post.run({ auth: custom, propsValue: { id: 'legacy' } }); await expect(actions.delete_post.run({ auth: custom, propsValue: { postId: 'modern' } })).rejects.toThrow('Confirmation'); await actions.delete_post.run({ auth: custom, propsValue: { postId: 'modern', confirmation: 'DELETE modern' } })
 await expect(actions.get_post.run({ auth: custom, propsValue: { id: 'one', postId: 'two' } })).rejects.toThrow('must match')
})
it('accepts legacy and modern ImageKit deletion forms while retaining modern confirmation', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}')); const action = (imagekit as any)._actions.delete_file
 await action.run({ auth: custom, propsValue: { file_id: 'legacy' } }); await expect(action.run({ auth: custom, propsValue: { fileId: 'modern' } })).rejects.toThrow('Confirm'); await action.run({ auth: custom, propsValue: { fileId: 'modern', confirmFileId: 'modern' } })
 expect(f.mock.calls[0][0]).toBe('https://api.imagekit.io/v1/files/legacy'); expect(f.mock.calls[1][0]).toBe('https://api.imagekit.io/v1/files/modern')
})
it('accepts both Bannerbear image and template ID forms and legacy create/update fields', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}')); const a = (bannerbear as any)._actions
 await a.get_image.run({ auth: secret, propsValue: { uid: 'old' } }); await a.get_image.run({ auth: secret, propsValue: { imageId: 'new' } })
 await a.get_image_template.run({ auth: secret, propsValue: { uid: 'old' } }); await a.get_image_template.run({ auth: secret, propsValue: { templateId: 'new' } })
 await a.update_image_template.run({ auth: secret, propsValue: { uid: 'old', width: 100, height: 200 } }); expect(JSON.parse(f.mock.calls[4][1]?.body as string)).toEqual({ width: 100, height: 200 })
 await a.create_image.run({ auth: secret, propsValue: { template: 'old', objects: [{ name: 'title', text: 'hi' }] } }); expect(JSON.parse(f.mock.calls[5][1]?.body as string)).toEqual({ template: 'old', modifications: { objects: [{ name: 'title', text: 'hi' }] } })
 await a.create_image.run({ auth: secret, propsValue: { templateId: 'new', modifications: { objects: [] } } }); expect(JSON.parse(f.mock.calls[6][1]?.body as string)).toEqual({ template: 'new', modifications: { objects: [] } })
 await expect(a.get_image.run({ auth: secret, propsValue: { uid: 'one', imageId: 'two' } })).rejects.toThrow('must match')
})
it('rejects ImageKit upload redirects before reading response', async () => {
 const text = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 307, ok: false, text } as any)
 await expect((imagekit as any)._actions.upload_file.run({ auth: custom, propsValue: { file: 'SGk=', fileName: 'a.txt' } })).rejects.toThrow('307')
 expect(f.mock.calls[0][1]?.redirect).toBe('manual'); expect(text).not.toHaveBeenCalled()
})
