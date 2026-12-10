import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const text = (displayName: string, required = false) => Property.ShortText({ displayName, required })
const requiredText = (v: string | undefined) => { if (!v?.trim()) throw new Error('Name is required.'); return v }
const id = (value: unknown) => { if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..') throw new Error('Profile ID is invalid.'); return encodeURIComponent(value) }
async function request(auth: unknown, path: string, method = 'GET', form?: Record<string, string>) {
  const r = await fetch(`https://api.controld.com${path}`, { method, redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(form ? { body: new URLSearchParams(form).toString() } : {}) })
  if (!r.ok) throw new Error(`Control D request failed (${r.status}).`)
  const data = await r.json() as { success?: boolean }
  if (data.success === false) throw new Error('Control D returned an error.')
  return data
}
const list = createAction({ name: 'list_profiles', displayName: 'List Profiles', description: 'List DNS profiles.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/profiles') } })
const create = createAction({ name: 'create_profile', displayName: 'Create Profile', description: 'Create a blank DNS profile or clone another.', requireAuth: true, props: { name: text('Name', true), clone_profile_id: text('Profile ID to Clone') }, async run(c) { const p = c.propsValue; return request(c.auth, '/profiles', 'POST', { name: requiredText(p.name), ...(p.clone_profile_id ? { clone_profile_id: p.clone_profile_id } : {}) }) } })
const rename = createAction({ name: 'rename_profile', displayName: 'Rename Profile', description: 'Rename a DNS profile.', requireAuth: true, props: { profile_id: text('Profile ID', true), name: text('Name', true) }, async run(c) { return request(c.auth, `/profiles/${id(c.propsValue.profile_id)}`, 'PUT', { name: requiredText(c.propsValue.name) }) } })
const remove = createAction({ name: 'delete_profile', displayName: 'Delete Profile', description: 'Delete a profile that is not assigned to a device.', requireAuth: true, props: { profile_id: text('Profile ID', true) }, async run(c) { return request(c.auth, `/profiles/${id(c.propsValue.profile_id)}`, 'DELETE') } })
const filters = createAction({ name: 'list_filters', displayName: 'List Profile Filters', description: 'List native filters and their states.', requireAuth: true, props: { profile_id: text('Profile ID', true) }, async run(c) { return request(c.auth, `/profiles/${id(c.propsValue.profile_id)}/filters`) } })
export const controlD = createPiece({ displayName: 'Control D', description: 'Manage DNS profiles and filters.', logoUrl: 'https://weavz.io/integrations/control-d.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Token', required: true }), actions: [list, create, rename, remove, filters], triggers: [] })
