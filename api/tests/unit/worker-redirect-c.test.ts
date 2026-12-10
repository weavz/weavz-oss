import { afterEach, describe, expect, it, vi } from 'vitest'
import { betterProposals } from '../../../packages/core/src/integrations/better-proposals'
import { dadata } from '../../../packages/core/src/integrations/dadata'
import { docugenerate } from '../../../packages/core/src/integrations/docugenerate'

const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.unstubAllGlobals())

describe('Worker-compatible redirect rejection', () => {
  for (const status of [300, 301, 302, 303, 304, 307, 308]) {
    it(`rejects status ${status} without following a credentialed request`, async () => {
      const f = vi.fn().mockResolvedValue(new Response(null, { status, headers: { Location: 'https://attacker.invalid/' } }))
      vi.stubGlobal('fetch', f)
      await expect(betterProposals.getAction('list_proposals')!.run({ auth, propsValue: {} } as never)).rejects.toThrow(`(${status})`)
      expect(f).toHaveBeenCalledTimes(1)
      expect(f.mock.calls[0][1].redirect).toBe('manual')
    })
  }
  it('rejects redirects for POST actions', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 307, headers: { Location: 'https://attacker.invalid/' } }))
    vi.stubGlobal('fetch', f)
    await expect(dadata.getAction('suggest_address')!.run({ auth, propsValue: { query: 'test' } } as never)).rejects.toThrow('(307)')
    expect(f).toHaveBeenCalledTimes(1)
    expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', method: 'POST' })
  })
  it('rejects document redirects before writing a file', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid/' } }))
    const write = vi.fn()
    vi.stubGlobal('fetch', f)
    await expect(docugenerate.getAction('generate_pdf')!.run({ auth, propsValue: { template_id: 'id', data: {} }, files: { write } } as never)).rejects.toThrow('(302)')
    expect(f).toHaveBeenCalledTimes(1)
    expect(f.mock.calls[0][1].redirect).toBe('manual')
    expect(write).not.toHaveBeenCalled()
  })
})
