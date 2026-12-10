import { afterEach, describe, expect, it, vi } from 'vitest'
import { proxiedmail } from '../../../packages/core/src/integrations/proxiedmail'

describe('ProxiedMail ambiguous create response', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('returns a non-leaking unknown result when a successful body cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 201, text: async () => { throw new Error('sensitive upstream content') } }))
    const result = await proxiedmail.getAction('create_alias')!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { proxy_address: 'alias@example.com', destination: 'target@example.com' } } as never)
    expect(result).toEqual({ status: 'unknown', message: 'The alias may have been created. Check ProxiedMail before retrying.' })
    expect(JSON.stringify(result)).not.toContain('sensitive')
  })
  it('continues to reject provider errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private details', { status: 400 })))
    await expect(proxiedmail.getAction('create_alias')!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue: { proxy_address: 'alias@example.com', destination: 'target@example.com' } } as never)).rejects.toThrow('ProxiedMail request failed (400)')
  })
})
