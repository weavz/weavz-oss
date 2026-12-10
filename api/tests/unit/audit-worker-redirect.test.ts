import { afterEach, expect, it, vi } from 'vitest'
import { globalping } from '../../../packages/core/src/integrations/globalping'
import { goody } from '../../../packages/core/src/integrations/goody'
import { hackerNews } from '../../../packages/core/src/integrations/hacker-news'
import { finerworks } from '../../../packages/core/src/integrations/finerworks'
import { filesCom } from '../../../packages/core/src/integrations/files-com'
import { fomo } from '../../../packages/core/src/integrations/fomo'
const secret = { type: 'SECRET_TEXT', secret_text: 'test' }
afterEach(() => vi.unstubAllGlobals())
it('rejects 302 without forwarding credentials or consuming the redirect body', async () => {
 const cases: Array<[any, string, unknown, Record<string,unknown>]> = [
 [globalping, 'get_measurement', secret, { measurement_id: 'abc' }],
 [goody, 'list_cards', secret, { environment: 'production' }],
 [hackerNews, 'get_item', undefined, { item_id: '1' }],
 [finerworks, 'get_product_details', { type: 'CUSTOM_AUTH', props: { webApiKey: 'a', appKey: 'b' } }, { skus: ['a'] }],
 [filesCom, 'get_metadata', secret, { path: 'file' }],
 [fomo, 'get_event', secret, { eventId: 'abc' }],
 ]
 for (const [piece, name, auth, propsValue] of cases) {
  const f = vi.fn().mockResolvedValue(new Response('redirect body', { status: 302, headers: { Location: 'https://attacker.invalid/' } })); vi.stubGlobal('fetch', f)
  await expect(piece.getAction(name)!.run({ auth, propsValue })).rejects.toThrow()
  expect(f).toHaveBeenCalledTimes(1); expect(f.mock.calls[0][1].redirect).toBe('manual')
 }
})
