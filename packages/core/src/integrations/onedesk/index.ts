import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const auth = PieceAuth.SecretText({ displayName: 'Public API Key', required: true })
const externalId = Property.ShortText({ displayName: 'Item External ID', description: 'OneDesk item UUID.', required: true })
const name = Property.ShortText({ displayName: 'Name', required: true })
const description = Property.LongText({ displayName: 'Description', required: false })
const itemId = (id: string) => {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new Error('A valid item UUID is required.')
  return id
}
async function request(authValue: unknown, path: string, body?: object) {
  const key = secretTextValue(authValue)
  let response: Response
  try {
    response = await fetch(`https://app.onedesk.com/rest/public/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'OD-Public-API-Key': key, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  } catch { throw new Error(body ? 'OneDesk outcome unknown; check the item before retrying.' : 'OneDesk request failed.') }
  if (!response.ok) throw new Error(`OneDesk request failed (${response.status}).${body ? ' Check the item before retrying.' : ''}`)
  let result: unknown
  try { result = await response.json() } catch { throw new Error(body ? 'OneDesk returned an unexpected response; check the item before retrying.' : 'Unexpected OneDesk response.') }
  const code = typeof result === 'string' ? result : result && typeof result === 'object' ? (result as {code?: unknown}).code : undefined
  if (code !== 'SUCCESS') throw new Error(body ? 'OneDesk did not confirm success; check the item before retrying.' : 'OneDesk did not return item details.')
  const redact = (value: unknown): unknown => {
    if (typeof value === 'string') return value.split(key).join('[redacted]')
    if (Array.isArray(value)) return value.map(redact)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.split(key).join('[redacted]'), redact(v)]))
    return value
  }
  return redact(result)
}
const get = createAction({ name: 'get_item', displayName: 'Get Item', description: 'Retrieve a work item by external ID. Item details can contain sensitive information.', requireAuth: true, props: { external_id: externalId }, async run(c) { return request(c.auth, `items/externalId/${itemId(c.propsValue.external_id)}`) } })
const create = createAction({ name: 'create_item', displayName: 'Create Work Item', description: 'Create a work item. Check OneDesk before retrying an uncertain request.', requireAuth: true, props: { name, description, type: Property.ShortText({ displayName: 'Item Type', required: false }) }, async run(c) { const p = c.propsValue; if (!p.name.trim()) throw new Error('Item name is required.'); return request(c.auth, 'items/', { name: p.name, ...(p.description ? { description: p.description } : {}), ...(p.type ? { type: p.type } : {}) }) } })
const update = createAction({ name: 'update_item', displayName: 'Update Work Item', description: 'Update item name or description by external ID. Check OneDesk before retrying an uncertain request.', requireAuth: true, props: { external_id: externalId, name: Property.ShortText({ displayName: 'Name', required: false }), description }, async run(c) { const p = c.propsValue; const id = itemId(p.external_id); if (p.name === undefined && p.description === undefined) throw new Error('Provide a name or description.'); if (p.name !== undefined && !p.name.trim()) throw new Error('Name cannot be empty.'); return request(c.auth, `items/externalId/${id}`, { ...(p.name !== undefined ? { name: p.name } : {}), ...(p.description !== undefined ? { description: p.description } : {}) }) } })
export const onedesk = createPiece({ displayName: 'OneDesk', description: 'Manage help desk and project work items.', logoUrl: 'https://weavz.io/integrations/onedesk.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth, actions: [get, create, update], triggers: [] })
