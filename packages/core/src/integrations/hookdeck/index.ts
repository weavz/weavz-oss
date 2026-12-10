import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const requestId = Property.ShortText({ displayName: 'Request ID', required: true })
const id = (v: string) => { if (!/^req_[A-Za-z0-9]+$/.test(v)) throw new Error('Invalid request ID.'); return v }
async function request(auth: unknown, path: string, method = 'GET', body?: object) {
 const r = await fetch(`https://api.hookdeck.com/2026-09-01${path}`, { method, redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
 if (!r.ok) throw new Error(`Hookdeck request failed (${r.status}).`)
 const raw = await r.text(); return raw ? JSON.parse(raw) : { success: true }
}
function safe(v: unknown) { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Unexpected request response.'); const x = v as Record<string, unknown>; return { id: x.id, source_id: x.source_id, verified: x.verified, rejection_cause: x.rejection_cause, ingested_at: x.ingested_at, events_count: x.events_count, ignored_count: x.ignored_count } }
const list = createAction({ name: 'list_requests', displayName: 'List Requests', description: 'List request metadata without payloads or headers.', requireAuth: true, props: {}, async run(c) { const data = await request(c.auth, '/requests') as { models?: unknown[]; pagination?: unknown; count?: number }; if (!Array.isArray(data.models)) throw new Error('Unexpected request list.'); return { models: data.models.map(safe), pagination: data.pagination, count: data.count } } })
const get = createAction({ name: 'get_request', displayName: 'Get Request', description: 'Get request metadata without payloads or headers.', requireAuth: true, props: { request_id: requestId }, async run(c) { return safe(await request(c.auth, `/requests/${id(c.propsValue.request_id)}`)) } })
const replay = createAction({ name: 'replay_request', displayName: 'Replay Request', description: 'Re-ingest a request as a new request through current connection rules. This can deliver duplicate events and incur usage.', requireAuth: true, props: { request_id: requestId }, async run(c) { const data = await request(c.auth, `/requests/${id(c.propsValue.request_id)}/replay`, 'POST', {}) as Record<string, unknown>; return { id: data.id, status: data.status } } })
export const hookdeck = createPiece({ displayName: 'Hookdeck', description: 'Inspect request metadata and replay requests.', logoUrl: 'https://weavz.io/integrations/hookdeck.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'Project API key', required: true }), actions: [list, get, replay], triggers: [] })
