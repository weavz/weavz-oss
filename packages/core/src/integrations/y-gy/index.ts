import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const fields = ['id', 'url', 'domain', 'suffix', 'destination_url', 'created_at', 'expiration_date', 'name', 'has_password']
const pick = (v: any) => Object.fromEntries(fields.filter(k => Object.hasOwn(v ?? {}, k)).map(k => [k, v[k]]))
const unknown = { status: 'unknown', message: 'Check existing Y.GY links before retrying; the change may have succeeded.' }
async function request(auth: unknown, path: string, method = 'GET', body?: unknown) {
  const key = secretTextValue(auth)
  let r: Response
  try { r = await fetch(`https://api.y.gy/api/v1/${path}`, { method, redirect: 'manual', headers: { 'api-key': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch (error) { if (method !== 'GET') return unknown; throw error }
  if (r.status >= 300 && r.status < 400) throw new Error(`Y.GY request failed (${r.status})`)
  if (!r.ok) { if (method !== 'GET' && r.status >= 500) return unknown; throw new Error(`Y.GY request failed (${r.status})`) }
  let v: any
  try { v = await r.json() } catch { if (method !== 'GET') return unknown; throw new Error('Invalid Y.GY response') }
  if (method !== 'GET' && !((typeof v?.id === 'number' && Number.isSafeInteger(v.id) && v.id > 0) || (typeof v?.id === 'string' && /^[1-9]\d{0,19}$/.test(v.id)))) return unknown
  return Array.isArray(v?.links) ? { links: v.links.map(pick), total_links: v.total_links } : pick(v)
}
function id(v: string) { if (!/^\d{1,20}$/.test(v)) throw new Error('Invalid link ID'); return v }
function destination(v: string) { let u: URL; try { u = new URL(v) } catch { throw new Error('Invalid URL') }; if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || v.length > 2048) throw new Error('Invalid URL'); return v }
const list = createAction({ name: 'list_links', displayName: 'List Links', description: 'List a page of short links.', requireAuth: true, props: { limit: Property.Number({ displayName: 'Limit', required: false }), offset: Property.Number({ displayName: 'Offset', required: false }) }, async run(c) { const { limit = 25, offset = 0 } = c.propsValue; if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 100000) throw new Error('Invalid pagination'); return request(c.auth, `link?limit=${limit}&offset=${offset}`) } })
const get = createAction({ name: 'get_link', displayName: 'Get Link', description: 'Retrieve a short link.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'Link ID', required: true }) }, async run(c) { return request(c.auth, `link/${id(c.propsValue.id)}`) } })
const create = createAction({ name: 'create_link', displayName: 'Create Link', description: 'Create a short link. Check existing links before retrying an uncertain request.', requireAuth: true, props: { url: Property.ShortText({ displayName: 'Destination URL', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }) }, async run(c) { const { url, name } = c.propsValue; if (name && name.length > 255) throw new Error('Invalid name'); return request(c.auth, 'link', 'POST', { destination_url: destination(url), ...(name ? { name } : {}) }) } })
const update = createAction({ name: 'update_link', displayName: 'Update Link Destination', description: 'Change a link destination.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'Link ID', required: true }), url: Property.ShortText({ displayName: 'Destination URL', required: true }) }, async run(c) { return request(c.auth, `link/${id(c.propsValue.id)}`, 'PATCH', { destination_url: destination(c.propsValue.url) }) } })
export const yGy = createPiece({ displayName: 'Y.GY', description: 'Create and manage Y.GY short links.', logoUrl: 'https://weavz.io/integrations/y-gy.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [list, get, create, update], triggers: [] })
