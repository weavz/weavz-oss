import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const quote = createAction({
  name: 'get_swap_quote', displayName: 'Get Swap Quote',
  description: 'Request an indicative exact-input quote. Amounts are in token base units; quotes expire and execution price, fees and availability may change. This does not sign or submit a trade.',
  requireAuth: true,
  props: {
    tokenIn: Property.ShortText({ displayName: 'Input Token Address', required: true }),
    tokenOut: Property.ShortText({ displayName: 'Output Token Address', required: true }),
    tokenInChainId: Property.Number({ displayName: 'Input Chain ID', required: true }),
    tokenOutChainId: Property.Number({ displayName: 'Output Chain ID', required: true }),
    amount: Property.ShortText({ displayName: 'Input Amount in Base Units', required: true }),
    swapper: Property.ShortText({ displayName: 'Wallet Address', required: true }),
    slippageTolerance: Property.Number({ displayName: 'Slippage Tolerance (%)', description: 'Percentage, for example 0.5 means 0.5%.', required: true }),
  },
  async run(c) {
    const p = c.propsValue
    if (![p.tokenIn, p.tokenOut, p.swapper].every(v => /^0x[0-9a-fA-F]{40}$/.test(v)) || !/^[1-9]\d{0,77}$/.test(p.amount) || ![p.tokenInChainId, p.tokenOutChainId].every(v => Number.isSafeInteger(v) && v > 0) || !Number.isFinite(p.slippageTolerance) || p.slippageTolerance <= 0 || p.slippageTolerance > 100) throw new Error('Invalid address, chain ID, amount or slippage')
    const key = secretTextValue(c.auth)
    const r = await fetch('https://trade-api.gateway.uniswap.org/v1/quote', { method: 'POST', redirect: 'manual', headers: { 'x-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ type: 'EXACT_INPUT', tokenIn: p.tokenIn, tokenOut: p.tokenOut, tokenInChainId: p.tokenInChainId, tokenOutChainId: p.tokenOutChainId, amount: p.amount, swapper: p.swapper, slippageTolerance: p.slippageTolerance }) })
    if (r.status >= 300 && r.status < 400) throw new Error(`Uniswap quote request failed (${r.status})`)
    if (!r.ok) throw new Error(`Uniswap quote request failed (${r.status})`)
    const data = await r.json() as { routing?: unknown; quote?: { input?: { amount?: unknown; token?: unknown }; output?: { amount?: unknown; token?: unknown; minimumAmount?: unknown }; quoteId?: unknown } }
    if (!data || typeof data !== 'object' || !data.quote || typeof data.quote !== 'object') throw new Error('Invalid Uniswap quote response')
    const { input, output } = data.quote
    return { routing: data.routing, quoteId: data.quote.quoteId, input: input && { amount: input.amount, token: input.token }, output: output && { amount: output.amount, token: output.token, minimumAmount: output.minimumAmount }, notice: 'Indicative quote only; prices and fees may change. No transaction was signed or submitted.' }
  },
})
export const uniswap = createPiece({ displayName: 'Uniswap', description: 'Get indicative token swap quotes from the Uniswap Trading API.', logoUrl: 'https://weavz.io/integrations/uniswap.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'Trading API Key', required: true }), actions: [quote], triggers: [] })
