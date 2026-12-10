import { afterEach, expect, it, vi } from 'vitest'
import { twoChat } from '../../../packages/core/src/integrations/2chat'

afterEach(() => vi.unstubAllGlobals())
it('rejects provider redirects before reading the response or forwarding the key', async () => {
  const text = vi.fn().mockResolvedValue('untrusted redirect body')
  const fetch = vi.fn().mockResolvedValue({ status: 302, ok: false, text })
  vi.stubGlobal('fetch', fetch)
  await expect((twoChat as any)._actions.get_account_info.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: {} })).rejects.toThrow('redirect rejected')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].redirect).toBe('manual')
  expect(text).not.toHaveBeenCalled()
})
