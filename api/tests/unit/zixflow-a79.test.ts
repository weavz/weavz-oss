import { afterEach, expect, it, vi } from 'vitest'
import { zixflow } from '../../../packages/core/src/integrations/zixflow'
afterEach(() => vi.restoreAllMocks())
it('does not report provider-level failure as success or expose error contents', async () => {
 vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":false,"message":"private-key"}'))
 await expect((zixflow as any)._actions.list_collections.run({ auth: { type: 'SECRET_TEXT', secret_text: 'private-key' }, propsValue: {} })).rejects.toThrow('Zixflow reported an unsuccessful request')
})
it('returns a successful documented result', async () => {
 vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":true,"data":[{"_id":"c1","name":"People"}]}'))
 const result = await (zixflow as any)._actions.list_collections.run({ auth: { type: 'SECRET_TEXT', secret_text: 'private-key' }, propsValue: {} })
 expect(result).toEqual({ status: true, data: [{ _id: 'c1', name: 'People' }] })
})
