import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const project = Property.ShortText({ displayName: 'Project ID', required: true })
const dataset = Property.ShortText({ displayName: 'Dataset ID', required: true })
const id = (v: string) => { if (!/^[A-Za-z0-9_-]+$/.test(v)) throw new Error('Invalid ID.'); return v }
async function request(auth: unknown, path: string, method = 'GET', body?: object) {
 const r = await fetch(`https://api.dp1.us.honeyhive.ai/v1/projects/${path}`, { method, redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
 if (!r.ok) throw new Error(`HoneyHive request failed (${r.status}).`)
 const raw = await r.text(); return raw ? JSON.parse(raw) : { success: true }
}
const list = createAction({ name: 'list_datasets', displayName: 'List Datasets', description: 'List datasets in a project.', requireAuth: true, props: { project_id: project }, async run(c) { return request(c.auth, `${id(c.propsValue.project_id)}/datasets`) } })
const create = createAction({ name: 'create_dataset', displayName: 'Create Dataset', description: 'Create a dataset.', requireAuth: true, props: { project_id: project, name: Property.ShortText({ displayName: 'Name', required: true }), description: Property.LongText({ displayName: 'Description', required: false }) }, async run(c) { const p = c.propsValue; return request(c.auth, `${id(p.project_id)}/datasets`, 'POST', { name: p.name, ...(p.description ? { description: p.description } : {}) }) } })
const update = createAction({ name: 'update_dataset', displayName: 'Update Dataset', description: 'Update a dataset name or description.', requireAuth: true, props: { project_id: project, dataset_id: dataset, name: Property.ShortText({ displayName: 'Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }) }, async run(c) { const p = c.propsValue; const body: Record<string, string> = {}; if (p.name !== undefined) body.name = p.name; if (p.description !== undefined) body.description = p.description; if (!Object.keys(body).length) throw new Error('Provide a name or description.'); return request(c.auth, `${id(p.project_id)}/datasets/${id(p.dataset_id)}`, 'PATCH', body) } })
const del = createAction({ name: 'delete_dataset', displayName: 'Delete Dataset', description: 'Permanently delete a dataset.', requireAuth: true, props: { project_id: project, dataset_id: dataset }, async run(c) { const p = c.propsValue; return request(c.auth, `${id(p.project_id)}/datasets/${id(p.dataset_id)}`, 'DELETE') } })
export const honeyhive = createPiece({ displayName: 'HoneyHive', description: 'Manage AI evaluation datasets.', logoUrl: 'https://weavz.io/integrations/honeyhive.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'Data plane API key', required: true }), actions: [list, create, update, del], triggers: [] })
