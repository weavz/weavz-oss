import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'Check existing drafts before retrying; the poll may have been created.' }
async function request(auth: unknown, path: string, body?: unknown) {
  let r: Response
  try { r = await fetch(`https://v1.zigpoll.com/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: secretTextValue(auth), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch (error) { if (body) return unknown; throw error }
  if (r.status >= 300 && r.status < 400) throw new Error(`Zigpoll request failed (${r.status})`)
  if (!r.ok) { if (body && r.status >= 500) return unknown; throw new Error(`Zigpoll request failed (${r.status})`) }
  let v: any
  try { v = await r.json() } catch { if (body) return unknown; throw new Error('Invalid Zigpoll response') }
  if (body && !(typeof v?._id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v._id))) return unknown
  if (v?.error) throw new Error('Zigpoll request was rejected')
  return v
}
function checked(s: string) { if (!/^[a-zA-Z0-9_-]{1,100}$/.test(s)) throw new Error('Invalid ID'); return s }
const get = createAction({ name: 'get_poll', displayName: 'Get Poll', description: 'Get a survey by ID.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'Poll ID', required: true }) }, async run(c) { return request(c.auth, `poll?pollId=${checked(c.propsValue.id)}`) } })
const responses = createAction({ name: 'list_responses', displayName: 'List Poll Responses', description: 'List responses for a poll.', requireAuth: true, props: { id: Property.ShortText({ displayName: 'Poll ID', required: true }), limit: Property.Number({ displayName: 'Limit', required: false }), cursor: Property.ShortText({ displayName: 'Start Cursor', required: false }) }, async run(c) { const { id, limit = 50, cursor } = c.propsValue; if (!Number.isInteger(limit) || limit < 1 || limit > 500 || (cursor && cursor.length > 512)) throw new Error('Invalid pagination'); const q = new URLSearchParams({ pollId: checked(id), limit: String(limit), ...(cursor ? { startCursor: cursor } : {}) }); return request(c.auth, `responses?${q}`) } })
const create = createAction({ name: 'create_poll', displayName: 'Create Draft Poll', description: 'Create a draft survey without publishing it. Check for an existing draft before retrying an uncertain response.', requireAuth: true, props: { account: Property.ShortText({ displayName: 'Account ID', required: true }), title: Property.ShortText({ displayName: 'Title', required: true }) }, async run(c) { const { account, title } = c.propsValue; if (!title.trim() || title.length > 255) throw new Error('Invalid title'); return request(c.auth, 'poll', { accountId: checked(account), title }) } })
export const zigpoll = createPiece({ displayName: 'Zigpoll', description: 'Manage Zigpoll surveys and responses.', logoUrl: 'https://weavz.io/integrations/zigpoll.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [get, responses, create], triggers: [] })
