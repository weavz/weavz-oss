import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const dataset = Property.ShortText({ displayName: 'Dataset ID', required: true })
async function request(auth: unknown, path: string, body?: object) {
  const key = secretTextValue(auth)
  let r: Response
  try { r = await fetch(`https://api.leadboxer.com/v1/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'x-api-key': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch { throw new Error(body ? 'LeadBoxer outcome unknown; check provider state before retrying.' : 'LeadBoxer request failed.') }
  if (!r.ok) throw new Error(`LeadBoxer request failed (${r.status}).${body ? ' Check provider state before retrying.' : ''}`)
  if (body) { if (r.status !== 204) throw new Error('LeadBoxer did not confirm the change; check provider state before retrying.'); return { success: true } }
  let result: unknown
  try { result = await r.json() } catch { throw new Error('Unexpected LeadBoxer response.') }
  const redact = (v: unknown): unknown => { if (typeof v === 'string') return v.split(key).join('[redacted]'); if (Array.isArray(v)) return v.map(redact); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k.split(key).join('[redacted]'), redact(x)])); return v }
  return redact(result)
}
const leads = createAction({ name: 'list_leads', displayName: 'List Leads', description: 'List tracked leads for a dataset and time filter; results contain lead activity data.', requireAuth: true, props: { dataset_id: dataset, time_filter: Property.ShortText({ displayName: 'Time Filter (field|operator|value)', required: true }), next_token: Property.ShortText({ displayName: 'Next Page Token', required: false }) }, async run(c) { const p = c.propsValue; if (!p.time_filter.startsWith('eventEsTimestamp|')) throw new Error('Time filter must use eventEsTimestamp.'); const q = new URLSearchParams({ site: p.dataset_id, criteriaTimeFilter: p.time_filter, timeField: 'eventEsTimestamp' }); if (p.next_token) q.set('nextToken', p.next_token); return request(c.auth, `leads?${q}`) } })
const exclusions = createAction({ name: 'list_exclusions', displayName: 'List Exclusions', description: 'List lead exclusion rules for a dataset.', requireAuth: true, props: { dataset_id: dataset }, async run(c) { return request(c.auth, `dataset-exclusion?${new URLSearchParams({ datasetId: c.propsValue.dataset_id })}`) } })
const hide = createAction({ name: 'hide_lead', displayName: 'Hide Lead', description: 'Create a dataset rule that hides a lead or company.', requireAuth: true, props: { dataset_id: dataset, type: Property.StaticDropdown({ displayName: 'Match Type', required: true, options: { options: ['use_id','organizationName','organizationDomain','last_most_likely_company'].map(value => ({ label: value, value })) } }), value: Property.ShortText({ displayName: 'Match Value', required: true }) }, async run(c) { const p = c.propsValue; if (!['use_id','organizationName','organizationDomain','last_most_likely_company'].includes(p.type)) throw new Error('Invalid match type.'); return request(c.auth, 'dataset-exclusion', { datasetId: p.dataset_id, type: p.type, data: p.value }) } })
export const leadboxer = createPiece({ displayName: 'LeadBoxer', description: 'Review and filter tracked leads.', logoUrl: 'https://weavz.io/integrations/leadboxer.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [leads, exclusions, hide], triggers: [] })
