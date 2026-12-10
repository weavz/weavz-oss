import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
async function request(auth: unknown, endpoint: string, body: unknown) {
  const a = customAuthProps<{ webApiKey: string; appKey: string }>(auth)
  if (!a.webApiKey || !a.appKey || /[\r\n]/.test(a.webApiKey + a.appKey)) throw new Error('Both API keys are required')
  const r = await fetch(`https://v2.api.finerworks.com/v3/${endpoint}`, { method: 'POST', redirect: 'manual', headers: { web_api_key: a.webApiKey, app_key: a.appKey, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`FinerWorks request failed (${r.status})`)
  return r.json()
}
const details = createAction({ name: 'get_product_details', displayName: 'Get Product Details', description: 'Look up details for product SKUs. Inspect returned descriptions for unavailable SKUs.', requireAuth: true, props: { skus: Property.Array({ displayName: 'Product SKUs', required: true }) }, async run(c) { const skus = c.propsValue.skus; if (!Array.isArray(skus) || skus.length < 1 || skus.length > 50 || skus.some(x => typeof x !== 'string' || !x.trim() || x.length > 200)) throw new Error('Provide 1–50 valid SKUs'); return request(c.auth, 'get_product_details', skus.map(x => ({ product_sku: (x as string).trim() }))) } })
export const finerworks = createPiece({ displayName: 'FinerWorks', description: 'Look up FinerWorks product details.', logoUrl: 'https://weavz.io/integrations/finerworks.svg', authors: [], categories: [PieceCategory.COMMERCE], auth: PieceAuth.CustomAuth({ displayName: 'FinerWorks API Keys', required: true, props: { webApiKey: PieceAuth.SecretText({ displayName: 'Web API Key', required: true }), appKey: PieceAuth.SecretText({ displayName: 'App Key', required: true }) } }), actions: [details], triggers: [] })
