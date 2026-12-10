import { afterEach, expect, it, vi } from 'vitest'
import { fireberry } from '../../../packages/core/src/integrations/fireberry'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('sends the per-user token and pagination, and returns only account metadata', async () => {
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, data: { Records: [{ accountid: 'id', accountname: 'Company', emailaddress1: 'secret@example.test' }], Total_Records: 1, Page_Number: 1, Page_Size: 20 } })))
 const result = await (fireberry as any)._actions.list_accounts.run({ auth, propsValue: { page: 1, pageSize: 20 } })
 const url = new URL(f.mock.calls[0][0] as string); expect(url.pathname).toBe('/api/record/account'); expect(url.searchParams.get('pagesize')).toBe('20'); expect(url.searchParams.get('pagenumber')).toBe('1'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { tokenid: 'private-key' } }); expect(result.accounts).toEqual([{ id: 'id', name: 'Company' }]); expect(JSON.stringify(result)).not.toContain('secret@example.test')
})
it('rejects invalid pagination without fetch and refuses redirects before body parsing', async () => {
 const json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 302, ok: false, json } as any); const a = (fireberry as any)._actions.list_accounts
 await expect(a.run({ auth, propsValue: { page: 11, pageSize: 50 } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled(); await expect(a.run({ auth, propsValue: { page: 1, pageSize: 50 } })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled()
})
it('does not treat provider-level errors as successful results', async () => {
 vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"success":false,"message":"private-key"}'))
 await expect((fireberry as any)._actions.list_accounts.run({ auth, propsValue: { page: 1, pageSize: 20 } })).rejects.toThrow('unsuccessful or invalid response')
})
