import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const text = (displayName: string, required = true) => Property.ShortText({ displayName, required })
async function request(auth: unknown, path: string, body: object) {
 const r = await fetch(`https://app.icypeas.com/api/${path}`, { method: 'POST', redirect: 'manual', headers: { Authorization: secretTextValue(auth), 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
 if (!r.ok) throw new Error(`Icypeas request failed (${r.status}).`)
 const result = await r.json() as { success?: boolean }; if (result.success !== true) throw new Error('Icypeas rejected the request; check inputs and account access.')
 return result
}
const find = createAction({ name: 'find_email', displayName: 'Find Professional Email', description: 'Start an asynchronous search; consumes credits when an email is found.', requireAuth: true, props: { firstname: text('First Name', false), lastname: text('Last Name', false), domain: text('Company Domain or Name') }, async run(c) { const p = c.propsValue; if (!p.firstname?.trim() && !p.lastname?.trim()) throw new Error('Provide a first or last name.'); return request(c.auth, 'email-search', { firstname: p.firstname || '', lastname: p.lastname || '', domainOrCompany: p.domain }) } })
const verify = createAction({ name: 'verify_email', displayName: 'Verify Email', description: 'Start an asynchronous verification; consumes provider credits.', requireAuth: true, props: { email: text('Email') }, async run(c) { return request(c.auth, 'email-verification', { email: c.propsValue.email }) } })
const domain = createAction({ name: 'search_domain', displayName: 'Search Domain', description: 'Find role-based addresses for a company domain; consumes credits when found.', requireAuth: true, props: { domain: text('Company Domain or Name') }, async run(c) { return request(c.auth, 'domain-search', { domainOrCompany: c.propsValue.domain }) } })
const result = createAction({ name: 'get_search_result', displayName: 'Get Search Result', description: 'Get the status and result of a previously started search.', requireAuth: true, props: { search_id: text('Search ID') }, async run(c) { return request(c.auth, 'bulk-single-searchs/read', { id: c.propsValue.search_id }) } })
export const icypeas = createPiece({ displayName: 'Icypeas', description: 'Find and verify professional email addresses.', logoUrl: 'https://weavz.io/integrations/icypeas.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [find, verify, domain, result], triggers: [] })
