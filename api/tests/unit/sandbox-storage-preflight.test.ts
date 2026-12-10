import { describe, expect, it, vi } from 'vitest'
import { createSandboxClient, SandboxStorageUnavailableError } from '@weavz/core/sandbox'
import { advancedCode } from '../../../packages/core/src/integrations/advanced-code'

describe('private sandbox storage preflight', () => {
  it.each([
    () => Response.json({ enabled: false }),
    () => Response.json({ enabled: 'true' }),
    () => Response.json({}),
    () => Response.json({ enabled: true }, { status: 503 }),
    () => Response.json({ enabled: true }, { status: 404 }),
    () => new Response(null, { status: 307, headers: { location: 'https://untrusted.example' } }),
    () => new Response('malformed', { status: 200 }),
    () => { throw new Error('transport unavailable') },
  ])('fails closed without forwarding credentials or reserving runtime', async response => {
    const requests: Request[] = []
    const client = createSandboxClient(undefined, 'private-fixture', { fetch: async request => { requests.push(request); return response() } })!
    await expect(client.assertStorageAvailable!()).rejects.toBeInstanceOf(SandboxStorageUnavailableError)
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe('GET')
    expect(new URL(requests[0].url).pathname).toBe('/api/storage/capabilities')
    expect(requests[0].redirect).toBe('manual')
    expect(requests[0].headers.get('authorization')).toBe('Bearer private-fixture')
  })

  it('checks fresh capability truth on every mounted operation', async () => {
    let enabled = false
    const fetch = vi.fn(async () => Response.json({ enabled, mode: 'r2-binding', readOnly: false }))
    const client = createSandboxClient(undefined, 'private-fixture', { fetch })!
    await expect(client.assertStorageAvailable!()).rejects.toBeInstanceOf(SandboxStorageUnavailableError)
    enabled = true
    await client.assertStorageAvailable!()
    enabled = false
    await expect(client.assertStorageAvailable!()).rejects.toBeInstanceOf(SandboxStorageUnavailableError)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('checks a standalone piece storage plan before invoking its trusted meter', async () => {
    const meter = vi.fn()
    const requests: Request[] = []
    const action = advancedCode.getAction('run_code')!
    await expect(action.run({ propsValue: {
      language: 'javascript', code: 'return 1',
      __advancedCodeExecutionPlan: { sandboxId: 'fixture', storagePath: 'storage/org/workspace/ws/', persistSandbox: false, mountStorageScope: 'workspace' },
      __sandboxConfig: { secret: 'private-fixture', meter, workerBinding: { fetch: async (request: Request) => { requests.push(request); return Response.json({ enabled: false }) } } },
    } } as never)).rejects.toBeInstanceOf(SandboxStorageUnavailableError)
    expect(meter).not.toHaveBeenCalled()
    expect(requests.map(request => request.method)).toEqual(['GET'])
  })
})
