import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
type P = Record<string, unknown>
function credentials(auth: unknown) {
 const p = customAuthProps<P>(auth, 'Benchmark Email connection')
 if (typeof p.apiKey !== 'string' || !p.apiKey.trim()) throw new Error('Benchmark Email API key is required.')
 if (typeof p.baseUrl !== 'string') throw new Error('Benchmark Email regional API URL is required.')
 let url: URL; try { url = new URL(p.baseUrl) } catch { throw new Error('Invalid Benchmark Email API URL.') }
 if (url.protocol !== 'https:' || !/^api-[a-z0-9]+(?:-[a-z0-9]+)+\.benchmarkemail\.io$/.test(url.hostname) || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid Benchmark Email regional API URL.')
 return { apiKey: p.apiKey, baseUrl: url.origin }
}
async function call(auth: unknown, path: string, method = 'GET', body?: P) {
 const p = credentials(auth)
 const r = await fetch(`${p.baseUrl}/api${path}`, { method, redirect: 'manual', headers: { 'X-API-Key': p.apiKey, 'User-Agent': 'Weavz/1.0', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
 if (!r.ok) throw new Error(`Benchmark Email request failed (${r.status}).`)
 const raw = await r.text(); if (!raw) return { success: true }; try { return JSON.parse(raw) } catch { throw new Error('Benchmark Email returned invalid JSON.') }
}
const t = (displayName: string, required = false) => Property.ShortText({ displayName, required })
const id = (v: unknown) => { if (typeof v !== 'string' || !v.trim()) throw new Error('ID is required.'); return encodeURIComponent(v) }
const structures = createAction({ name: 'list_contact_structures', displayName: 'List Contact Structures', description: 'Get contact field definitions and IDs.', requireAuth: true, props: {}, async run(c) { return call(c.auth, '/contact-structure') } })
const lists = createAction({ name: 'list_lists', displayName: 'List Lists', description: 'Get contact lists.', requireAuth: true, props: { structure_id: t('Contact Structure ID', true) }, async run(c) { return call(c.auth, `/contact-structure/${id(c.propsValue.structure_id)}/lists/all`) } })
const get = createAction({ name: 'get_contact', displayName: 'Get Contact', description: 'Get a contact by ID.', requireAuth: true, props: { contact_id: t('Contact ID', true) }, async run(c) { return call(c.auth, `/contact/${id(c.propsValue.contact_id)}`) } })
const add = createAction({ name: 'create_contact', displayName: 'Create Contact', description: 'Create a contact using a contact structure, optional fields and lists.', requireAuth: true, props: { email: t('Email', true), structure_id: t('Contact Structure ID', true), fields: Property.Json({ displayName: 'Field Values', required: false }), lists: Property.Json({ displayName: 'Lists', required: false }) }, async run(c) { const p = c.propsValue; return call(c.auth, '/contact', 'POST', { key: p.email, contactStructureId: p.structure_id, ...(p.fields ? { fields: p.fields } : {}), ...(p.lists ? { lists: p.lists } : {}) }) } })
const update = createAction({ name: 'replace_contact', displayName: 'Replace Contact', description: 'Replace the full contact. Fetch it first and include its current __v; omitted fields are removed.', requireAuth: true, props: { contact_id: t('Contact ID', true), contact: Property.Json({ displayName: 'Complete Contact', required: true }) }, async run(c) { const p = c.propsValue; if (!p.contact || typeof p.contact !== 'object' || Array.isArray(p.contact) || typeof (p.contact as P).__v !== 'number') throw new Error('Complete contact object with current __v is required.'); return call(c.auth, `/contact/${id(p.contact_id)}`, 'PUT', p.contact as P) } })
const unsubscribe = createAction({ name: 'unsubscribe_contact', displayName: 'Unsubscribe Contact', description: 'Mark a contact inactive and unsubscribed. The API cannot reactivate inactive contacts.', requireAuth: true, props: { contact_id: t('Contact ID', true) }, async run(c) { return call(c.auth, `/contact/${id(c.propsValue.contact_id)}`, 'PATCH', { status: { primary: 'Inactive', secondary: 'Unsubscribe' } }) } })
const remove = createAction({ name: 'delete_contact', displayName: 'Delete Contact', description: 'Delete a contact.', requireAuth: true, props: { contact_id: t('Contact ID', true) }, async run(c) { return call(c.auth, `/contact/${id(c.propsValue.contact_id)}`, 'DELETE') } })
const campaigns = createAction({ name: 'list_campaigns', displayName: 'List Campaigns', description: 'Get campaigns; sending is performed in Benchmark Email.', requireAuth: true, props: {}, async run(c) { return call(c.auth, '/email/campaign') } })
export const benchmarkEmail = createPiece({ displayName: 'Benchmark Email', description: 'Manage contacts and marketing campaigns.', logoUrl: 'https://weavz.io/integrations/benchmark-email.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.CustomAuth({ displayName: 'Regional API Key', description: 'Find your regional base URL and scoped key in Benchmark Email API settings.', required: true, props: { baseUrl: Property.ShortText({ displayName: 'Regional API Base URL', required: true }), apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }) } }), actions: [structures, lists, get, add, update, unsubscribe, remove, campaigns], triggers: [] })
