import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const text = (displayName: string, required = false) => Property.ShortText({ displayName, required })
const requiredText = (v: string | undefined) => { if (!v?.trim()) throw new Error('Required text is missing.'); return v }
async function request(auth: unknown, path: string, params?: Record<string, string>, body?: Record<string, string>) {
  const query = new URLSearchParams(params)
  const r = await fetch(`https://context7.com/api${path}${query.size ? `?${query}` : ''}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (r.status >= 300 && r.status < 400) throw new Error('Provider request redirected.');
  if (!r.ok) throw new Error(`Context7 request failed (${r.status}).`)
  return r.json()
}
const question = Property.LongText({ displayName: 'Question', required: true })
const search = createAction({ name: 'search_documentation', displayName: 'Search Documentation', description: 'Search documentation by question, optionally narrowing to a library.', requireAuth: true, props: { query: question, library: text('Library'), version: text('Version'), language: text('Language') }, async run(c) { const p = c.propsValue; return request(c.auth, '/v3/search', { query: p.query, type: 'json', ...(p.library ? { library: p.library } : {}), ...(p.version ? { version: p.version } : {}), ...(p.language ? { language: p.language } : {}) }) } })
const libraries = createAction({ name: 'search_libraries', displayName: 'Search Libraries', description: 'Find a library and its Context7 ID.', requireAuth: true, props: { library: text('Library Name', true), query: question }, async run(c) { return request(c.auth, '/v2/libs/search', { libraryName: requiredText(c.propsValue.library), query: c.propsValue.query }) } })
const context = createAction({ name: 'get_context', displayName: 'Get Library Context', description: 'Retrieve documentation for a library and question.', requireAuth: true, props: { library_id: text('Library ID', true), query: question }, async run(c) { return request(c.auth, '/v2/context', { libraryId: requiredText(c.propsValue.library_id), query: c.propsValue.query, type: 'json' }) } })
const refresh = createAction({ name: 'refresh_library', displayName: 'Refresh Library', description: 'Request a documentation refresh for an existing library.', requireAuth: true, props: { library_id: text('Library ID', true), branch: text('Branch') }, async run(c) { return request(c.auth, '/v1/refresh', undefined, { libraryName: requiredText(c.propsValue.library_id), ...(c.propsValue.branch ? { branch: c.propsValue.branch } : {}) }) } })
export const context7 = createPiece({ displayName: 'Context7', description: 'Search and retrieve software documentation.', logoUrl: 'https://weavz.io/integrations/context7.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [search, libraries, context, refresh], triggers: [] })
