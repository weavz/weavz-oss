import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiVideo } from '../../../packages/core/src/integrations/api-video'
import { brandfetch } from '../../../packages/core/src/integrations/brandfetch'
import { agorapulse } from '../../../packages/core/src/integrations/agorapulse'

const file = { base64: 'AQID', filename: 'image.png', mimeType: 'image/png' }
const custom = { type: 'CUSTOM_AUTH', props: { apiKey: 'secret', token: 'secret', environment: 'production' } }
const secret = { type: 'SECRET_TEXT', secret_text: 'secret' }
afterEach(() => vi.unstubAllGlobals())

describe('provider credential redirects', () => {
  const scenarios = [
    { label: 'api.video token exchange', piece: apiVideo, action: 'list_videos', auth: custom, propsValue: {}, tokenFirst: false },
    { label: 'api.video API', piece: apiVideo, action: 'list_videos', auth: custom, propsValue: {}, tokenFirst: true },
    { label: 'api.video upload', piece: apiVideo, action: 'upload_video_with_token', auth: custom, propsValue: { token: 'delegated-secret', file }, tokenFirst: false },
    { label: 'Brandfetch REST', piece: brandfetch, action: 'get_brand', auth: custom, propsValue: { identifier: 'example.com' }, tokenFirst: false },
    { label: 'Brandfetch GraphQL', piece: brandfetch, action: 'custom_graphql_call', auth: custom, propsValue: { query: '{ viewer { id } }' }, tokenFirst: false },
    { label: 'Agorapulse API', piece: agorapulse, action: 'health_check', auth: secret, propsValue: {}, tokenFirst: false },
    { label: 'Agorapulse presigned upload', piece: agorapulse, action: 'upload_file_to_presigned_url', auth: secret, propsValue: { uploadUrl: 'https://example.com/upload?signature=secret', requiredHeaders: { Authorization: 'secret' }, file }, tokenFirst: false },
  ]
  for (const s of scenarios) it(`rejects ${s.label} redirects without reading the response`, async () => {
    const response = new Response('secret response', { status: 307, headers: { location: 'https://attacker.invalid/' } })
    const read = vi.spyOn(response, 'text')
    const fetchMock = vi.fn()
    if (s.tokenFirst) fetchMock.mockResolvedValueOnce(new Response('{"access_token":"bearer"}', { headers: { 'content-type': 'application/json' } }))
    fetchMock.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetchMock)
    await expect(s.piece.getAction(s.action)!.run({ auth: s.auth, propsValue: s.propsValue } as never)).rejects.toThrow('redirect (307)')
    expect(read).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(s.tokenFirst ? 2 : 1)
    for (const [, options] of fetchMock.mock.calls) expect(options.redirect).toBe('manual')
  })
  for (const s of scenarios) it(`does not expose ${s.label} error bodies`, async () => {
    const response = new Response('{"error":"credential-secret and private response"}', { status: 401, headers: { 'content-type': 'application/json' } })
    const read = vi.spyOn(response, 'text')
    const fetchMock = vi.fn()
    if (s.tokenFirst) fetchMock.mockResolvedValueOnce(new Response('{"access_token":"bearer"}', { headers: { 'content-type': 'application/json' } }))
    fetchMock.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetchMock)
    await expect(s.piece.getAction(s.action)!.run({ auth: s.auth, propsValue: s.propsValue } as never)).rejects.toThrow(/error \(401\)/)
    expect(read).not.toHaveBeenCalled()
  })
  it('does not disclose GraphQL error contents on HTTP 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"errors":[{"message":"credential-secret"}]}')))
    await expect(brandfetch.getAction('custom_graphql_call')!.run({ auth: custom, propsValue: { query: '{ viewer { id } }' } } as never)).rejects.toThrow('GraphQL request failed (200)')
  })

})
