import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const ip = Property.ShortText({ displayName: 'IP Address', required: true })
const validate = (s: string) => { if (!/^[0-9a-fA-F:.]{2,45}$/.test(s) || !/[0-9a-fA-F]/.test(s)) throw new Error('Invalid IP address.'); return encodeURIComponent(s) }
const lookup = createAction({ name: 'lookup_ip', displayName: 'Look Up IP', description: 'Look up location and network data for an IP address; consumes API usage.', requireAuth: true, props: { ip }, async run(c) { const r = await fetch(`https://iplocate.io/api/lookup/${validate(c.propsValue.ip)}`, { redirect: 'manual', headers: { 'X-API-Key': secretTextValue(c.auth), Accept: 'application/json' } }); if (!r.ok) throw new Error(`IPLocate request failed (${r.status}).`); return r.json() } })
export const iplocate = createPiece({ displayName: 'IPLocate', description: 'Look up IP address intelligence.', logoUrl: 'https://weavz.io/integrations/iplocate.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [lookup], triggers: [] })
