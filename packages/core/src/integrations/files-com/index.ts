import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
function path(value: string, root = false) {
  if (typeof value !== 'string' || value.length > 5000 || (!root && !value) || value.startsWith('/') || value.endsWith('/') || value.split('/').some(s => s === '.' || s === '..' || s === '') && value !== '') throw new Error('Invalid file path')
  return value.split('/').map(encodeURIComponent).join('/')
}
async function request(auth: unknown, endpoint: string, method = 'GET', body?: unknown) {
  const r = await fetch(`https://app.files.com/api/rest/v1/${endpoint}`, { method, redirect: 'manual', headers: { 'X-FilesAPI-Key': secretTextValue(auth), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!r.ok) throw new Error(`Files.com request failed (${r.status})`)
  const text = await r.text(); return text ? JSON.parse(text) : { success: true }
}
function safe(item: any) { if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid file response'); const { path, display_name, type, size, created_at, mtime, mime_type, permissions } = item; return { path, display_name, type, size, created_at, mtime, mime_type, permissions } }
const filePath = () => Property.ShortText({ displayName: 'Path', description: 'Slash-delimited path without leading or trailing slash.', required: true })
const list = createAction({ name: 'list_folder', displayName: 'List Folder', description: 'List a folder; omit path for the root. Returns one page without download URLs.', requireAuth: true, props: { path: Property.ShortText({ displayName: 'Folder Path', required: false }) }, async run(c) { const data = await request(c.auth, `folders/${path(c.propsValue.path || '', true)}`); if (!Array.isArray(data)) throw new Error('Invalid folder response'); return data.map(safe) } })
const get = createAction({ name: 'get_metadata', displayName: 'Get File Metadata', description: 'Get file or folder metadata without download URLs.', requireAuth: true, props: { path: filePath() }, async run(c) { return safe(await request(c.auth, `file_actions/metadata/${path(c.propsValue.path)}`)) } })
const create = createAction({ name: 'create_folder', displayName: 'Create Folder', description: 'Create a folder without creating missing parents.', requireAuth: true, props: { path: filePath() }, async run(c) { return safe(await request(c.auth, `folders/${path(c.propsValue.path)}`, 'POST', { mkdir_parents: false })) } })
const remove = createAction({ name: 'delete_file', displayName: 'Delete File or Empty Folder', description: 'Delete a file or empty folder. Non-empty folders are not deleted recursively.', requireAuth: true, props: { path: filePath() }, async run(c) { await request(c.auth, `files/${path(c.propsValue.path)}`, 'DELETE'); return { success: true } } })
export const filesCom = createPiece({ displayName: 'Files.com', description: 'Manage Files.com files and folders.', logoUrl: 'https://weavz.io/integrations/files-com.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [list, get, create, remove], triggers: [] })
