import { afterEach, describe, expect, it, vi } from 'vitest'
import { minimax } from '../../../packages/core/src/integrations/minimax'
import { photoroom } from '../../../packages/core/src/integrations/photoroom'
import { placid } from '../../../packages/core/src/integrations/placid'
import { shotstack } from '../../../packages/core/src/integrations/shotstack'

const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const run = (piece: any, action: string, propsValue: object, extra: object = {}) => piece.getAction(action).run({ auth, propsValue, ...extra })
afterEach(() => vi.unstubAllGlobals())

describe('media integration merge compatibility', () => {
  it('keeps legacy and expanded actions and polling triggers, while holding the unverified callback', () => {
    for (const [piece, names] of [[minimax, ['generate_text', 'generate_music']], [photoroom, ['remove_background', 'edit_image_upload']], [placid, ['create_image', 'upload_font']], [shotstack, ['render_edit', 'create_template']]] as const) {
      for (const name of names) expect(piece.getAction(name)).toBeDefined()
    }
    expect(Object.keys((minimax as any)._triggers)).toEqual(expect.arrayContaining(['video_task_status_changed', 'video_task_completed', 'video_task_failed']))
    expect((minimax as any)._triggers.video_callback_received).toBeUndefined()
  })
  it('accepts both Placid template shapes', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response('{"id":1,"status":"queued"}', { headers: { 'content-type': 'application/json' } })))
    vi.stubGlobal('fetch', fetchMock)
    await run(placid, 'create_image', { templateId: 'a', layers: {} })
    await run(placid, 'create_image', { templateUuid: 'b', layers: {} })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).template_uuid).toBe('a')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).template_uuid).toBe('b')
    await expect(run(placid, 'create_image', { templateId: 'a', templateUuid: 'b', layers: {} })).rejects.toThrow('one template')
  })
  it('accepts old and new Shotstack render shapes with stored legacy keys', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response('{"success":true,"response":{"id":"render-id"}}')))
    vi.stubGlobal('fetch', fetchMock)
    const legacy = await run(shotstack, 'render_edit', { environment: 'stage', edit: { timeline: {}, output: {} } })
    expect(legacy).toEqual({ id: 'render-id', status: 'queued' })
    await run(shotstack, 'render_edit', { timeline: {}, output: {} })
    expect(fetchMock.mock.calls).toHaveLength(2)
    expect(fetchMock.mock.calls[1][1].headers['x-api-key']).toBe('test-key')
    await expect(run(shotstack, 'render_edit', { edit: {}, timeline: {}, output: {} })).rejects.toThrow('either edit')
  })
  it('preserves PhotoRoom inline output and bounds streamed responses', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(8_000_001), { headers: { 'content-type': 'image/png' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png', 'content-length': '8000001' } }))
    vi.stubGlobal('fetch', fetchMock)
    const props = { imageUrl: 'https://example.com/image.png' }
    expect(await run(photoroom, 'edit_image_from_url', props)).toEqual({ contentType: 'image/png', sizeBytes: 3, base64: 'AQID' })
    await expect(run(photoroom, 'edit_image_from_url', props)).rejects.toThrow('8 MB')
    await expect(run(photoroom, 'edit_image_from_url', props)).rejects.toThrow('8 MB')
  })
  it('rejects dot-segment identifiers before a provider request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(run(shotstack, 'get_render', { renderId: '..' })).rejects.toThrow('Invalid path')
    await expect(run(placid, 'get_image', { imageId: '..' })).rejects.toThrow('Invalid path')
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('rejects a redirect before reading a provider response', async () => {
    const response = new Response(null, { status: 302, headers: { location: 'https://evil.invalid' } })
    const read = vi.spyOn(response, 'text')
    const fetchMock = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', fetchMock)
    await expect(run(shotstack, 'render_edit', { timeline: {}, output: {} })).rejects.toThrow('302')
    expect(read).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
  })
})
