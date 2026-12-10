import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'The request may have consumed credits. Check provider usage before retrying.' }
const extract = createAction({ name: 'extract_html', displayName: 'Extract from HTML', description: 'Send supplied HTML and a prompt to ScrapeGraphAI for AI extraction. Requests consume credits and content is sent to the provider. Free-plan data may be used for model training; do not submit confidential or sensitive data on a free plan. Check usage before retrying uncertain requests.', requireAuth: true, props: { html: Property.LongText({ displayName: 'HTML', required: true }), prompt: Property.LongText({ displayName: 'Extraction Prompt', required: true }) }, async run(c) {
  const { html, prompt } = c.propsValue
  if (!html?.trim() || html.length > 200000 || !prompt?.trim() || prompt.length > 4000) throw new Error('Invalid HTML or prompt')
  const key = secretTextValue(c.auth)
  let r: Response
  try { r = await fetch('https://v2-api.scrapegraphai.com/api/extract', { method: 'POST', redirect: 'manual', headers: { 'SGAI-APIKEY': key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ html, prompt }) }) } catch { return unknown }
  if (r.status >= 300 && r.status < 400) throw new Error(`ScrapeGraphAI request failed (${r.status})`)
  if (!r.ok && r.status < 500) throw new Error(`ScrapeGraphAI request failed (${r.status})`)
  if (!r.ok) return unknown
  try { const data = await r.json() as Record<string, unknown>; if (!data || typeof data !== 'object' || !Object.prototype.hasOwnProperty.call(data, 'json')) return unknown; return { status: 'completed', result: data.json, usage: data.usage } } catch { return unknown }
} })
export const scrapegraphai = createPiece({ displayName: 'ScrapeGraphAI', description: 'Extract structured data from supplied HTML.', logoUrl: 'https://weavz.io/integrations/scrapegraphai.svg', authors: [], categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [extract], triggers: [] })
