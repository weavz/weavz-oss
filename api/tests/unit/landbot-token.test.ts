import { afterEach, expect, it, vi } from 'vitest'
import { landbot } from '../../../packages/core/src/integrations/landbot'

afterEach(() => vi.unstubAllGlobals())

it('returns channel metadata without tokens or unknown credential fields', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, total: 1, token: 'root-secret', channels: [{ id: 8, name: 'Web chat', type: 'landbot', active: true, created_at: 1485789228, token: 'channel-secret', api_key: 'other-secret', nested: { password: 'hidden' } }] })))
  vi.stubGlobal('fetch', fetch)
  const result = await landbot.getAction('list_channels')!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'agent-token' }, propsValue: {} } as never)
  expect(result).toEqual({ success: true, total: 1, channels: [{ id: 8, name: 'Web chat', type: 'landbot', active: true, created_at: 1485789228 }] })
  expect(fetch).toHaveBeenCalledWith('https://api.landbot.io/v1/channels/', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Token agent-token' }) }))
})
