import { afterEach, expect, it, vi } from 'vitest'
import { payhip } from '../../../packages/core/src/integrations/payhip'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const action = (payhip as any)._actions.create_product_coupon
const context = { auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { code: 'SUMMER', productKey: 'p1', percentOff: 10 } }
it('reports an ambiguous outcome after malformed successful responses without leaking body', async () => {
  for (const body of ['private body', '', 'null', '[]']) {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(body, { status: 200 }))
    expect(await action.run(context)).toEqual({ status: 'unknown', responseDiagnostic: 'Provider response unavailable; the coupon may have been created.' })
  }
  const response = new Response(null, { status: 200 })
  vi.spyOn(response, 'json').mockRejectedValue(new Error('private failure'))
  globalThis.fetch = vi.fn().mockResolvedValue(response)
  expect(await action.run(context)).toEqual({ status: 'unknown', responseDiagnostic: 'Provider response unavailable; the coupon may have been created.' })
})
it('preserves structured provider responses including errors and rejects HTTP errors', async () => {
  globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response('{"error":"code already exists"}')).mockResolvedValueOnce(new Response('{"data":{"id":5}}')).mockResolvedValueOnce(new Response('private body',{status:400}))
  expect(await action.run(context)).toEqual({error:'code already exists'})
  expect(await action.run(context)).toEqual({data:{id:5}})
  await expect(action.run(context)).rejects.toThrow('Payhip request failed (400)')
})
