import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const allowedDimensions = new Set(['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'])
const exportInsights = createAction({ name: 'export_insights', displayName: 'Export Project Insights', description: 'Fetch dashboard metrics for the last 1–3 days. Clarity permits 10 export requests per project per day.', requireAuth: true, props: {
  days: Property.Number({ displayName: 'Number of Days', description: '1, 2, or 3 days.', required: true }),
  dimension1: Property.ShortText({ displayName: 'First Dimension', required: false }), dimension2: Property.ShortText({ displayName: 'Second Dimension', required: false }), dimension3: Property.ShortText({ displayName: 'Third Dimension', required: false }),
}, async run(c) {
  const { days, dimension1, dimension2, dimension3 } = c.propsValue
  if (![1, 2, 3].includes(days)) throw new Error('Number of days must be 1, 2, or 3')
  const url = new URL('https://www.clarity.ms/export-data/api/v1/project-live-insights')
  url.searchParams.set('numOfDays', String(days))
  for (const [i, dimension] of [dimension1, dimension2, dimension3].entries()) { if (dimension) { if (!allowedDimensions.has(dimension)) throw new Error('Invalid dimension'); url.searchParams.set(`dimension${i + 1}`, dimension) } }
  const response = await fetch(url.toString(), { redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(c.auth)}`, Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Microsoft Clarity request failed (${response.status})`)
  return response.json()
} })
export const microsoftClarity = createPiece({ displayName: 'Microsoft Clarity', description: 'Export project insights from Microsoft Clarity.', logoUrl: 'https://weavz.io/integrations/microsoft-clarity.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'Project Data Export Token', required: true }), actions: [exportInsights], triggers: [] })
