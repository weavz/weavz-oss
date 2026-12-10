import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
type P = Record<string, unknown>
async function call(auth: unknown, path: string, method: 'GET' | 'POST', params: P) {
  const url = new URL(`https://api.apiverve.com/v1/${path}`)
  if (method === 'GET') for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  const response = await fetch(url.toString(), { method, headers: { 'x-api-key': secretTextValue(auth), Accept: 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(params) } : {}) , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
  if (!response.ok) throw new Error(`APIVerve request failed (${response.status}).`)
  const result = await response.json() as { status?: string; error?: unknown }
  if (result.status === 'error') throw new Error('APIVerve returned an error; check input and account limits.')
  return result
}
const text = (displayName: string, required = true) => Property.ShortText({ displayName, required })
const weather = createAction({ name: 'get_weather', displayName: 'Get Weather', description: 'Get current weather and forecast for a city; consumes credits.', requireAuth: true, props: { city: text('City') }, async run(c) { return call(c.auth, 'weatherforecast', 'GET', c.propsValue) } })
const email = createAction({ name: 'validate_email', displayName: 'Validate Email', description: 'Check an email address; consumes credits.', requireAuth: true, props: { email: text('Email Address') }, async run(c) { return call(c.auth, 'emailvalidator', 'GET', c.propsValue) } })
const convert = createAction({ name: 'convert_currency', displayName: 'Convert Currency', description: 'Convert an amount between currencies; consumes credits.', requireAuth: true, props: { from: text('From Currency'), to: text('To Currency'), amount: Property.Number({ displayName: 'Amount', required: true }) }, async run(c) { const { amount, ...params } = c.propsValue; return call(c.auth, 'currencyconverter', 'GET', { ...params, value: amount }) } })
const pdf = createAction({ name: 'html_to_pdf', displayName: 'Convert HTML to PDF', description: 'Convert HTML to a PDF; consumes credits.', requireAuth: true, props: { html: Property.LongText({ displayName: 'HTML', required: true }), options: Property.Json({ displayName: 'PDF Options', required: false }) }, async run(c) { const p = c.propsValue; const options = p.options && typeof p.options === 'object' && !Array.isArray(p.options) ? p.options as P : {}; return call(c.auth, 'htmltopdf', 'POST', { ...options, html: p.html }) } })
export const apiverve = createPiece({ displayName: 'APIVerve', description: 'Use data lookup, validation, weather and document APIs.', logoUrl: 'https://weavz.io/integrations/apiverve.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [weather, email, convert, pdf], triggers: [] })
