import { afterEach, describe, expect, it, vi } from 'vitest'
import { bouncer } from '../../../packages/core/src/integrations/bouncer'
const original = globalThis.fetch
const actions = bouncer._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Bouncer', () => {
  it('creates a batch with the stored key and provider payload', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"batchId":"b1"}')); globalThis.fetch = f
    await actions.create_batch.run({ auth, propsValue: { emails: ['a@example.com'] } })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toBe('https://api.usebouncer.com/v1.1/email/verify/batch'); expect(init.headers['x-api-key']).toBe('key'); expect(JSON.parse(init.body)).toEqual([{ email: 'a@example.com' }])
  })
  it('rejects the documented finish error envelope returned with HTTP 200', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: '400', error: 'Bad Request', message: 'batch has to be running to finish' }), { status: 200 }))
    await expect(actions.finish_batch.run({ auth, propsValue: { batch_id: 'b1' } })).rejects.toThrow('Bouncer could not finish the batch (400)')
  })
  it('deletes a batch and handles an empty response', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 })); globalThis.fetch = f
    await expect(actions.delete_batch.run({ auth, propsValue: { batch_id: 'b/1' } })).resolves.toEqual({ success: true })
    expect(String(f.mock.calls[0][0])).toContain('/batch/b%2F1'); expect(f.mock.calls[0][1].method).toBe('DELETE')
  })
})
