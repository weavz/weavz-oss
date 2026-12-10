import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function request(auth: unknown, path: string, body?: unknown) {
  const r = await fetch(`https://app.findymail.com/api${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!r.ok) throw new Error(`Findymail request failed (${r.status})`)
  return r.json()
}
function required(value: string, label: string) { if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new Error(`Invalid ${label}`); return value.trim() }
const email = () => Property.ShortText({ displayName: 'Email Address', required: true })
const verify = createAction({ name: 'verify_email', displayName: 'Verify Email', description: 'Verify an email address; consumes a verifier credit on credit-based plans.', requireAuth: true, props: { email: email() }, async run(c) { return request(c.auth, '/verify', { email: required(c.propsValue.email, 'email') }) } })
const find = createAction({ name: 'find_email', displayName: 'Find Email', description: 'Find an email using a name and company domain or name. A found email may consume a credit.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Full Name', required: true }), domain: Property.ShortText({ displayName: 'Company Domain or Name', required: true }) }, async run(c) { return request(c.auth, '/search/name', { name: required(c.propsValue.name, 'name'), domain: required(c.propsValue.domain, 'domain') }) } })
const reverse = createAction({ name: 'reverse_email', displayName: 'Reverse Email Lookup', description: 'Find a business profile for an email address; a match may consume a credit.', requireAuth: true, props: { email: email() }, async run(c) { return request(c.auth, '/search/reverse-email', { email: required(c.propsValue.email, 'email'), with_profile: false }) } })
const lists = createAction({ name: 'list_lists', displayName: 'List Lists', description: 'List saved lists.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/lists') } })
const createList = createAction({ name: 'create_list', displayName: 'Create List', description: 'Create a named list.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Name', required: true }) }, async run(c) { return request(c.auth, '/lists', { name: required(c.propsValue.name, 'name') }) } })
export const findymail = createPiece({ displayName: 'Findymail', description: 'Find and verify email addresses and manage lists.', logoUrl: 'https://weavz.io/integrations/findymail.svg', authors: [], categories: [PieceCategory.SALES_AND_CRM], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [verify, find, reverse, lists, createList], triggers: [] })
