import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type Json = Record<string, unknown>
const mode = () => Property.StaticDropdown({ displayName: 'Mode', required: false, options: { options: [{ label: 'Fast', value: 'fast' }, { label: 'Standard', value: 'standard' }] } })
const queryProps = () => ({ query: Property.LongText({ displayName: 'AgentQL Query', required: false }), prompt: Property.LongText({ displayName: 'Natural Language Prompt', required: false }) })
function selection(props: Json) {
  const query = typeof props.query === 'string' ? props.query.trim() : ''
  const prompt = typeof props.prompt === 'string' ? props.prompt.trim() : ''
  if (!!query === !!prompt) throw new Error('Provide exactly one of query or prompt.')
  return query ? { query } : { prompt }
}
async function request(auth: unknown, path: string, body: BodyInit, contentType?: string) {
  const headers: Record<string, string> = { 'X-API-Key': secretTextValue(auth), Accept: 'application/json' }
  if (contentType) headers['Content-Type'] = contentType
  const response = await fetch(`https://api.agentql.com/v1/${path}`, { method: 'POST', headers, body , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
  const text = await response.text()
  if (!response.ok) throw new Error(`AgentQL API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try { return JSON.parse(text) } catch { throw new Error('AgentQL returned invalid JSON.') }
}
const queryData = createAction({
  name: 'query_data', displayName: 'Query Web Page or HTML', description: 'Extract structured data from a public page URL or supplied HTML using a query or prompt.', requireAuth: true,
  props: { ...queryProps(), url: Property.ShortText({ displayName: 'Page URL', required: false }), html: Property.LongText({ displayName: 'HTML', required: false }), mode: mode(), wait_for: Property.Number({ displayName: 'Wait (seconds)', required: false }), is_scroll_to_bottom_enabled: Property.Checkbox({ displayName: 'Scroll to Bottom', required: false }), is_screenshot_enabled: Property.Checkbox({ displayName: 'Include Screenshot', description: 'Include a base64 screenshot in the response.', required: false }), browser_profile: Property.StaticDropdown({ displayName: 'Browser Profile', required: false, options: { options: [{ label: 'Light', value: 'light' }, { label: 'Stealth', value: 'stealth' }] } }) },
  async run(c) { const p = c.propsValue as Json; const url = typeof p.url === 'string' ? p.url.trim() : ''; const html = typeof p.html === 'string' ? p.html : ''; if (!!url === !!html) throw new Error('Provide exactly one of URL or HTML.'); if (url && !/^https?:\/\//i.test(url)) throw new Error('URL must use HTTP or HTTPS.'); if (p.wait_for !== undefined && (typeof p.wait_for !== 'number' || p.wait_for < 0 || !Number.isFinite(p.wait_for))) throw new Error('Wait must be a non-negative number.'); const params = Object.fromEntries(['mode', 'wait_for', 'is_scroll_to_bottom_enabled', 'is_screenshot_enabled', 'browser_profile'].filter(k => p[k] !== undefined).map(k => [k, p[k]])); return request(c.auth, 'query-data', JSON.stringify({ ...selection(p), ...(url ? { url } : { html }), params }), 'application/json') },
})
const queryDocument = createAction({
  name: 'query_document', displayName: 'Query Document', description: 'Extract structured data from an uploaded PDF or image. Each PDF page consumes an API call.', requireAuth: true,
  props: { ...queryProps(), file: Property.File({ displayName: 'PDF or Image', required: true }), mode: mode() },
  async run(c) { const p = c.propsValue as Json; const sel = selection(p); const file = await resolveFileInput(p.file, { defaultFilename: 'document.pdf' }); const form = new FormData(); form.append('file', new Blob([file.bytes], { type: file.mimeType }), file.filename || 'document.pdf'); form.append('body', JSON.stringify({ ...sel, ...(p.mode ? { params: { mode: p.mode } } : {}) })); return request(c.auth, 'query-document', form) },
})
const browserSession = createAction({
  name: 'create_browser_session', displayName: 'Create Browser Session', description: 'Create a remote browser session and receive its CDP connection URL. Sessions consume provider resources.', requireAuth: true,
  props: { browser_ua_preset: Property.StaticDropdown({ displayName: 'User Agent Preset', required: false, options: { options: [{ label: 'Linux', value: 'linux' }, { label: 'Windows', value: 'windows' }, { label: 'macOS', value: 'macos' }] } }), browser_profile: Property.StaticDropdown({ displayName: 'Browser Profile', required: false, options: { options: [{ label: 'Light', value: 'light' }, { label: 'Stealth', value: 'stealth' }] } }), inactivity_timeout_seconds: Property.Number({ displayName: 'Inactivity Timeout (seconds)', required: false }), shutdown_mode: Property.StaticDropdown({ displayName: 'Shutdown Mode', required: false, options: { options: [{ label: 'On Disconnect', value: 'on_disconnect' }, { label: 'On Inactivity Timeout', value: 'on_inactivity_timeout' }] } }) },
  async run(c) { const p = c.propsValue as Json; if (p.inactivity_timeout_seconds !== undefined && (!Number.isInteger(p.inactivity_timeout_seconds) || Number(p.inactivity_timeout_seconds) < 1)) throw new Error('Inactivity timeout must be a positive integer.'); return request(c.auth, 'tetra/sessions', JSON.stringify(p), 'application/json') },
})
export const agentql = createPiece({ displayName: 'AgentQL', description: 'Extract structured data from web pages and documents and create remote browser sessions.', logoUrl: 'https://weavz.io/integrations/agentql.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [queryData, queryDocument, browserSession], triggers: [] })
