import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const project = Property.ShortText({ displayName: 'Project ID', required: true })
const fault = Property.ShortText({ displayName: 'Fault ID', required: true })
const id = (v: string) => { if (!/^\d+$/.test(v)) throw new Error('ID must be numeric.'); return v }
async function request(auth: unknown, path: string, method = 'GET', body?: object) {
 const key = secretTextValue(auth); if (!/^[\x21-\x39\x3b-\x7e]+$/.test(key)) throw new Error('Invalid API token.')
 const r = await fetch(`https://app.honeybadger.io/v2${path}`, { method, redirect: 'manual', headers: { Authorization: `Basic ${btoa(`${key}:`)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
 if (!r.ok) throw new Error(`Honeybadger request failed (${r.status}).`)
 const raw = await r.text(); return raw ? JSON.parse(raw) : { success: true }
}
const listProjects = createAction({ name: 'list_projects', displayName: 'List Projects', description: 'List accessible projects.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/projects') } })
const listFaults = createAction({ name: 'list_faults', displayName: 'List Faults', description: 'List project faults.', requireAuth: true, props: { project_id: project }, async run(c) { return request(c.auth, `/projects/${id(c.propsValue.project_id)}/faults`) } })
const getFault = createAction({ name: 'get_fault', displayName: 'Get Fault', description: 'Get a project fault.', requireAuth: true, props: { project_id: project, fault_id: fault }, async run(c) { return request(c.auth, `/projects/${id(c.propsValue.project_id)}/faults/${id(c.propsValue.fault_id)}`) } })
const updateFault = createAction({ name: 'update_fault', displayName: 'Update Fault', description: 'Set a fault resolved or ignored state.', requireAuth: true, props: { project_id: project, fault_id: fault, resolved: Property.Checkbox({ displayName: 'Resolved', required: false }), ignored: Property.Checkbox({ displayName: 'Ignored', required: false }) }, async run(c) { const p = c.propsValue; const changes: Record<string, boolean> = {}; if (p.resolved !== undefined) changes.resolved = p.resolved; if (p.ignored !== undefined) changes.ignored = p.ignored; if (!Object.keys(changes).length) throw new Error('Provide at least one state.'); return request(c.auth, `/projects/${id(p.project_id)}/faults/${id(p.fault_id)}`, 'PUT', { fault: changes }) } })
const del = createAction({ name: 'delete_fault', displayName: 'Delete Fault', description: 'Permanently delete a fault.', requireAuth: true, props: { project_id: project, fault_id: fault }, async run(c) { return request(c.auth, `/projects/${id(c.propsValue.project_id)}/faults/${id(c.propsValue.fault_id)}`, 'DELETE') } })
export const honeybadger = createPiece({ displayName: 'Honeybadger', description: 'Manage application faults and projects.', logoUrl: 'https://weavz.io/integrations/honeybadger.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'Data API v2 personal auth token', required: true }), actions: [listProjects, listFaults, getFault, updateFault, del], triggers: [] })
