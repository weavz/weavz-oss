import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
function id(value: string): string { if (!/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error('Invalid ID'); return value }
async function get(auth: unknown, path: string) {
  const key = secretTextValue(auth)
  const r = await fetch(`https://api.zixflow.com/api/v1/${path}`, { redirect: 'manual', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } })
  if (r.status >= 300 && r.status < 400) throw new Error(`Zixflow request failed (${r.status})`)
  if (!r.ok) throw new Error(`Zixflow request failed (${r.status})`)
  const data = await r.json() as { status?: unknown }
  if (data?.status === false) throw new Error('Zixflow reported an unsuccessful request')
  return data
}
const list = createAction({ name: 'list_collections', displayName: 'List Collections', description: 'List workspace collections.', requireAuth: true, props: {}, async run(c) { return get(c.auth, 'collections') } })
const record = createAction({ name: 'get_collection_record', displayName: 'Get Collection Record', description: 'Get a collection record. Results may include personal data.', requireAuth: true, props: { collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }), recordId: Property.ShortText({ displayName: 'Record ID', required: true }) }, async run(c) { return get(c.auth, `collection-records/${id(c.propsValue.collectionId)}/${id(c.propsValue.recordId)}`) } })
export const zixflow = createPiece({ displayName: 'Zixflow', description: 'Read Zixflow workspace collections and records.', logoUrl: 'https://weavz.io/integrations/zixflow.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'Workspace API Key', description: 'Use a Zixflow App workspace API key, not a Zixflow AI key.', required: true }), actions: [list, record], triggers: [] })
