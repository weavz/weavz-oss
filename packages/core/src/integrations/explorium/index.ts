import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

async function request(auth: unknown, path: string, body: unknown) {
  const response = await fetch(`https://api.explorium.ai/v1${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { api_key: secretTextValue(auth), Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Explorium request failed (${response.status})`)
  return response.json()
}
const match = createAction({
  name: 'match_businesses', displayName: 'Match Businesses', description: 'Find Explorium business IDs for up to 50 companies. This request may consume credits.', requireAuth: true,
  props: { businesses: Property.Array({ displayName: 'Businesses', description: 'Objects with a name, domain or URL.', required: true }) },
  async run(c) {
    const businesses = c.propsValue.businesses
    if (!Array.isArray(businesses) || businesses.length < 1 || businesses.length > 50) throw new Error('Provide 1–50 businesses')
    const clean = businesses.map((value: any) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Each business must be an object')
      const result: Record<string, string> = {}
      for (const key of ['name', 'domain', 'url']) {
        if (value[key] !== undefined) {
          if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 256) throw new Error(`Invalid ${key}`)
          result[key] = value[key].trim()
        }
      }
      if (!Object.keys(result).length) throw new Error('Provide a name, domain or URL')
      return result
    })
    return request(c.auth, '/businesses/match', { businesses_to_match: clean })
  },
})
function enrich(kind: 'firmographics' | 'technographics') {
  return createAction({ name: `enrich_${kind}`, displayName: `Enrich ${kind === 'firmographics' ? 'Firmographics' : 'Technographics'}`, description: 'Enrich a matched business. This request may consume credits.', requireAuth: true,
    props: { businessId: Property.ShortText({ displayName: 'Business ID', required: true }) },
    async run(c) {
      const business_id = c.propsValue.businessId
      if (!/^[a-f0-9]{32}$/.test(business_id)) throw new Error('Business ID must be 32 lowercase hexadecimal characters')
      return request(c.auth, `/businesses/${kind}/enrich`, { business_id })
    },
  })
}
export const explorium = createPiece({ displayName: 'Explorium', description: 'Match and enrich business records with Explorium.', logoUrl: 'https://weavz.io/integrations/explorium.svg', authors: [], categories: [PieceCategory.SALES_AND_CRM], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [match, enrich('firmographics'), enrich('technographics')], triggers: [] })
