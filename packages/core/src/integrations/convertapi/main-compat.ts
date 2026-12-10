import { createAction, Property } from '@activepieces/pieces-framework'
import { secretTextValue } from '../auth-helpers'
const format = (v: string) => { if (!/^[a-z0-9]{1,16}$/i.test(v)) throw new Error('Format must contain only letters and digits.'); return v.toLowerCase() }
const convert = createAction({
  name: 'convert_file', displayName: 'Convert File', description: 'Convert a base64-encoded file and store the results. Uses conversion credits.', requireAuth: true,
  props: { from_format: Property.ShortText({ displayName: 'Source Format', required: true }), to_format: Property.ShortText({ displayName: 'Target Format', required: true }), file_name: Property.ShortText({ displayName: 'File Name', required: true }), file_data: Property.LongText({ displayName: 'File Data (Base64)', required: true }) },
  async run(c) {
    const p = c.propsValue
    const r = await fetch(`https://v2.convertapi.com/convert/${format(p.from_format)}/to/${format(p.to_format)}`, { method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(c.auth)}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ Parameters: [{ Name: 'File', FileValue: { Name: p.file_name, Data: p.file_data } }, { Name: 'StoreFile', Value: false }] }) })
    if (!r.ok) throw new Error(`ConvertAPI request failed (${r.status}).`)
    const result = await r.json() as { ConversionCost?: number; Files?: { FileName?: string; FileData?: string }[] }
    if (!Array.isArray(result.Files) || result.Files.length === 0) throw new Error('ConvertAPI returned no files.')
    if (result.Files.length > 20 || result.Files.reduce((sum, item) => sum + (item.FileData?.length || 0), 0) > 13_333_336) throw new Error('ConvertAPI output exceeds the 10 MB total limit or 20 file limit.')
    const files = []
    for (const item of result.Files) {
      if (typeof item.FileData !== 'string' || item.FileData.length > 14_000_000) throw new Error('ConvertAPI file data is missing or exceeds the 10 MB output limit.')
      const raw = atob(item.FileData)
      const data = Uint8Array.from(raw, char => char.charCodeAt(0))
      if (data.length > 10_000_000) throw new Error('ConvertAPI file exceeds the 10 MB output limit.')
      const safeName = (item.FileName || 'converted').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 255)
      const fileName = safeName === '.' || safeName === '..' ? 'converted' : safeName
      files.push({ name: fileName, file: await c.files.write({ fileName, data: data as never }), sizeBytes: data.length })
    }
    return { conversionCost: result.ConversionCost, files }
  }
})
export const mainCompatActions = [convert]
