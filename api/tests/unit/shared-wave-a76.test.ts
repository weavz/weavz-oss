import { afterEach, expect, it, vi } from 'vitest'
import { sendfox } from '../../../packages/core/src/integrations/sendfox'
import { pushbullet } from '../../../packages/core/src/integrations/pushbullet'
const auth = { type: 'OAUTH2', props: { access_token: 'private-token' } }
afterEach(() => vi.restoreAllMocks())
it('lists SendFox lists using the stored OAuth access token', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"data":[{"id":1,"name":"List","api_key":"secret"}],"total":1}'))
 const result = await (sendfox as any)._actions.list_lists.run({ auth, propsValue: {} })
 expect(f.mock.calls[0][0]).toBe('https://api.sendfox.com/lists'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-token' } }); expect(result.lists[0]).toMatchObject({ id: 1, name: 'List' }); expect(JSON.stringify(result)).not.toContain('secret')
})
it('sends a Pushbullet note and does not claim delivery', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"iden":"p1","body":"test"}'))
 const result = await (pushbullet as any)._actions.send_note.run({ auth, propsValue: { title: 'Title', body: 'test' } })
 expect(f.mock.calls[0][0]).toBe('https://api.pushbullet.com/v2/pushes'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-token' } }); expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual({ type: 'note', title: 'Title', body: 'test' }); expect(result).toEqual({ status: 'created', id: 'p1', delivery: 'unconfirmed' })
})
it('keeps uncertain sends uncertain and rejects redirects before parsing', async () => {
 const json = vi.fn(); vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ status: 302, ok: false, json } as any)
 const a = (pushbullet as any)._actions.send_note, c = { auth, propsValue: { title: 'Title', body: 'test' } }
 expect((await a.run(c)).status).toBe('unknown'); await expect(a.run(c)).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled()
})
it('rejects blank notes before contacting provider', async () => { const f = vi.spyOn(globalThis, 'fetch'); await expect((pushbullet as any)._actions.send_note.run({ auth, propsValue: { title: '', body: 'test' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
