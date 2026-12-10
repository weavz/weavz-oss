import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function request(auth: unknown, path: string, body?: unknown) {
  const key = secretTextValue(auth)
  if (!/^[a-f0-9]{24}$/i.test(key)) throw new Error('API key must be 24 hexadecimal characters')
  const r = await fetch(`https://api.genderapi.io/api/v2${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!r.ok) throw new Error(`GenderAPI.io request failed (${r.status}); check billing status before retrying`)
  const result = await r.json() as any
  if (result?.meta?.access?.mode !== 'api_key') throw new Error('API key not accepted; a shared trial credit may have been used')
  return result
}
function prediction(type: 'name' | 'email' | 'username') { return createAction({ name: `predict_${type}`, displayName: `Predict from ${type === 'name' ? 'Name' : type === 'email' ? 'Email' : 'Username'}`, description: 'Estimate an association from the supplied input, not a self-declared gender. A lookup consumes credits even for unknown results.', requireAuth: true, props: { value: Property.ShortText({ displayName: type === 'name' ? 'Name' : type === 'email' ? 'Email' : 'Username', required: true }), country: Property.ShortText({ displayName: 'Country Code', description: 'Optional two-letter country code.', required: false }) }, async run(c) { const { value, country } = c.propsValue; if (!value.trim() || value.length > 500 || (country && !/^[A-Za-z]{2}$/.test(country))) throw new Error('Invalid input or country'); return request(c.auth, '/gender', { type, value: value.trim(), ...(country ? { country: country.toUpperCase() } : {}), options: { ai_mode: 'off' } }) } }) }
const usage = createAction({ name: 'get_usage', displayName: 'Get Usage', description: 'Get account credit usage.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/usage') } })
export const genderapiIo = createPiece({ displayName: 'GenderAPI.io', description: 'Estimate name-associated gender and check credit usage.', logoUrl: 'https://weavz.io/integrations/genderapi-io.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [prediction('name'), prediction('email'), prediction('username'), usage], triggers: [] })
