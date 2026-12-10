import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps, oauthAccessToken } from '../auth-helpers'
const oauth = PieceAuth.OAuth2({ displayName: 'Addressfinder OAuth2', description: 'For Business or Enterprise projects, configure an OAuth client in your custom OAuth apps.', required: true, authUrl: 'https://api.addressfinder.io/oauth/token', tokenUrl: 'https://api.addressfinder.io/oauth/token', scope: [] })
;(oauth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(oauth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'
const keySecret = PieceAuth.CustomAuth({ displayName: 'Addressfinder API Key and Secret', required: true, props: { key: Property.ShortText({ displayName: 'API Key', required: true }), secret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }) } })
async function request(auth: unknown, path: string, values: Record<string, unknown>) {
  const url = new URL(`https://api.addressfinder.io${path}`)
  let authorization: string
  const value = auth as { access_token?: string; props?: { access_token?: string } }
  if (value?.access_token || value?.props?.access_token) authorization = `Bearer ${oauthAccessToken(auth)}`
  else { const a = customAuthProps<{ key: string; secret: string }>(auth, 'Addressfinder authentication'); if (!a.key?.trim() || !a.secret?.trim()) throw new Error('Addressfinder API key and secret are required.'); url.searchParams.set('key', a.key); authorization = a.secret }
  for (const [k,v] of Object.entries(values)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
  url.searchParams.set('format','json')
  const response = await fetch(url, { headers: { Authorization: authorization, Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Addressfinder request failed (${response.status})`)
  const result = await response.json() as { success?: boolean; error_code?: unknown }
  if (result.success === false) throw new Error(`Addressfinder request failed (provider code ${String(result.error_code ?? 'unknown')})`)
  return result
}
const search = createAction({ name: 'search_au_addresses', displayName: 'Search Australian Addresses', description: 'Search Australian addresses; use the result ID with Get Address Metadata.', requireAuth: true, props: { q: Property.ShortText({ displayName: 'Address Query', required: true }), max: Property.Number({ displayName: 'Maximum Results', required: false }), state_codes: Property.ShortText({ displayName: 'State Codes', description: 'Comma-separated Australian state codes.', required: false }) }, async run(c) { return request(c.auth, '/api/au/address/autocomplete', c.propsValue) } })
const metadata = createAction({ name: 'get_au_address_metadata', displayName: 'Get Australian Address Metadata', description: 'Resolve an address ID returned by address autocomplete.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'Address ID', required: true }), gps: Property.Checkbox({ displayName: 'Include Coordinates', required: false }) }, async run(c) { return request(c.auth, '/api/au/address/metadata', { id: c.propsValue.id, gps: c.propsValue.gps ? '1' : undefined }) } })
const verify = createAction({ name: 'verify_au_address', displayName: 'Verify Australian Address', description: 'Verify an Australian address. The request may consume credits.', requireAuth: true, props: { q: Property.ShortText({ displayName: 'Full Address', required: true }), gnaf: Property.Checkbox({ displayName: 'Use GNAF', required: false }) }, async run(c) { return request(c.auth, '/api/au/address/v2/verification', { q: c.propsValue.q, gnaf: c.propsValue.gnaf ? '1' : undefined }) } })
const phone = createAction({ name: 'verify_phone', displayName: 'Verify Phone Number', description: 'Verify a phone number; the request may consume credits.', requireAuth: true, props: { phone_number: Property.ShortText({ displayName: 'Phone Number', required: true }), default_country_code: Property.ShortText({ displayName: 'Default Country Code', description: 'For example AU.', required: false }) }, async run(c) { return request(c.auth, '/api/phone/v1/verification', c.propsValue) } })
export const addressfinder = createPiece({ displayName: 'Addressfinder', description: 'Find and verify Australian addresses and phone numbers.', logoUrl: 'https://weavz.io/integrations/addressfinder.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: [oauth, keySecret], actions: [search, metadata, verify, phone], triggers: [] })
