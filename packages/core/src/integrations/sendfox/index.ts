import { createAction, createPiece, PieceAuth } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
const oauth = PieceAuth.OAuth2({ displayName: 'SendFox OAuth', description: 'Connect with a configured SendFox OAuth client. Authorization can grant access to the account API beyond the actions listed here.', required: true, authUrl: 'https://sendfox.com/oauth/authorize', tokenUrl: 'https://sendfox.com/oauth/token', scope: [] })
const lists = createAction({ name: 'list_lists', displayName: 'List Contact Lists', description: 'List the first page of contact lists.', requireAuth: true, props: {}, async run(c) {
  const token = oauthAccessToken(c.auth)
  const r = await fetch('https://api.sendfox.com/lists', { redirect: 'manual', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  if (r.status >= 300 && r.status < 400) throw new Error(`SendFox request failed (${r.status})`)
  if (!r.ok) throw new Error(`SendFox request failed (${r.status})`)
  const data = await r.json() as { data?: unknown; current_page?: unknown; total?: unknown; per_page?: unknown }
  if (!data || !Array.isArray(data.data)) throw new Error('Invalid SendFox response')
  return { lists: data.data.map((item: any) => ({ id: item?.id, name: item?.name, subscribedContactsCount: item?.subscribed_contacts_count, unsubscribedContactsCount: item?.unsubscribed_contacts_count })), currentPage: data.current_page, total: data.total, perPage: data.per_page }
} })
export const sendfox = createPiece({ displayName: 'SendFox', description: 'Read SendFox contact lists.', logoUrl: 'https://weavz.io/integrations/sendfox.svg', authors: [], categories: [PieceCategory.MARKETING], auth: oauth, actions: [lists], triggers: [] })
