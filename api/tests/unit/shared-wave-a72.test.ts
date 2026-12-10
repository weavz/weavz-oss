import { afterEach, expect, it, vi } from 'vitest'
import { uniswap } from '../../../packages/core/src/integrations/uniswap'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
const propsValue = { tokenIn: '0x' + '1'.repeat(40), tokenOut: '0x' + '2'.repeat(40), tokenInChainId: 1, tokenOutChainId: 1, amount: '1000000', swapper: '0x' + '3'.repeat(40), slippageTolerance: 0.5 }
afterEach(() => vi.restoreAllMocks())
it('requests an exact-input quote and strips signable transaction and order data', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ routing: 'CLASSIC', quote: { quoteId: 'q', input: { amount: '1000000', token: propsValue.tokenIn }, output: { amount: '10', token: propsValue.tokenOut, minimumAmount: '9' }, encodedOrder: 'secret-order' }, swapTransaction: { data: 'signable-data' } })))
  const result = await (uniswap as any)._actions.get_swap_quote.run({ auth, propsValue })
  expect(fetcher.mock.calls[0][0]).toBe('https://trade-api.gateway.uniswap.org/v1/quote')
  expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { 'x-api-key': 'private-key' } })
  expect(JSON.parse(fetcher.mock.calls[0][1]?.body as string)).toEqual({ ...propsValue, type: 'EXACT_INPUT' })
  expect(result.output.minimumAmount).toBe('9'); expect(JSON.stringify(result)).not.toContain('signable-data'); expect(JSON.stringify(result)).not.toContain('secret-order')
})
it('rejects invalid parameters before contacting the provider', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch'); const action = (uniswap as any)._actions.get_swap_quote
  for (const input of [{ amount: '1.5' }, { tokenIn: '../x' }, { slippageTolerance: 0 }, { tokenInChainId: -1 }]) await expect(action.run({ auth, propsValue: { ...propsValue, ...input } })).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
})
it('rejects redirect responses before parsing the body', async () => {
  const json = vi.fn(); vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 302, ok: false, json } as any)
  await expect((uniswap as any)._actions.get_swap_quote.run({ auth, propsValue })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled()
})
