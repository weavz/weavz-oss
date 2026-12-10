import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type P = Record<string, unknown>
async function call(auth: unknown, path: string, method = 'GET', body?: unknown, query?: P, idempotency?: string) {
  const url = new URL(`https://api.apiframe.ai/v2${path}`)
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  const headers: Record<string, string> = { 'X-API-Key': secretTextValue(auth), Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotency) headers['Idempotency-Key'] = idempotency
  const r = await fetch(url.toString(), { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) , redirect: 'manual' }); if (r.status >= 300 && r.status < 400) throw new Error('Provider request redirected.');
  if (!r.ok) throw new Error(`Apiframe request failed (${r.status}).`)
  return r.json()
}
const short = (displayName: string, required = false) => Property.ShortText({ displayName, required })
function generate(modality: string) { return createAction({ name: `generate_${modality}`, displayName: `Generate ${modality}`, description: `Submit an asynchronous ${modality} generation job; consumes credits. Model-specific options may be supplied as JSON.`, requireAuth: true,
  props: { model: short('Model', true), prompt: short('Prompt', true), options: Property.Json({ displayName: 'Model Options', description: 'Additional fields defined for this model, including optional webhookUrl and webhookEvents.', required: false }), idempotency_key: short('Idempotency Key') },
  async run(c) { const p = c.propsValue; const options = p.options && typeof p.options === 'object' && !Array.isArray(p.options) ? p.options as P : {}; return call(c.auth, `/${modality === 'image' ? 'images' : modality === 'video' ? 'videos' : 'music'}/generate`, 'POST', { ...options, model: p.model, prompt: p.prompt }, undefined, p.idempotency_key) },
}) }
const listModels = createAction({ name: 'list_models', displayName: 'List Models', description: 'List models and optional modality.', requireAuth: true, props: { modality: short('Modality') }, async run(c) { return call(c.auth, '/models', 'GET', undefined, c.propsValue) } })
const listJobs = createAction({ name: 'list_jobs', displayName: 'List Jobs', description: 'List generation jobs using cursor pagination.', requireAuth: true, props: { status: short('Status'), model: short('Model'), cursor: short('Cursor'), limit: Property.Number({ displayName: 'Limit', required: false }), scope: short('Scope') }, async run(c) { return call(c.auth, '/jobs', 'GET', undefined, c.propsValue) } })
const segment = (value: unknown) => { if (typeof value !== 'string' || !value.trim()) throw new Error('Job ID is required.'); return encodeURIComponent(value) }
const getJob = createAction({ name: 'get_job', displayName: 'Get Job', description: 'Get job status and generated results.', requireAuth: true, props: { job_id: short('Job ID', true) }, async run(c) { return call(c.auth, `/jobs/${segment(c.propsValue.job_id)}`) } })
const getAccount = createAction({ name: 'get_account', displayName: 'Get Account', description: 'Get current account and concurrency limits.', requireAuth: true, props: {}, async run(c) { return call(c.auth, '/me') } })
export const apiframe = createPiece({ displayName: 'Apiframe', description: 'Generate images, videos and music with asynchronous AI models.', logoUrl: 'https://weavz.io/integrations/apiframe.svg', authors: [], categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [generate('image'), generate('video'), generate('music'), listModels, listJobs, getJob, getAccount], triggers: [] })
