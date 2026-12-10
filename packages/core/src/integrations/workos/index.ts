import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

async function request(auth: unknown, path: string, method = 'GET', body?: unknown) {
  const r = await fetch(`https://api.workos.com${path}`, { method, redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (r.status >= 300 && r.status < 400) throw new Error(`WorkOS request failed (${r.status})`)
  if (!r.ok) throw new Error(`WorkOS request failed (${r.status})`)
  const value = await r.json() as any
  // Domain verification tokens are credentials: return only organization identity and metadata.
  const project = (o: any) => Object.fromEntries(['id', 'object', 'name', 'external_id', 'metadata', 'created_at', 'updated_at'].filter(k => Object.hasOwn(o ?? {}, k)).map(k => [k, o[k]]))
  return Array.isArray(value?.data) ? { data: value.data.map(project), list_metadata: value.list_metadata } : project(value)
}
const id = () => Property.ShortText({ displayName: 'Organization ID', required: true })
function checked(v: string) { if (!/^org_[A-Za-z0-9]{1,100}$/.test(v)) throw new Error('Invalid organization ID'); return v }
const list = createAction({ name: 'list_organizations', displayName: 'List Organizations', description: 'List organizations in this environment.', requireAuth: true, props: { limit: Property.Number({ displayName: 'Limit', required: false }) }, async run(c) { const n = c.propsValue.limit ?? 10; if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('Invalid limit'); return request(c.auth, `/organizations?limit=${n}`) } })
const get = createAction({ name: 'get_organization', displayName: 'Get Organization', description: 'Get an organization by ID.', requireAuth: true, props: { id: id() }, async run(c) { return request(c.auth, `/organizations/${checked(c.propsValue.id)}`) } })
const create = createAction({ name: 'create_organization', displayName: 'Create Organization', description: 'Create an organization with a name and optional external ID.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Name', required: true }), externalId: Property.ShortText({ displayName: 'External ID', required: false }) }, async run(c) { const { name, externalId } = c.propsValue; if (!name.trim() || name.length > 255 || (externalId && externalId.length > 255)) throw new Error('Invalid organization'); return request(c.auth, '/organizations', 'POST', { name, ...(externalId ? { external_id: externalId } : {}) }) } })
const update = createAction({ name: 'update_organization', displayName: 'Update Organization', description: 'Update an organization name.', requireAuth: true, props: { id: id(), name: Property.ShortText({ displayName: 'Name', required: true }) }, async run(c) { const { id, name } = c.propsValue; if (!name.trim() || name.length > 255) throw new Error('Invalid name'); return request(c.auth, `/organizations/${checked(id)}`, 'PUT', { name }) } })
export const workos = createPiece({ displayName: 'WorkOS', description: 'Manage WorkOS organizations.', logoUrl: 'https://weavz.io/integrations/workos.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [list, get, create, update], triggers: [] })
