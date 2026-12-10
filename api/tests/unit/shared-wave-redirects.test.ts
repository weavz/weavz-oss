import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { bouncer } from '../../../packages/core/src/integrations/bouncer'

describe('integration credential redirects', () => {
  it('does not forward a provider API key to a redirect target', async () => {
    let targetRequests = 0
    const target = createServer((_req, res) => { targetRequests++; res.writeHead(200).end('{}') })
    await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve))
    const targetPort = (target.address() as AddressInfo).port
    const provider = createServer((_req, res) => { res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/capture` }).end() })
    await new Promise<void>(resolve => provider.listen(0, '127.0.0.1', resolve))
    const providerPort = (provider.address() as AddressInfo).port
    const originalFetch = globalThis.fetch
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => originalFetch(`http://127.0.0.1:${providerPort}/credits`, init)) as typeof fetch
    try {
      const actions = bouncer._actions as Record<string, { run: (ctx: any) => Promise<any> }>
      await expect(actions.get_credits.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: {} })).rejects.toThrow()
      expect(targetRequests).toBe(0)
    } finally {
      globalThis.fetch = originalFetch
      await Promise.all([new Promise<void>(resolve => provider.close(() => resolve())), new Promise<void>(resolve => target.close(() => resolve()))])
    }
  })
})
