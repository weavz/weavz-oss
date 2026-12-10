import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const auth = PieceAuth.SecretText({ displayName: 'Marketing API Key', required: true })
const contactId = Property.ShortText({ displayName: 'Contact ID', description: 'Opaque contact ID, not email.', required: true })
const firstName = Property.ShortText({ displayName: 'First Name', required: false })
const lastName = Property.ShortText({ displayName: 'Last Name', required: false })
const id = (value: string) => { if (!/^[a-z0-9_-]{1,128}$/i.test(value)) throw new Error('Valid contact ID required.'); return value }
const names = (first?: string, last?: string) => { if ((first?.length || 0) > 25 || (last?.length || 0) > 25) throw new Error('Names must be at most 25 characters.'); return { ...(first !== undefined ? { first_name: first } : {}), ...(last !== undefined ? { last_name: last } : {}) } }
async function request(authValue: unknown, path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', body?: object) {
  const key = secretTextValue(authValue)
  let response: Response
  try { response = await fetch(`https://cloudapi.mailercloud.com/v1/${path}`, { method, redirect: 'manual', headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch { throw new Error(method === 'GET' ? 'Mailercloud request failed.' : 'Mailercloud outcome unknown; check the contact before retrying.') }
  if (!response.ok) throw new Error(`Mailercloud request failed (${response.status}).${method === 'GET' ? '' : ' Check the contact before retrying.'}`)
  let result: unknown
  try { result = await response.json() } catch { throw new Error(method === 'GET' ? 'Unexpected Mailercloud response.' : 'Unexpected Mailercloud response; check the contact before retrying.') }
  if (method === 'POST') { const created = result as {id?: unknown}; if (response.status !== 201 || typeof created?.id !== 'string' || !created.id) throw new Error('Mailercloud did not confirm creation; check before retrying.'); return { id: created.id.split(key).join('[redacted]') } }
  if (method !== 'GET') return { provider_responded: true, status: 'check_contact_state' }
  const redact = (v: unknown): unknown => { if (typeof v === 'string') return v.split(key).join('[redacted]'); if (Array.isArray(v)) return v.map(redact); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k.split(key).join('[redacted]'), redact(x)])); return v }
  return redact(result)
}
const get = createAction({ name: 'get_contact', displayName: 'Get Contact', description: 'Get a contact by ID; results may contain personal data.', requireAuth: true, props: { contact_id: contactId }, async run(c) { return request(c.auth, `contacts/${id(c.propsValue.contact_id)}`, 'GET') } })
const create = createAction({ name: 'create_contact', displayName: 'Create Contact', description: 'Add a consented contact to a list. Adding to a suppression list may remove the contact from active lists and can trigger automations.', requireAuth: true, props: { email: Property.ShortText({ displayName: 'Email', required: true }), list_id: Property.ShortText({ displayName: 'List ID', required: true }), first_name: firstName, last_name: lastName }, async run(c) { const p = c.propsValue; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email) || p.email.length > 200 || !p.list_id.trim()) throw new Error('Valid email and list ID required.'); return request(c.auth, 'contacts', 'POST', { email: p.email, list_id: p.list_id, ...names(p.first_name, p.last_name) }) } })
const update = createAction({ name: 'update_contact', displayName: 'Update Contact Name', description: 'Update a contact name by ID. Check the contact before retrying an uncertain request.', requireAuth: true, props: { contact_id: contactId, first_name: firstName, last_name: lastName }, async run(c) { const p = c.propsValue; const contact = id(p.contact_id); if (p.first_name === undefined && p.last_name === undefined) throw new Error('Provide a name to update.'); return request(c.auth, `contacts/${contact}`, 'PUT', names(p.first_name, p.last_name)) } })
const remove = createAction({ name: 'delete_contact', displayName: 'Delete Contact', description: 'Delete a contact by ID. Check its state before retrying an uncertain request.', requireAuth: true, props: { contact_id: contactId }, async run(c) { return request(c.auth, `contacts/${id(c.propsValue.contact_id)}`, 'DELETE') } })
export const mailercloud = createPiece({ displayName: 'Mailercloud', description: 'Manage email marketing contacts.', logoUrl: 'https://weavz.io/integrations/mailercloud.svg', authors: [], categories: [PieceCategory.MARKETING], auth, actions: [get, create, update, remove], triggers: [] })
