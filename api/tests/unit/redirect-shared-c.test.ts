import { afterEach, describe, expect, it, vi } from 'vitest'
import { theBrief } from '../../../packages/core/src/integrations/the-brief'
import { metricool } from '../../../packages/core/src/integrations/metricool'
import { contentstudio } from '../../../packages/core/src/integrations/contentstudio'
import { bunnyStream } from '../../../packages/core/src/integrations/bunny-stream'

const file = { base64: 'AQID', filename: 'asset.png', mimeType: 'image/png' }
const custom = { type: 'CUSTOM_AUTH', props: { clientId: 'id', clientSecret: 'secret', userToken: 'secret', userId: '123', blogId: '456', streamApiKey: 'secret', accountApiKey: 'secret' } }
const secret = { type: 'SECRET_TEXT', secret_text: 'secret' }
const tests = [
  { label: 'Brief authentication', piece: theBrief, action: 'list_projects', auth: custom, propsValue: {} },
  { label: 'Brief API', piece: theBrief, action: 'list_projects', auth: custom, propsValue: {}, first: '{"token":"secret"}' },
  { label: 'Metricool API', piece: metricool, action: 'list_library_posts', auth: custom, propsValue: {} },
  { label: 'Metricool presigned upload', piece: metricool, action: 'upload_media', auth: custom, propsValue: { file }, first: '{"presignedUrl":"https://storage.invalid/?signature=secret","fileUrl":"a"}' },
  { label: 'ContentStudio API', piece: contentstudio, action: 'get_me', auth: secret, propsValue: {} },
  { label: 'ContentStudio upload', piece: contentstudio, action: 'upload_media_file', auth: secret, propsValue: { workspaceId: '123', file } },
  { label: 'Bunny Stream API', piece: bunnyStream, action: 'list_videos', auth: custom, propsValue: { libraryId: 1 } },
  { label: 'Bunny Core API', piece: bunnyStream, action: 'list_video_libraries', auth: custom, propsValue: {} },
  { label: 'Bunny video upload', piece: bunnyStream, action: 'upload_video_file', auth: custom, propsValue: { libraryId: 1, videoId: '123', file } },
  { label: 'Bunny thumbnail upload', piece: bunnyStream, action: 'set_thumbnail', auth: custom, propsValue: { libraryId: 1, videoId: '123', thumbnailFile: file } },
]
afterEach(() => vi.unstubAllGlobals())
describe('credential-bearing provider requests', () => {
  for (const test of tests) for (const status of [307, 401]) it(`${test.label} rejects ${status} without reading the response`, async () => {
    const response = new Response('credential-secret', { status, headers: { location: 'https://attacker.invalid/' } })
    const read = vi.spyOn(response, 'text')
    const fetchMock = vi.fn()
    if (test.first) fetchMock.mockResolvedValueOnce(new Response(test.first))
    fetchMock.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', fetchMock)
    await expect(test.piece.getAction(test.action)!.run({ auth: test.auth, propsValue: test.propsValue } as never)).rejects.toThrow(`(${status})`)
    expect(read).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(test.first ? 2 : 1)
    for (const [, options] of fetchMock.mock.calls) expect(options.redirect).toBe('manual')
  })
})
