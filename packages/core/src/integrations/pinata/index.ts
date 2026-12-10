import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const network = () => Property.StaticDropdown({ displayName: 'Network', description: 'Public files may be accessible to anyone via IPFS.', required: true, options: { options: [{ label: 'Private', value: 'private' }, { label: 'Public', value: 'public' }] } })
const unknownUpload = () => ({ status: 'unknown', message: 'The file may have been uploaded. Check Pinata before retrying.' })
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
function metadata(value: unknown, token: string) {
  const item = record(value)
  const result: Record<string, string | number | null> = {}
  for (const key of ['id', 'name', 'cid', 'size', 'number_of_files', 'mime_type', 'created_at']) {
    const v = item[key]
    if (typeof v === 'string') result[key] = v.split(token).join('[redacted]')
    else if (typeof v === 'number' || v === null) result[key] = v
  }
  return result
}
const list = createAction({ name: 'list_files', displayName: 'List Files', description: 'List selected file metadata on the chosen Pinata network. Custom key-value metadata is excluded.', requireAuth: true, props: { network: network() }, async run(c) {
  const n = c.propsValue.network
  if (!['public', 'private'].includes(n)) throw new Error('Invalid network')
  const token = secretTextValue(c.auth)
  const r = await fetch(`https://api.pinata.cloud/v3/files/${n}`, { redirect: 'manual', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  if (!r.ok) throw new Error(`Pinata request failed (${r.status})`)
  const data = record(record(await r.json()).data)
  return { data: { files: Array.isArray(data.files) ? data.files.map(item => metadata(item, token)) : [], ...(typeof data.next_page_token === 'string' ? { next_page_token: data.next_page_token.split(token).join('[redacted]') } : {}) } }
} })
const upload = createAction({ name: 'upload_file', displayName: 'Upload File', description: 'Upload a base64 file. Public network uploads can be accessible to anyone; storage charges may apply.', requireAuth: true, props: { network: network(), filename: Property.ShortText({ displayName: 'Filename', required: true }), base64: Property.LongText({ displayName: 'File Base64', description: 'Raw base64, at most 750 KB decoded.', required: true }) }, async run(c) {
  const { network: n, filename, base64: s } = c.propsValue
  if (!['public', 'private'].includes(n) || !filename || filename.length > 150 || !/^[a-zA-Z0-9._-]+$/.test(filename) || !s || s.length > 1000000 || s.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s)) throw new Error('Invalid file')
  const bytes = Uint8Array.from(atob(s), v => v.charCodeAt(0))
  if (!bytes.length) throw new Error('File is empty')
  const token = secretTextValue(c.auth)
  const form = new FormData()
  form.set('network', n)
  form.set('file', new Blob([bytes], { type: 'application/octet-stream' }), filename)
  let r: Response
  try { r = await fetch('https://uploads.pinata.cloud/v3/files', { method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, body: form }) } catch { return unknownUpload() }
  if (r.status >= 500) return unknownUpload()
  if (!r.ok) throw new Error(`Pinata upload failed (${r.status})`)
  try {
    const data = record(record(await r.json()).data)
    if (typeof data.id !== 'string' || !data.id) return unknownUpload()
    return { data: metadata(data, token) }
  } catch { return unknownUpload() }
} })
export const pinata = createPiece({ displayName: 'Pinata', description: 'List and upload public or private files to Pinata.', logoUrl: 'https://weavz.io/integrations/pinata.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'JWT', required: true }), actions: [list, upload], triggers: [] })
