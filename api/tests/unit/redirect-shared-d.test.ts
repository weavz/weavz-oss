import { afterEach, describe, expect, it, vi } from 'vitest'
import { kaltura } from '../../../packages/core/src/integrations/kaltura'
import { meltwater } from '../../../packages/core/src/integrations/meltwater'
import { brightcove } from '../../../packages/core/src/integrations/brightcove'
import { uploadcare } from '../../../packages/core/src/integrations/uploadcare'

const file = { base64: 'AQID', filename: 'asset.png', mimeType: 'image/png' }
const custom = { type: 'CUSTOM_AUTH', props: { partnerId: '123', appTokenId: 'id', appToken: 'secret', publicKey: 'public', secretKey: 'secret' } }
const secret = { type: 'SECRET_TEXT', secret_text: 'secret' }
const oauth = { access_token: 'secret' }
const widget = '{"ks":"widget-secret"}'
const session = '{"ks":"session-secret"}'
const tests = [
  { label: 'Kaltura widget request', piece: kaltura, action: 'list_media', auth: custom, propsValue: {} },
  { label: 'Kaltura token exchange', piece: kaltura, action: 'list_media', auth: custom, propsValue: {}, first: [widget] },
  { label: 'Kaltura API', piece: kaltura, action: 'list_media', auth: custom, propsValue: {}, first: [widget, session] },
  { label: 'Kaltura upload', piece: kaltura, action: 'upload_file_to_token', auth: custom, propsValue: { uploadTokenId: 'id', file }, first: [widget, session] },
  { label: 'Meltwater API', piece: meltwater, action: 'list_companies', auth: secret, propsValue: {} },
  { label: 'Brightcove API', piece: brightcove, action: 'list_videos', auth: oauth, propsValue: { accountId: '123' } },
  { label: 'Uploadcare REST', piece: uploadcare, action: 'list_files', auth: custom, propsValue: {} },
  { label: 'Uploadcare file upload', piece: uploadcare, action: 'upload_file', auth: custom, propsValue: { file } },
  { label: 'Uploadcare token status', piece: uploadcare, action: 'get_url_upload_status', auth: custom, propsValue: { token: 'secret' } },
  { label: 'Uploadcare file info', piece: uploadcare, action: 'get_uploaded_file_info', auth: custom, propsValue: { uuid: '123' } },
  { label: 'Uploadcare group info', piece: uploadcare, action: 'get_upload_group_info', auth: custom, propsValue: { groupId: '123' } },
]
afterEach(() => vi.unstubAllGlobals())
describe('credential redirects in provider requests', () => {
  for (const test of tests) for (const status of [307, 401]) it(`${test.label} rejects ${status} without reading the response`, async () => {
    const response = new Response('credential-secret', { status, headers: { location: 'https://attacker.invalid/' } })
    const read = vi.spyOn(response, 'text')
    const fetchMock = vi.fn()
    for (const first of test.first ?? []) fetchMock.mockResolvedValueOnce(new Response(first))
    fetchMock.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetchMock)
    await expect(test.piece.getAction(test.action)!.run({ auth: test.auth, propsValue: test.propsValue } as never)).rejects.toThrow(`(${status})`)
    expect(read).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes((test.first?.length ?? 0) + 1)
    for (const [, options] of fetchMock.mock.calls) expect(options.redirect).toBe('manual')
  })
  it('does not expose Kaltura application exception content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"objectType":"KalturaAPIException","message":"credential-secret"}')))
    await expect(kaltura.getAction('list_media')!.run({ auth: custom, propsValue: {} } as never)).rejects.toThrow('Kaltura API returned an exception (200).')
  })
})
