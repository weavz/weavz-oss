import { afterEach, expect, it, vi } from 'vitest'
import { teamcamp } from '../../../packages/core/src/integrations/teamcamp'
import { zixflow } from '../../../packages/core/src/integrations/zixflow'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('posts a task comment with header authentication and returns only the confirmed ID', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"commentId":"c1","content":"hello"}'))
  const result = await (teamcamp as any)._actions.post_comment.run({ auth, propsValue: { taskId: 'task_1', content: 'hello' } })
  expect(f.mock.calls[0][0]).toBe('https://api.teamcamp.app/v1.0/task/task_1/comments')
  expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { apiKey: 'private-key' } })
  expect(JSON.parse(f.mock.calls[0][1]?.body as string)).toEqual({ content: 'hello' })
  expect(result).toEqual({ status: 'posted', commentId: 'c1' })
})
it('reports ambiguous comment outcomes and rejects redirects before reading a body', async () => {
  const json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ status: 302, ok: false, json } as any)
  const action = (teamcamp as any)._actions.post_comment; const context = { auth, propsValue: { taskId: 't', content: 'test' } }
  expect((await action.run(context)).status).toBe('unknown')
  await expect(action.run(context)).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled(); expect(f).toHaveBeenCalledTimes(2)
})
it('reads a Zixflow record with workspace Bearer key', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":true,"data":{}}'))
  await (zixflow as any)._actions.get_collection_record.run({ auth, propsValue: { collectionId: 'col', recordId: 'rec' } })
  expect(f.mock.calls[0][0]).toBe('https://api.zixflow.com/api/v1/collection-records/col/rec')
  expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
})
it('rejects invalid IDs before network and redirects before parsing', async () => {
  const json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 301, ok: false, json } as any)
  const action = (zixflow as any)._actions.get_collection_record
  await expect(action.run({ auth, propsValue: { collectionId: '../other', recordId: 'r' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
  await expect(action.run({ auth, propsValue: { collectionId: 'c', recordId: 'r' } })).rejects.toThrow('301'); expect(json).not.toHaveBeenCalled()
})
