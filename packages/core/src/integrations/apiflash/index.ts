import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const capture = createAction({ name: 'capture_screenshot', displayName: 'Capture Screenshot', description: 'Capture a webpage as an image. Uses screenshot credits.', requireAuth: true,
  props: { url: Property.ShortText({ displayName: 'Page URL', required: true }), width: Property.Number({ displayName: 'Viewport Width', required: false }), height: Property.Number({ displayName: 'Viewport Height', required: false }), full_page: Property.Checkbox({ displayName: 'Full Page', required: false }), format: Property.StaticDropdown({ displayName: 'Image Format', required: false, options: { options: ['png', 'jpeg', 'webp'].map(value => ({ label: value, value })) } }) },
  async run(c) {
    const p = c.propsValue
    const form = new URLSearchParams({ access_key: secretTextValue(c.auth), url: p.url, format: p.format || 'png' })
    if (p.width !== undefined) form.set('width', String(p.width))
    if (p.height !== undefined) form.set('height', String(p.height))
    if (p.full_page !== undefined) form.set('full_page', String(p.full_page))
    const response = await fetch('https://api.apiflash.com/v1/urltoimage', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
    if (!response.ok) throw new Error(`ApiFlash capture failed (${response.status}).`)
    const contentType = (response.headers.get('content-type') || '').split(';')[0]
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(contentType)) throw new Error('ApiFlash returned an unexpected content type.')
    const bytes = new Uint8Array(await response.arrayBuffer())
    const fileParams = { fileName: `screenshot.${contentType === 'image/jpeg' ? 'jpg' : contentType.slice(6)}`, data: bytes as never, contentType }
    const file = await c.files.write(fileParams)
    return { file, contentType, sizeBytes: bytes.length }
  },
})
export const apiflash = createPiece({ displayName: 'ApiFlash', description: 'Capture screenshots of webpages.', logoUrl: 'https://weavz.io/integrations/apiflash.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'Access Key', required: true }), actions: [capture], triggers: [] })
