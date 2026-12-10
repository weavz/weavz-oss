import { afterEach, expect, it, vi } from 'vitest'
import { formsite } from '../../../packages/core/src/integrations/formsite'
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => vi.unstubAllGlobals())
it('preserves result data and exposes pagination response headers', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ id: '1' }] }), { headers: { 'Pagination-Limit': '100', 'Pagination-Page-Current': '2', 'Pagination-Page-Last': '4' } })); vi.stubGlobal('fetch', f)
 const data = await formsite.getAction('get_form_results')!.run({ auth, propsValue: { server: 'fs18', user_directory: 'u', form_directory: 'f', page: 2 } } as never)
 expect(data).toEqual({ results: [{ id: '1' }], pagination: { limit: 100, page: 2, lastPage: 4 } })
 expect(f.mock.calls[0][1].redirect).toBe('manual')
})
it('preserves old response shape if pagination headers are unavailable', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"results":[]}')))
 await expect(formsite.getAction('get_form_results')!.run({ auth, propsValue: { server: 'fs18', user_directory: 'u', form_directory: 'f' } } as never)).resolves.toEqual({ results: [] })
})
