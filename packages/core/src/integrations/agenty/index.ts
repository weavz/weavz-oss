import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
type Json = Record<string, unknown>
const agentId = () => Property.ShortText({ displayName: 'Agent ID', required: true })
const jobId = () => Property.ShortText({ displayName: 'Job ID', required: true })
const pagination = () => ({ offset: Property.Number({ displayName: 'Offset', required: false }), limit: Property.Number({ displayName: 'Limit (max 1000)', required: false }) })
function safeId(value: unknown) { if (typeof value !== 'string' || !value.trim()) throw new Error('ID is required.'); return encodeURIComponent(value.trim()) }
async function request(auth: unknown, path: string, method = 'GET', body?: unknown, query: Json = {}) {
  const u = new URL(`https://api.agenty.com/v2${path}`)
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') u.searchParams.set(key, String(value))
  const response = await fetch(u, { method, headers: { 'X-Agenty-ApiKey': secretTextValue(auth), Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
  const text = await response.text(); if (!response.ok) throw new Error(`Agenty API error (${response.status}): ${text}`)
  if (!text) return { success: true }; try { return JSON.parse(text) } catch { return { text } }
}
function page(p: Json) { for (const k of ['offset','limit']) { const n = p[k]; if (n !== undefined && (!Number.isInteger(n) || Number(n) < (k === 'offset' ? 0 : 1) || (k === 'limit' && Number(n) > 1000))) throw new Error(`${k} is outside the supported range.`) } return { offset: p.offset, limit: p.limit } }
const listAgents = createAction({ name: 'list_agents', displayName: 'List Agents', description: 'List a page of agents.', requireAuth: true, props: pagination(), async run(c) { return request(c.auth, '/agents', 'GET', undefined, page(c.propsValue as Json)) } })
function agentAction(name: string, displayName: string, suffix: string, method = 'GET') { return createAction({ name, displayName, description: `${displayName} by its agent ID.`, requireAuth: true, props: { agent_id: agentId() }, async run(c) { return request(c.auth, `/agents/${safeId((c.propsValue as Json).agent_id)}${suffix}`, method) } }) }
const getAgent = agentAction('get_agent', 'Get Agent', '')
const cloneAgent = agentAction('clone_agent', 'Clone Agent', '/clone')
const deleteAgent = agentAction('delete_agent', 'Delete Agent', '', 'DELETE')
const startJob = createAction({ name: 'start_job', displayName: 'Start Job', description: 'Start an asynchronous agent job; running jobs consume provider credits.', requireAuth: true, props: { agent_id: agentId() }, async run(c) { const p = c.propsValue as Json; if (typeof p.agent_id !== 'string' || !p.agent_id.trim()) throw new Error('Agent ID is required.'); return request(c.auth, '/jobs/start', 'POST', { agent_id: p.agent_id.trim() }) } })
function jobAction(name: string, label: string, suffix: string, paginate = false) { return createAction({ name, displayName: label, description: `${label} by job ID.`, requireAuth: true, props: { job_id: jobId(), ...(paginate ? pagination() : {}) }, async run(c) { const p = c.propsValue as Json; return request(c.auth, `/jobs/${safeId(p.job_id)}${suffix}`, 'GET', undefined, paginate ? page(p) : {}) } }) }
const getJob = jobAction('get_job', 'Get Job', '')
const stopJob = jobAction('stop_job', 'Stop Job', '/stop')
const results = jobAction('get_job_results', 'Get Job Results', '/result', true)
const logs = jobAction('get_job_logs', 'Get Job Logs', '/logs', true)
const listJobs = createAction({ name: 'list_jobs', displayName: 'List Jobs', description: 'List jobs, optionally restricted to an agent.', requireAuth: true, props: { agent_id: Property.ShortText({ displayName: 'Agent ID', required: false }), ...pagination() }, async run(c) { const p = c.propsValue as Json; return request(c.auth, '/jobs', 'GET', undefined, { ...page(p), agent_id: p.agent_id }) } })
const setSchedule = createAction({ name: 'set_schedule', displayName: 'Set Agent Schedule', description: 'Create or update an agent schedule using a Unix cron expression.', requireAuth: true, props: { agent_id: agentId(), expression: Property.ShortText({ displayName: 'Unix Cron Expression', required: true }), is_enabled: Property.Checkbox({ displayName: 'Enabled', required: true, defaultValue: true }) }, async run(c) { const p = c.propsValue as Json; return request(c.auth, `/scheduler/${safeId(p.agent_id)}`, 'POST', { type: 'cron', expression: p.expression, is_enabled: p.is_enabled }) } })
const deleteSchedule = createAction({ name: 'delete_schedule', displayName: 'Delete Agent Schedule', description: 'Remove the schedule for an agent.', requireAuth: true, props: { agent_id: agentId() }, async run(c) { return request(c.auth, `/scheduler/${safeId((c.propsValue as Json).agent_id)}`, 'DELETE') } })
const webhook = createTrigger({ name: 'job_completed', displayName: 'Job Completed', description: 'Receive results when a configured Agenty webhook workflow completes a job. Keep the webhook URL secret; Agenty does not document signatures and this trigger does not verify them.', type: TriggerStrategy.WEBHOOK, requireAuth: false, props: {}, sampleData: {}, async onEnable() {}, async onDisable() {}, async run(c) { return [(c.payload as { body?: unknown }).body ?? c.payload] } })
export const agenty = createPiece({ displayName: 'Agenty', description: 'Manage Agenty agents, jobs, results, and schedules.', logoUrl: 'https://weavz.io/integrations/agenty.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [listAgents,getAgent,cloneAgent,deleteAgent,startJob,getJob,stopJob,results,logs,listJobs,setSchedule,deleteSchedule], triggers: [webhook] })
