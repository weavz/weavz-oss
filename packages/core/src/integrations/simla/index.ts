import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
type Credentials = { subdomain: string; apiKey: string }
const auth = PieceAuth.CustomAuth({ required: true, props: { subdomain: Property.ShortText({ displayName: 'Simla Subdomain', description: 'The subdomain in your account URL, without .simla.com.', required: true }), apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }) } })
const externalId = Property.ShortText({ displayName: 'Customer External ID', required: true })
const firstName = Property.ShortText({ displayName: 'First Name', required: false })
const lastName = Property.ShortText({ displayName: 'Last Name', required: false })
const email = Property.ShortText({ displayName: 'Email', required: false })
const id = (v: string) => { if (!/^[\w: -]{1,128}$/.test(v) || v.includes(' ')) throw new Error('Valid customer external ID required.'); return encodeURIComponent(v) }
function fields(first?: string, last?: string, mail?: string) { if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new Error('Valid email required.'); const result = { ...(first !== undefined ? { firstName: first } : {}), ...(last !== undefined ? { lastName: last } : {}), ...(mail !== undefined ? { email: mail } : {}) }; if (!Object.keys(result).length) throw new Error('Provide a customer field.'); return result }
const unknown = { status: 'unknown', message: 'Customer change may have succeeded. Check customer state before retrying.' } as const
async function request(authValue: unknown, path: string, body?: URLSearchParams) {
  const p = customAuthProps<Credentials>(authValue)
  if (typeof p.subdomain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p.subdomain) || typeof p.apiKey !== 'string' || !p.apiKey.trim()) throw new Error('Valid Simla connection required.')
  let r: Response
  try { r = await fetch(`https://${p.subdomain}.simla.com/api/v5/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'X-API-KEY': p.apiKey, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(body ? { body } : {}) }) } catch { if (body) return unknown; throw new Error('Simla request failed.') }
  if (body && r.status >= 500) return unknown
  if (!r.ok) throw new Error(`Simla request failed (${r.status}).${body ? ' Check customer state before retrying.' : ''}`)
  let result: unknown
  try { result = await r.json() } catch { if (body) return unknown; throw new Error('Unexpected Simla response.') }
  if (!result || typeof result !== 'object' || typeof (result as { success?: unknown }).success !== 'boolean') { if (body) return unknown; throw new Error('Simla did not confirm success.') }
  if ((result as { success: boolean }).success === false) throw new Error(body ? 'Simla rejected the request; check customer state before retrying.' : 'Simla rejected the request.')
  const redact = (v: unknown): unknown => { if (typeof v === 'string') return v.split(p.apiKey).join('[redacted]'); if (Array.isArray(v)) return v.map(redact); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k.split(p.apiKey).join('[redacted]'), redact(x)])); return v }
  return redact(result)
}
const get = createAction({ name: 'get_customer', displayName: 'Get Customer', description: 'Get a customer by external ID. Results can contain personal data.', requireAuth: true, props: { external_id: externalId }, async run(c) { return request(c.auth, `customers/${id(c.propsValue.external_id)}`) } })
const create = createAction({ name: 'create_customer', displayName: 'Create Customer', description: 'Create a customer. Check customer state before retrying uncertain requests.', requireAuth: true, props: { first_name: firstName, last_name: lastName, email }, async run(c) { const p=c.propsValue; return request(c.auth, 'customers/create', new URLSearchParams({ customer: JSON.stringify(fields(p.first_name,p.last_name,p.email)) })) } })
const update = createAction({ name: 'update_customer', displayName: 'Update Customer', description: 'Update customer name or email by external ID. Check customer state before retrying uncertain requests.', requireAuth: true, props: { external_id: externalId, first_name: firstName, last_name: lastName, email }, async run(c) { const p=c.propsValue; return request(c.auth, `customers/${id(p.external_id)}/edit`, new URLSearchParams({ by: 'externalId', customer: JSON.stringify(fields(p.first_name,p.last_name,p.email)) })) } })
const list = createAction({ name: 'list_orders', displayName: 'List Orders', description: 'Get the first page of orders; results can contain customer data.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'orders') } })
export const simla = createPiece({ displayName: 'Simla.com', description: 'Manage customers and review orders.', logoUrl: 'https://weavz.io/integrations/simla.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth, actions: [get, create, update, list], triggers: [] })
