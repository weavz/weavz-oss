import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const team = Property.ShortText({ displayName: 'Team ID', required: true })
const bot = Property.ShortText({ displayName: 'Bot ID', required: true })
const source = Property.ShortText({ displayName: 'Source ID', required: true })
const id = (v: string) => { if (!/^[a-zA-Z0-9_-]+$/.test(v)) throw new Error('Invalid ID.'); return v }
const prefix = (t: string, b: string) => `/teams/${id(t)}/bots/${id(b)}`
async function request(auth: unknown, host: string, path: string, method = 'GET', body?: Record<string, unknown>) { const r = await fetch(`${host}${path}`, { method, redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`DocsBot request failed (${r.status}).`); if (r.status === 204) return { success: true }; return r.json() }
function safeSource(v: unknown) { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Unexpected source response.'); const x = v as Record<string, unknown>; return { id: x.id, title: x.title, type: x.type, status: x.status, pageCount: x.pageCount } }
const list = createAction({ name: 'list_sources', displayName: 'List Sources', description: 'List bot sources and their status.', requireAuth: true, props: { team_id: team, bot_id: bot, page: Property.Number({ displayName: 'Page (zero based)', required: false }) }, async run(c) { const p = c.propsValue; const q = new URLSearchParams(); if (p.page != null) q.set('page', String(p.page)); const data = await request(c.auth, 'https://docsbot.ai/api', `${prefix(p.team_id, p.bot_id)}/sources${q.size ? `?${q}` : ''}`) as { sources?: unknown[]; pagination?: unknown }; if (!Array.isArray(data.sources)) throw new Error('Unexpected source list.'); return { sources: data.sources.map(safeSource), pagination: data.pagination } } })
const create = createAction({ name: 'create_url_source', displayName: 'Create URL Source', description: 'Add a public URL as a bot source; indexing consumes provider quota.', requireAuth: true, props: { team_id: team, bot_id: bot, url: Property.ShortText({ displayName: 'Public URL', required: true }), title: Property.ShortText({ displayName: 'Title', required: false }) }, async run(c) { const p = c.propsValue; let u: URL; try { u = new URL(p.url) } catch { throw new Error('Invalid URL.') }; if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('URL must be HTTP(S) without credentials.'); return safeSource(await request(c.auth, 'https://docsbot.ai/api', `${prefix(p.team_id, p.bot_id)}/sources`, 'POST', { type: 'url', url: p.url, ...(p.title ? { title: p.title } : {}) })) } })
const remove = createAction({ name: 'delete_source', displayName: 'Delete Source', description: 'Delete a source; provider search results can retain it briefly.', requireAuth: true, props: { team_id: team, bot_id: bot, source_id: source }, async run(c) { const p = c.propsValue; await request(c.auth, 'https://docsbot.ai/api', `${prefix(p.team_id, p.bot_id)}/sources/${id(p.source_id)}`, 'DELETE'); return { deleted: true } } })
const chat = createAction({ name: 'ask_question', displayName: 'Ask Bot', description: 'Ask a bot; consumes AI credits and can invoke tools configured on the bot.', requireAuth: true, props: { team_id: team, bot_id: bot, question: Property.LongText({ displayName: 'Question', required: true }) }, async run(c) { const p = c.propsValue; const events = await request(c.auth, 'https://api.docsbot.ai', `${prefix(p.team_id, p.bot_id)}/chat-agent`, 'POST', { question: p.question, stream: false }) as unknown; if (!Array.isArray(events)) throw new Error('Unexpected chat response.'); const answers = events.filter(e => e && typeof e.data?.answer === 'string').map(e => ({ event: e.event, answer: e.data.answer, id: e.data?.id, couldAnswer: e.data?.couldAnswer })); if (!answers.length) throw new Error('DocsBot returned no answer.'); return answers } })
function safeBot(v: unknown) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Unexpected bot response.')
  const x = v as Record<string, unknown>
  if (typeof x.id !== 'string' || !x.id) throw new Error('Unexpected bot response.')
  return { id: x.id, name: x.name, description: x.description, privacy: x.privacy, language: x.language, model: x.model, status: x.status, sourceCount: x.sourceCount, pageCount: x.pageCount }
}
const listBots = createAction({ name: 'list_bots', displayName: 'List Bots', description: 'List or search a page of bots in a team.', requireAuth: true, props: { team_id: team, q: Property.ShortText({ displayName: 'Search', required: false }), page: Property.Number({ displayName: 'Page (zero based)', required: false }) }, async run(c) {
  const p = c.propsValue; const page = p.page ?? 0
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Page must be a non-negative integer.')
  const q = new URLSearchParams({ page: String(page), pageSize: '50', view: 'summary' }); if (p.q) q.set('q', p.q)
  const d = await request(c.auth, 'https://docsbot.ai/api', `/teams/${id(p.team_id)}/bots?${q}`) as { bots?: unknown[]; page?: unknown; totalCount?: unknown; totalPages?: unknown; pageSize?: unknown }
  if (!Array.isArray(d.bots)) throw new Error('Unexpected bot list response.')
  return { bots: d.bots.map(safeBot), page: d.page, pageSize: d.pageSize, totalCount: d.totalCount, totalPages: d.totalPages }
} })
const getBot = createAction({ name: 'get_bot', displayName: 'Get Bot', description: 'Get a bot’s basic details.', requireAuth: true, props: { team_id: team, bot_id: bot }, async run(c) { return safeBot(await request(c.auth, 'https://docsbot.ai/api', prefix(c.propsValue.team_id, c.propsValue.bot_id))) } })
const createBot = createAction({ name: 'create_bot', displayName: 'Create Bot', description: 'Create a bot; public bots may be accessible to others and account plan limits apply.', requireAuth: true, props: { team_id: team, name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.ShortText({ displayName: 'Description', required: false }), privacy: Property.StaticDropdown({ displayName: 'Privacy', required: true, defaultValue: 'private', options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] } }) }, async run(c) {
  const p = c.propsValue; if (!['private', 'public'].includes(p.privacy)) throw new Error('Select a valid privacy setting.')
  return safeBot(await request(c.auth, 'https://docsbot.ai/api', `/teams/${id(p.team_id)}/bots`, 'POST', { name: p.name, ...(p.description ? { description: p.description } : {}), privacy: p.privacy, language: 'en' }))
} })
const uploadSource = createAction({ name: 'upload_document_source', displayName: 'Upload Document Source', description: 'Upload one document and create a source. Indexing consumes quota; temporary provider storage may retain the upload for up to 24 hours.', requireAuth: true, props: { team_id: team, bot_id: bot, filename: Property.ShortText({ displayName: 'File Name', required: true }), title: Property.ShortText({ displayName: 'Source Title', required: true }), content: Property.LongText({ displayName: 'Base64 File Content', description: 'Base64 encoded file, up to 2 MiB.', required: true }) }, async run(c) {
  const p = c.propsValue; const base = prefix(p.team_id, p.bot_id)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,254}$/.test(p.filename) || p.filename.includes('..')) throw new Error('Invalid file name.')
  if (!p.content || p.content.length > 2796204 || !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(p.content)) throw new Error('Provide valid base64 content up to 2 MiB.')
  const binary = atob(p.content); if (binary.length > 2 * 1024 * 1024) throw new Error('File exceeds 2 MiB.')
  const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const q = new URLSearchParams({ fileName: p.filename })
  const upload = await request(c.auth, 'https://docsbot.ai/api', `${base}/upload-url?${q}`) as { url?: unknown; file?: unknown }
  let url: URL; try { if (typeof upload.url !== 'string') throw new Error(); url = new URL(upload.url) } catch { throw new Error('Invalid upload response.') }
  if (url.protocol !== 'https:' || url.hostname !== 'storage.googleapis.com' || url.port || url.username || url.password || url.hash) throw new Error('Invalid upload destination.')
  const match = typeof upload.file === 'string' && upload.file.match(/^user\/([a-zA-Z0-9_-]+)\/team\/([a-zA-Z0-9_-]+)\/bot\/([a-zA-Z0-9_-]+)\/([^/]+)$/)
  if (!match || match[2] !== p.team_id || match[3] !== p.bot_id || match[4] !== p.filename) throw new Error('Invalid upload path.')
  let response: Response; try { response = await fetch(url.toString(), { method: 'PUT', redirect: 'manual', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes }) } catch { throw new Error('DocsBot file upload failed.') }
  if (!response.ok) throw new Error(`DocsBot file upload failed (${response.status}).`)
  return safeSource(await request(c.auth, 'https://docsbot.ai/api', `${base}/sources`, 'POST', { type: 'document', title: p.title, file: upload.file }))
} })
export const docsbotAi = createPiece({ displayName: 'DocsBot AI', description: 'Chat with bots and manage sources.', logoUrl: 'https://weavz.io/integrations/docsbot-ai.svg', authors: [], categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE], auth: PieceAuth.SecretText({ displayName: 'User API Key', required: true }), actions: [list, create, remove, chat, listBots, getBot, createBot, uploadSource], triggers: [] })
