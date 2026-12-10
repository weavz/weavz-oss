import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const games = createAction({
  name: 'list_games', displayName: 'Find Games', description: 'Find college football games for a season and team. Data access and use depend on the provider agreement.', requireAuth: true,
  props: { year: Property.Number({ displayName: 'Season Year', required: true }), team: Property.ShortText({ displayName: 'Team', required: true }) },
  async run(c) {
    const { year, team } = c.propsValue
    if (!Number.isInteger(year) || year < 1869 || year > 9999 || !team?.trim() || team.length > 100) throw new Error('Invalid year or team')
    const key = secretTextValue(c.auth), query = new URLSearchParams({ year: String(year), team: team.trim() })
    const r = await fetch(`https://api.collegefootballdata.com/games?${query}`, { redirect: 'manual', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } })
    if (r.status >= 300 && r.status < 400) throw new Error(`College Football Data request failed (${r.status})`)
    if (!r.ok) throw new Error(`College Football Data request failed (${r.status})`)
    return r.json()
  },
})
export const collegeFootballData = createPiece({ displayName: 'College Football Data', description: 'Find college football games by season and team.', logoUrl: 'https://weavz.io/integrations/college-football-data.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [games], triggers: [] })
