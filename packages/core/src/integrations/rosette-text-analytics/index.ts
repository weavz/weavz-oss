import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const auth = PieceAuth.SecretText({ displayName: 'Babel Street Analytics API Key', required: true })
const content = Property.LongText({ displayName: 'Text', description: 'Text is sent to Babel Street for analysis and may consume quota.', required: true })
function analysisAction(name: string, title: string, endpoint: string) {
  return createAction({ name, displayName: title, description: 'Analyze text with Babel Street Analytics. Requests may consume quota and returned results can contain sensitive text.', requireAuth: true, props: { content }, async run(c) {
    const text = c.propsValue.content
    if (!text.trim() || text.length > 100000) throw new Error('Provide text of at most 100,000 characters.')
    const key = secretTextValue(c.auth)
    let response: Response
    try { response = await fetch(`https://analytics.babelstreet.com/rest/v1/${endpoint}`, { method: 'POST', redirect: 'manual', headers: { 'X-BabelStreetAPI-Key': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ content: text }) }) }
    catch { throw new Error('Analysis outcome unknown; check provider usage before retrying.') }
    if (!response.ok) throw new Error(`Analysis request failed (${response.status}); check provider usage before retrying.`)
    let result: unknown
    try { result = await response.json() } catch { throw new Error('Unexpected analysis response; quota may have been consumed.') }
    const redact = (value: unknown): unknown => { if (typeof value === 'string') return value.split(key).join('[redacted]'); if (Array.isArray(value)) return value.map(redact); if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.split(key).join('[redacted]'), redact(v)])); return value }
    return redact(result)
  } })
}
export const rosetteTextAnalytics = createPiece({ displayName: 'Rosette Text Analytics', description: 'Analyze text with Babel Street Analytics.', logoUrl: 'https://weavz.io/integrations/rosette-text-analytics.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth, actions: [analysisAction('detect_language', 'Detect Language', 'language'), analysisAction('extract_entities', 'Extract Entities', 'entities'), analysisAction('analyze_sentiment', 'Analyze Sentiment', 'sentiment')], triggers: [] })
