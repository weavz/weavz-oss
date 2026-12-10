import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
const oauth = PieceAuth.OAuth2({ displayName: 'Pushbullet OAuth', description: 'Connect with a configured Pushbullet OAuth client. The access token can grant full access to the connected account, beyond the actions listed here.', required: true, authUrl: 'https://www.pushbullet.com/authorize', tokenUrl: 'https://api.pushbullet.com/oauth2/token', scope: [] })
const unknown = { status: 'unknown', message: 'The push may have been created. Check Pushbullet before retrying to avoid duplicate notifications.' }
const push = createAction({ name: 'send_note', displayName: 'Send Note', description: 'Send a note to the connected account devices. This can create notifications; check Pushbullet before retrying uncertain requests.', requireAuth: true, props: { title: Property.ShortText({ displayName: 'Title', required: true }), body: Property.LongText({ displayName: 'Body', required: true }) }, async run(c) {
  const { title, body } = c.propsValue
  if (!title?.trim() || title.length > 250 || !body?.trim() || body.length > 10000) throw new Error('Invalid note title or body')
  const token = oauthAccessToken(c.auth)
  let r: Response
  try { r = await fetch('https://api.pushbullet.com/v2/pushes', { method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ type: 'note', title, body }) }) } catch { return unknown }
  if (r.status >= 300 && r.status < 400) throw new Error(`Pushbullet request failed (${r.status})`)
  if (!r.ok && r.status < 500) throw new Error(`Pushbullet request failed (${r.status})`)
  if (!r.ok) return unknown
  try { const data = await r.json() as { iden?: unknown }; return typeof data?.iden === 'string' && data.iden ? { status: 'created', id: data.iden, delivery: 'unconfirmed' } : unknown } catch { return unknown }
} })
export const pushbullet = createPiece({ displayName: 'Pushbullet', description: 'Send notes to a connected Pushbullet account.', logoUrl: 'https://weavz.io/integrations/pushbullet.svg', authors: [], categories: [PieceCategory.COMMUNICATION], auth: oauth, actions: [push], triggers: [] })
