import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

async function request(auth: unknown, path: string, params: Record<string, string> = {}) {
  const response = await fetch(`https://api.interzoid.com/${path}?${new URLSearchParams(params)}`, { redirect: 'manual', headers: { 'x-api-key': secretTextValue(auth), Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Interzoid request failed (${response.status})`)
  return response.json()
}
function bounded(value: string) { if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new Error('Provide a value of at most 500 characters'); return value.trim() }
const credits = createAction({ name: 'get_remaining_credits', displayName: 'Get Remaining Credits', description: 'Retrieve the remaining API credits.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'getremainingcredits') } })
const company = createAction({ name: 'get_company_match', displayName: 'Get Company Match Key', description: 'Generate a company similarity key; calls can consume credits.', requireAuth: true, props: { company: Property.ShortText({ displayName: 'Company Name', required: true }), algorithm: Property.StaticDropdown({ displayName: 'Algorithm', required: true, options: { options: ['wide', 'narrow', 'model-v4-wide', 'model-v4-narrow'].map(value => ({ label: value, value })) } }) }, async run(c) { const { company, algorithm } = c.propsValue; if (!['wide', 'narrow', 'model-v4-wide', 'model-v4-narrow'].includes(algorithm)) throw new Error('Invalid algorithm'); return request(c.auth, 'getcompanymatchadvanced', { company: bounded(company), algorithm }) } })
const name = createAction({ name: 'get_full_name_match', displayName: 'Get Full Name Match Key', description: 'Generate a similarity key for a full name; calls can consume credits.', requireAuth: true, props: { fullname: Property.ShortText({ displayName: 'Full Name', required: true }) }, async run(c) { return request(c.auth, 'getfullnamematch', { fullname: bounded(c.propsValue.fullname) }) } })
const email = createAction({ name: 'get_email_info', displayName: 'Get Email Information', description: 'Validate and enrich an email address; calls can consume credits.', requireAuth: true, props: { email: Property.ShortText({ displayName: 'Email', required: true }) }, async run(c) { return request(c.auth, 'getemailinfo', { email: bounded(c.propsValue.email) }) } })
export const interzoid = createPiece({ displayName: 'Interzoid', description: 'Match, validate, and enrich data with Interzoid.', logoUrl: 'https://weavz.io/integrations/interzoid.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API License Key', required: true }), actions: [credits, company, name, email], triggers: [] })
