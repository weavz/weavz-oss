import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
type Credentials = { user: string; apiKey: string }
const auth = PieceAuth.CustomAuth({ required: true, props: { user: Property.ShortText({ displayName: 'Pointagram Login Email', required: true }), apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }) } })
async function request(authValue: unknown, endpoint: string, body?: object) {
  const p = customAuthProps<Credentials>(authValue)
  if (typeof p.user !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.user) || typeof p.apiKey !== 'string' || !p.apiKey.trim()) throw new Error('Valid Pointagram connection required.')
  let r: Response
  try { r = await fetch(`https://app.pointagram.com/server/externalapi.php/${endpoint}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { api_user: p.user, api_key: p.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch { throw new Error(body ? 'Pointagram outcome unknown; check provider state before retrying.' : 'Pointagram request failed.') }
  if (!r.ok) throw new Error(`Pointagram request failed (${r.status}).${body ? ' Check provider state before retrying.' : ''}`)
  if (body) { await r.body?.cancel().catch(() => {}); return { provider_responded: true, status: 'check_provider_state' } }
  let result: unknown
  try { result = await r.json() } catch { throw new Error('Unexpected Pointagram response.') }
  if (!Array.isArray(result)) throw new Error('Pointagram did not return a list.')
  const redact = (v: unknown): unknown => { if (typeof v === 'string') return v.split(p.apiKey).join('[redacted]'); if (Array.isArray(v)) return v.map(redact); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k.split(p.apiKey).join('[redacted]'), redact(x)])); return v }
  return redact(result)
}
const players = createAction({ name: 'list_players', displayName: 'List Players', description: 'List players; results may contain personal data.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'list_players') } })
const teams = createAction({ name: 'list_teams', displayName: 'List Teams', description: 'List teams in the Pointagram account.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'list_teams') } })
const create = createAction({ name: 'create_offline_player', displayName: 'Create Offline Player', description: 'Create an offline player without sending an invitation. Check player state before retrying an uncertain request.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Player Name', required: true }), external_id: Property.ShortText({ displayName: 'External ID', required: false }) }, async run(c) { const p=c.propsValue; if (!p.name.trim()) throw new Error('Player name required.'); return request(c.auth, 'create_player', { player_name: p.name, offline: '1', ...(p.external_id ? { player_external_id: p.external_id } : {}) }) } })
const score = createAction({ name: 'add_score', displayName: 'Add Score', description: 'Add points to a player. This can change standings and rewards; check score history before retrying.', requireAuth: true, props: { external_id: Property.ShortText({ displayName: 'Player External ID', required: true }), series: Property.ShortText({ displayName: 'Score Series Name', required: true }), points: Property.Number({ displayName: 'Points', required: true }) }, async run(c) { const p=c.propsValue; if (!p.external_id.trim() || !p.series.trim() || !Number.isFinite(p.points)) throw new Error('Player, score series and finite points are required.'); return request(c.auth, 'add_score', { player_external_id: p.external_id, scoreseries_name: p.series, points: p.points }) } })
export const pointagram = createPiece({ displayName: 'Pointagram', description: 'Manage players and scores.', logoUrl: 'https://weavz.io/integrations/pointagram.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth, actions: [players, teams, create, score], triggers: [] })
