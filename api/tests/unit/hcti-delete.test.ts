import { afterEach, describe, expect, it, vi } from 'vitest'
import { htmlCssToImage } from '../../../packages/core/src/integrations/html-css-to-image'

afterEach(() => vi.unstubAllGlobals())
const action = htmlCssToImage.getAction('delete_image')!
const input = { auth: { type: 'CUSTOM_AUTH', props: { userId: 'user', apiKey: 'secret' } }, propsValue: { imageId: 'image-id' } }

describe('HTML/CSS to Image deletion', () => {
  it('reports the documented 202 response as accepted, not complete', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    expect(await action.run(input as never)).toEqual({ accepted: true })
    expect(action.description).toContain('asynchronous')
    expect(fetch).toHaveBeenCalledWith('https://hcti.io/v1/image/image-id', expect.objectContaining({ method: 'DELETE', redirect: 'manual' }))
  })
  it('reports a completed 204 response as success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    expect(await action.run(input as never)).toEqual({ success: true })
  })
})
