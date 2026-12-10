import { createAction, Property } from '@activepieces/pieces-framework'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
const file = Property.ShortText({ displayName: 'File ID', required: true })
const id = (value: string) => { if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid file ID.'); return value }
const unknown = { status: 'unknown', message: 'The file change may have succeeded. Check ImageKit before retrying.' } as const
export async function imagekitCompatRequest(auth: unknown, path: string, method = 'GET', body?: object) {
 const key = customAuthPropsWithLegacySecret<{ privateKey: string }>(auth, privateKey => ({ privateKey })).privateKey; if (typeof key !== 'string' || !/^[\x21-\x39\x3b-\x7e]+$/.test(key)) throw new Error('Invalid private key.')
 const write = method !== 'GET'; let r: Response
 try { r = await fetch(`https://api.imagekit.io/v1${path}`, { method, redirect: 'manual', headers: { Authorization: `Basic ${btoa(`${key}:`)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
 catch { if (write) return unknown; throw new Error('ImageKit request failed.') }
 if (write && r.status >= 500) return unknown
 if (!r.ok) throw new Error(`ImageKit request failed (${r.status}).`)
 try { const raw = await r.text(); return raw ? JSON.parse(raw) : { success: true } }
 catch { if (write) return unknown; throw new Error('Unexpected ImageKit response.') }
}
export function safeImagekitMetadata(value: unknown) { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Unexpected asset response.'); const x = value as Record<string, unknown>; return { fileId: x.fileId, name: x.name, filePath: x.filePath, fileType: x.fileType, isPrivateFile: x.isPrivateFile, tags: x.tags, description: x.description, createdAt: x.createdAt, updatedAt: x.updatedAt } }
const get = createAction({ name: 'get_file', displayName: 'Get File', description: 'Get file metadata without delivery URLs.', requireAuth: true, props: { file_id: file }, async run(c) { return safeImagekitMetadata(await imagekitCompatRequest(c.auth, `/files/${id(c.propsValue.file_id)}/details`)) } })
const update = createAction({ name: 'update_file_description', displayName: 'Update File Description', description: 'Update a file description.', requireAuth: true, props: { file_id: file, description: Property.LongText({ displayName: 'Description', required: true }) }, async run(c) { const v = await imagekitCompatRequest(c.auth, `/files/${id(c.propsValue.file_id)}/details`, 'PATCH', { description: c.propsValue.description }); return v?.status === 'unknown' ? unknown : { success: true } } })
export const mainCompatActions = [get, update]
