import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'Check Workiom records before retrying; the record may have been created.' }
async function request(auth: unknown, path: string, body?: unknown) {
  const key = secretTextValue(auth)
  let r: Response
  try {
    r = await fetch(`https://api.workiom.com/api/services/app/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'X-Api-Key': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  } catch (error) { if (body) return unknown; throw error }
  if (r.status >= 300 && r.status < 400) throw new Error(`Workiom request failed (${r.status})`)
  if (!r.ok) { if (body && r.status >= 500) return unknown; throw new Error(`Workiom request failed (${r.status})`) }
  try {
    const data: unknown = await r.json()
    if (body && (!data || typeof data !== 'object' || Array.isArray(data))) return unknown
    return body ? { status: 'provider_responded', data, guidance: 'Check the record in Workiom before retrying.' } : data
  } catch { if (body) return unknown; throw new Error('Invalid Workiom response') }
}
function checked(id: string) { if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid list ID'); return encodeURIComponent(id) }
const list = createAction({ name: 'list_apps', displayName: 'List Apps', description: 'List available apps.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'Apps/GetAll') } })
const meta = createAction({ name: 'get_list', displayName: 'Get List Metadata', description: 'Get list metadata and field IDs.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'List ID', required: true }) }, async run(c) { return request(c.auth, `Lists/Get?id=${checked(c.propsValue.id)}`) } })
const create = createAction({ name: 'create_record', displayName: 'Create Record', description: 'Create a record using field IDs and values.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'List ID', required: true }), fields: Property.Json({ displayName: 'Fields by ID', required: true }) }, async run(c) { const { id, fields } = c.propsValue; if (!fields || Array.isArray(fields) || typeof fields !== 'object' || JSON.stringify(fields).length > 100000) throw new Error('Invalid fields'); return request(c.auth, `Data/Create?listId=${checked(id)}`, fields) } })
export const workiom = createPiece({ displayName: 'Workiom', description: 'Manage Workiom apps and records.', logoUrl: 'https://weavz.io/integrations/workiom.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [list, meta, create], triggers: [] })
