import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
function formId(value: string) { if (!/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid form ID'); return value }
async function request(auth: unknown, path: string, method = 'GET', body?: URLSearchParams) {
  const r = await fetch(`https://formcarry.com/api${path}`, { method, redirect: 'manual', headers: { api_key: secretTextValue(auth), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(body ? { body: body.toString() } : {}) })
  if (!r.ok) throw new Error(`Formcarry request failed (${r.status})`)
  const data = await r.json() as any
  if (data && (data.type === 'error' || (typeof data.code === 'number' && data.code >= 400))) throw new Error('Formcarry request failed')
  return data
}
const list = createAction({ name: 'list_submissions', displayName: 'List Submissions', description: 'List one page of submissions for a form.', requireAuth: true, props: { formId: Property.ShortText({ displayName: 'Form ID', required: true }), page: Property.Number({ displayName: 'Page', required: false }), limit: Property.Number({ displayName: 'Page Size', description: 'Between 1 and 50.', required: false }) }, async run(c) { const { page = 1, limit = 25 } = c.propsValue; if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('Invalid page or page size'); return request(c.auth, `/form/${formId(c.propsValue.formId)}/submissions?${new URLSearchParams({ page: String(page), limit: String(limit) })}`) } })
const create = createAction({ name: 'create_form', displayName: 'Create Form', description: 'Create a form with its name and default settings.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Form Name', required: true }) }, async run(c) { const name = c.propsValue.name; if (!name.trim() || name.length > 200) throw new Error('Invalid form name'); const result = await request(c.auth, '/form', 'PUT', new URLSearchParams({ name: name.trim() })); return { code: result.code, type: result.type, formUrl: result.formUrl } } })
const remove = createAction({ name: 'delete_form', displayName: 'Delete Form', description: 'Delete a form.', requireAuth: true, props: { formId: Property.ShortText({ displayName: 'Form ID', required: true }) }, async run(c) { await request(c.auth, `/form/${formId(c.propsValue.formId)}`, 'DELETE'); return { success: true } } })
export const formcarry = createPiece({ displayName: 'Formcarry', description: 'Create forms and retrieve submissions.', logoUrl: 'https://weavz.io/integrations/formcarry.svg', authors: [], categories: [PieceCategory.FORMS_AND_SURVEYS], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [list, create, remove], triggers: [] })
